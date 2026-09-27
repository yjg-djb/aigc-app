"""Read-only diagnostic failure isolation and redaction; never connects to a server."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('native_diagnostic', ROOT / 'ops/display-repair/native-followup-diagnostic-v3.py')
diagnostic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnostic)


class NativeDiagnosticTests(unittest.TestCase):
    def test_multiline_postgres_aggregate_is_one_document_not_json_lines(self):
        # json_agg(row) separates actual records with physical line breaks.
        output = '{"kind" : "dialogue", "rows" : [{"ref":"test-one","dialogue_s":16.2}, \n {"ref":"test-two","dialogue_s":18.3}]}\n'
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            diagnostic.evidence_document(output, 'dialogue')
        self.assertEqual(len(out.getvalue().splitlines()), 1)
        self.assertEqual(json.loads(out.getvalue()), json.loads(output))

    def test_single_empty_and_multiline_arrays_all_preserve_real_values(self):
        for kind in ('dialogue', 'generation', 'model_calls'):
            for rows in ([], [{'ref':'test-one','receipt_s':None}], [{'ref':'test-one'}, {'ref':'test-two'}]):
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    diagnostic.evidence_document(json.dumps({'kind':kind,'rows':rows}, indent=2), kind)
                self.assertEqual(json.loads(out.getvalue())['rows'], rows)

    def test_invalid_or_oversized_document_does_not_emit_partial_success(self):
        values = ['{"kind":"dialogue","rows":[]',
                  '{"kind":"dialogue","rows":[]}\n{"private":"extra"}',
                  '{"kind":"generation","rows":[]}',
                  json.dumps({'kind':'dialogue','rows':[{}]*21}),
                  json.dumps({'kind':'dialogue','rows':['unexpected']})]
        for value in values:
            out = io.StringIO()
            with contextlib.redirect_stdout(out), self.assertRaises((ValueError, diagnostic.DiagnosticFailure)):
                diagnostic.evidence_document(value, 'dialogue')
            self.assertEqual(out.getvalue(), '')

    def test_sections_are_separate_bounded_read_only_transactions(self):
        queries = list(diagnostic.timing_queries())
        self.assertEqual([kind for kind, _ in queries], ['dialogue', 'generation', 'model_calls'])
        for _, sql in queries:
            self.assertTrue(sql.startswith('BEGIN READ ONLY;'))
            self.assertIn("SET LOCAL statement_timeout='5s'", sql)
            self.assertTrue(sql.endswith('ROLLBACK;'))
            self.assertIn('2026-09-27T01:40:40Z', sql)
            self.assertIn('2026-09-27T02:41:00Z', sql)
            self.assertRegex(sql, r'LIMIT (20|60)')
            self.assertNotIn('\\if', sql)
        self.assertIn('BEGIN READ ONLY;', diagnostic.SQL)
        self.assertIn('LIMIT 10', diagnostic.SQL)

    def test_sql_failure_returns_only_sqlstate_not_private_stderr(self):
        result = subprocess.CompletedProcess([], 3, stdout='', stderr='ERROR: 42703: private@example.com\nSQL: secret-provider-key')
        with patch.object(diagnostic.subprocess, 'run', return_value=result):
            with self.assertRaises(diagnostic.DiagnosticFailure) as error:
                diagnostic.query('bounded-test-query')
        self.assertEqual(error.exception.code, 'SQLSTATE_42703')
        self.assertNotIn('private', str(error.exception))

    def test_process_timeout_does_not_echo_input_or_partial_output(self):
        timeout = subprocess.TimeoutExpired('private-command', 30, output='private-prompt')
        with patch.object(diagnostic.subprocess, 'run', side_effect=timeout):
            with self.assertRaises(diagnostic.DiagnosticFailure) as error:
                diagnostic.run(['fixture'], 'private-input')
        self.assertEqual(error.exception.code, 'PROCESS_TIMEOUT')

    def test_generation_failure_keeps_admission_dialogue_and_model_timings(self):
        calls = []
        def query(sql):
            calls.append(sql)
            if sql == diagnostic.SQL:
                return '[]'
            if "'kind','generation'" in sql:
                raise diagnostic.DiagnosticFailure('SQLSTATE_42703')
            kind = 'dialogue' if "'kind','dialogue'" in sql else 'model_calls'
            return json.dumps({'kind': kind, 'rows': []})
        out = io.StringIO()
        with patch.object(diagnostic, 'query', side_effect=query), patch.object(diagnostic, 'run', return_value='{"kind":"live_compiler","rows":0}'), contextlib.redirect_stdout(out):
            code = diagnostic.main()
        result = [json.loads(line) for line in out.getvalue().splitlines()]
        self.assertEqual(code, 1)
        self.assertEqual(len(calls), 4)
        self.assertEqual([row['kind'] for row in result], ['live_compiler', 'dialogue', 'diagnostic_error', 'model_calls', 'diagnostic_summary'])
        self.assertEqual(result[2], {'kind':'diagnostic_error','phase':'generation','code':'SQLSTATE_42703'})
        self.assertEqual(result[-1]['status'], 'partial')
        self.assertEqual(result[-1]['successfulSections'], 3)

    def test_query_uses_existing_database_container_without_writes_or_credentials(self):
        with patch.object(diagnostic, 'run', return_value='[]') as runner:
            diagnostic.query('BEGIN READ ONLY; SELECT 1; ROLLBACK;')
        command, sql = runner.call_args.args
        self.assertEqual(command[:3], ['docker', 'exec', '-i'])
        self.assertEqual(command[3], diagnostic.PREFIX + '-app-db')
        self.assertIn('--no-password', command[-1])
        self.assertIn('VERBOSITY=sqlstate', command[-1])
        self.assertTrue(sql.startswith('BEGIN READ ONLY;'))


if __name__ == '__main__':
    unittest.main()
