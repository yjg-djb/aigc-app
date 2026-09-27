import contextlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[2] / 'ops/display-repair/native-round7-diagnostic.py'
spec = importlib.util.spec_from_file_location('round7', SOURCE)
diagnostic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnostic)
spec_v2 = importlib.util.spec_from_file_location('round7_v2', SOURCE.with_name('native-round7-diagnostic-v2.py'))
diagnostic_v2 = importlib.util.module_from_spec(spec_v2)
spec_v2.loader.exec_module(diagnostic_v2)


class DiagnosticTests(unittest.TestCase):
    def test_followup_preserves_failure_code_and_first_review_flags(self):
        output = '[{"engine_ref":"e87871affaff","review_failure_code":"MODEL_RESPONSE_INVALID","reviewed":"false"},\n {"fidelity":"0.91","person_score":"0.89","head_visible":"true"}]'
        rows = diagnostic_v2.parse_rows(output, 20)
        self.assertEqual(rows[0]['review_failure_code'], 'MODEL_RESPONSE_INVALID')
        self.assertEqual(rows[1]['person_score'], '0.89')
        self.assertEqual(set(diagnostic_v2.QUERIES), {'display_reviews', 'review_receipts', 'garment_review_receipts'})

    def test_followup_emits_only_numeric_runtime_settings(self):
        safe = {'model_request_timeout_seconds': 120, 'model_image_request_timeout_seconds': 300,
                'direct_ark_vision_max_output_tokens': 4000}
        with patch.object(diagnostic_v2.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, json.dumps(safe), '')):
            self.assertEqual(diagnostic_v2.runtime_limits(), safe)
        for unsafe in ({**safe, 'api_key': 'private'}, {**safe, 'model_request_timeout_seconds': 'secret'}):
            with patch.object(diagnostic_v2.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, json.dumps(unsafe), '')):
                with self.assertRaisesRegex(diagnostic_v2.DiagnosticFailure, '^RUNTIME_LIMITS_UNAVAILABLE$'):
                    diagnostic_v2.runtime_limits()

    def test_followup_sql_stays_readonly_with_no_prompt_or_receipt_bodies(self):
        with patch.object(diagnostic_v2.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, '[]', '')) as run:
            for _, sql in diagnostic_v2.QUERIES.values():
                diagnostic_v2.query(sql)
            self.assertEqual(run.call_count, 3)
            for call in run.call_args_list:
                sql = call.kwargs['input']
                self.assertTrue(sql.startswith('BEGIN READ ONLY;'))
                self.assertTrue(sql.endswith('ROLLBACK;'))
                self.assertNotRegex(sql, r'(?i)\b(insert|update|delete|alter|drop)\b')
                self.assertNotIn('m.receipt,', sql)
                self.assertNotIn("->>'rationale'", sql)

    def test_nonempty_postgres_multiline_document_and_no_free_text(self):
        output = '[{"ref":"0123456789ab","execution_s":135.12,"created_at":"2026-09-27T06:15:15+00:00"},\n {"code":"https://private.invalid/prompt","passed":"false"}]\n'
        rows = diagnostic.parse_rows(output, 10)
        self.assertEqual(rows[0]['execution_s'], 135.12)
        self.assertEqual(rows[1], {'code': '[redacted]', 'passed': 'false'})
        for bad in ('[{"prompt":"private"}]', '[{"code":{"text":"private"}}]', '{}'):
            with self.assertRaises(diagnostic.DiagnosticFailure):
                diagnostic.parse_rows(bad, 10)

    def test_separate_read_only_transactions_and_redacted_failure(self):
        with patch.object(diagnostic.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, '[]', '')) as run:
            for _, statement in diagnostic.QUERIES.values():
                self.assertEqual(diagnostic.query(statement), '[]')
            self.assertEqual(run.call_count, 6)
            for call in run.call_args_list:
                sql = call.kwargs['input']
                self.assertTrue(sql.startswith('BEGIN READ ONLY;'))
                self.assertTrue(sql.endswith('ROLLBACK;'))
                self.assertIn("statement_timeout='5s'", sql)
                self.assertNotRegex(sql, r'(?i)\b(insert|update|delete|alter|drop)\b')
                self.assertIn('-app-db', ' '.join(call.args[0]))
        with patch.object(diagnostic.subprocess, 'run', return_value=subprocess.CompletedProcess([], 1, '', 'ERROR: 42P01 private query details')):
            with self.assertRaisesRegex(diagnostic.DiagnosticFailure, '^SQLSTATE_42P01$'):
                diagnostic.query('SELECT 1')

    def test_failed_section_does_not_discard_nonempty_evidence_or_stop_others(self):
        outputs = ['[{"ref":"0123456789ab","state":"completed"}]', diagnostic.DiagnosticFailure('COMMAND_FAILED'), '[]', '[]', '[]', '[{"capability":"image","receipt_s":60.5,"has_receipt":true}]']
        buffer = io.StringIO()
        with patch.object(diagnostic, 'query', side_effect=outputs), contextlib.redirect_stdout(buffer):
            self.assertEqual(diagnostic.main(), 1)
        values = [json.loads(line) for line in buffer.getvalue().splitlines()]
        self.assertEqual(values[1]['rows'][0]['state'], 'completed')
        self.assertEqual(values[-2]['rows'][0]['receipt_s'], 60.5)
        self.assertEqual(values[-1]['successfulSections'], 5)


if __name__ == '__main__':
    unittest.main()
