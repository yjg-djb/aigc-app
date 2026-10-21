"""Pinned scanner input-limit observations; synthetic host I/O and no real database."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import test_classifier_diagnostic as base

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('input_limit_diagnostic', HERE / 'diagnose-input-limit.py')
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
PINNED_DIAGNOSTIC = HERE / 'diagnose-process-classifier.py'
ORIGINAL_HOST = base.Host


def rows_for(case):
    if case == 'small-integer-estimate':
        return [{'snapshot': {'numbers': [0] * 10000}} for _ in range(8)]
    if case == 'node-count':
        return [{'snapshot': {'nodes': [None] * 110000}} for _ in range(2)]
    if case == 'nesting-depth':
        value = {}
        for _ in range(60):
            value = {'nested': value}
        return [{'snapshot': value}]
    if case == 'key-length':
        return [{'snapshot': {'k' * 257: 0}}]
    if case == 'integer-bits':
        return [{'snapshot': {'integer': 1 << 1024}}]
    return None


class Host(ORIGINAL_HOST):
    def run(self, guard, args, data=b'', timeout=20, limit=131072):
        raw = super().run(guard, args, data, timeout, limit)
        rows = rows_for(self.case) if args[0] == 'exec' else None
        if rows is not None:
            value = json.loads(raw)
            projection = value['process']
            projection['snapshot']['tables']['agent_runtime_tasks'] = {'totalRows': len(rows), 'rows': rows}
            projection['enumeration']['agent_runtime_tasks'] = {'totalRows': len(rows), 'selectedRows': len(rows)}
            return self.namespace['canonical'](value)
        return raw


class InputLimitDiagnosticTests(base.DiagnosticTests):
    def execute(self, case='success', pipe_output=None, pipe_code=7):
        with patch.object(base.D, 'instrument', base.D.instrument), patch.object(base, 'Host', Host):
            C.install(base.D.__dict__)
            returned, parsed, host = super().execute(case, pipe_output, pipe_code)
        self.assertNotIn(base.PRIVATE, json.dumps(parsed[-1]))
        return returned, parsed, host

    def rejected(self, case, check, line):
        returned, parsed, host = self.execute(case)
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_PROCESS_CLASSIFIER_FAILED')
        detail = parsed[-1]
        self.assertTrue(detail['classifierEntered'])
        self.assertFalse(detail['classificationReturned'])
        self.assertEqual(detail['phase'], 'initial-validation')
        self.assertEqual(detail['transportCode'], 'REVIEW11_PROCESS_TRANSPORT_INPUT_LIMIT_OR_SHAPE')
        self.assertEqual(detail['createCommandsSucceeded'], 0)
        self.assertEqual(detail['workerStartAttempts'], 0)
        self.assertFalse(host.created or host.started or host.removed)
        self.assertEqual(sum(operation == 'exec' for operation, _ in host.calls), 1)
        failure = detail['inputFailure']
        self.assertEqual(failure['code'], 'REVIEW11_PROCESS_SCAN_INPUT_LIMIT')
        self.assertEqual(failure['check'], check)
        self.assertEqual(failure['sourceLine'], line)
        self.assertFalse(failure['rawValuesEmitted'])
        self.assertEqual(failure['limits'], {'nodes': 200000, 'depth': 48, 'bytes': 25165824})
        return failure['counts']

    def test_small_integer_estimate_identifies_scalar_budget(self):
        counts = self.rejected('small-integer-estimate', 'SCALAR_BYTE_ESTIMATE', 70)
        self.assertGreater(counts['scalarByteEstimate'], 25165824)
        self.assertLess(counts['visitedNodes'] + counts['pendingNodes'], 200000)
        self.assertLess(counts['depth'], 48)

    def test_node_count_identifies_pending_node_limit(self):
        counts = self.rejected('node-count', 'PENDING_NODE_COUNT', 60)
        self.assertGreater(counts['currentContainerItems'] + counts['visitedNodes'] + counts['pendingNodes'], 200000)
        self.assertLess(counts['scalarByteEstimate'], 25165824)

    def test_deep_object_identifies_depth_limit(self):
        counts = self.rejected('nesting-depth', 'NODE_COUNT_OR_DEPTH', 53)
        self.assertEqual(counts['depth'], 49)
        self.assertLess(counts['visitedNodes'], 200000)

    def test_long_key_identifies_key_characters(self):
        counts = self.rejected('key-length', 'KEY_LENGTH', 63)
        self.assertEqual(counts['maxKeyCharacters'], 257)

    def test_large_integer_identifies_bit_length(self):
        counts = self.rejected('integer-bits', 'INTEGER_BITS', 57)
        self.assertEqual(counts['integerBits'], 1025)

    def test_fixed_source_hash_and_all_line_mappings_match(self):
        source = (base.OPS / 'compatibility-process-scan.py').read_bytes()
        self.assertEqual(hashlib.sha256(source).hexdigest(), C.AGGREGATE_SHA)
        lines = source.decode().splitlines()
        expected = {
            53: 'count <= MAX_NODES and depth <= MAX_DEPTH',
            56: 'math.isfinite(current)', 57: 'current.bit_length() <= 1024',
            58: 'scalar_bytes += text_bytes(current)',
            60: 'len(current) + len(stack) + count <= MAX_NODES',
            62: 'all(type(key) is str for key in current)',
            63: 'all(len(key) <= 256 for key in current)',
            64: 'scalar_bytes += sum(text_bytes(key) + 4',
            69: 'raise ScanRefused', 70: 'scalar_bytes <= MAX_BYTES',
            72: 'raw = json.dumps', 73: 'encoded = raw.encode',
            75: 'raise ScanRefused', 76: 'len(encoded) <= MAX_BYTES',
            77: 'return json.loads(raw)',
        }
        self.assertEqual(set(C.SITES), set(expected))
        for line, marker in expected.items():
            self.assertIn(marker, lines[line - 1])

    def test_unknown_exception_values_never_stringified_or_emitted(self):
        class PrivateError(Exception):
            def __str__(self):
                raise AssertionError('never stringify')
        def original(value):
            private = value
            raise PrivateError(private)
        try:
            original(base.PRIVATE)
        except PrivateError as error:
            detail = C.detail(error, original)
        self.assertEqual(detail['code'], 'OTHER')
        self.assertEqual(detail['check'], 'OTHER')
        self.assertNotIn(base.PRIVATE, json.dumps(detail))
        self.assertFalse(detail['rawValuesEmitted'])
        self.assertIsNone(C.number(True))
        self.assertIsNone(C.number(-1))
        self.assertIsNone(C.number(2 ** 63))

    def test_actual_main_loads_fixed_hash_original_diagnostic(self):
        raw = PINNED_DIAGNOSTIC.read_bytes()
        self.assertEqual(len(raw), 14004)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), C.SHA)
        original_install = C.install
        seen = []
        def install(value):
            self.assertEqual(value['SHA'], base.D.SHA)
            self.assertEqual(value['SIZE'], 369797)
            original_install(value)
            value['main'] = lambda: seen.append(True) or 23
        with patch.object(C, 'PATH', str(PINNED_DIAGNOSTIC)), patch.object(C, 'install', side_effect=install):
            self.assertEqual(C.main(), 23)
        self.assertEqual(seen, [True])

    def test_actual_main_refuses_same_size_corrupted_source(self):
        raw = PINNED_DIAGNOSTIC.read_bytes()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'changed.py'
            path.write_bytes(b'!' + raw[1:])
            output = io.StringIO()
            with patch.object(C, 'PATH', str(path)), patch.object(C, 'install') as install, contextlib.redirect_stdout(output):
                self.assertEqual(C.main(), 1)
            install.assert_not_called()
            self.assertEqual(json.loads(output.getvalue()), {'status': 'INPUT_DIAGNOSTIC_STOPPED', 'rolloutReady': False})


if __name__ == '__main__':
    unittest.main(verbosity=2)
