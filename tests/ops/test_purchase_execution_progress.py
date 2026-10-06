"""Runner output distinguishes progress, interruption and completion; no live IO."""
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import test_purchase_execution_package as F

T = F.T


class ProgressTests(unittest.TestCase):
    def run_fixture(self, failure=None):
        printed = []
        def emit(value, **options):
            self.assertIs(options.get('flush'), True)
            printed.append(json.loads(value))
        def execute(*args, **kwargs):
            report = kwargs['report']
            report('backup-and-restore-verification')
            self.assertEqual(printed[-1]['stage'], 'backup-and-restore-verification')
            if failure is not None:raise failure
            report('install-and-check-purchase-schema')
            return dict(status='fixture-finished')
        execution = types.SimpleNamespace(execute=execute, I=types.SimpleNamespace(
            L=types.SimpleNamespace(load_common=lambda path: object()), R=types.SimpleNamespace(ROOT=Path('/fixture'))))
        spec = types.SimpleNamespace(loader=types.SimpleNamespace(exec_module=lambda module: None))
        with patch.object(T.socket, 'gethostname', return_value='ido-staging-app-01'), \
             patch.object(T.sys, 'argv', ['runner', 'apply']), \
             patch.object(T, 'stage', return_value=(Path('/fixture'), lambda: True)), \
             patch.object(T.importlib.util, 'spec_from_file_location', return_value=spec), \
             patch.object(T.importlib.util, 'module_from_spec', side_effect=[execution, object()]), \
             patch('builtins.print', side_effect=emit):
            result = T.run()
        return result, printed

    def test_progress_is_flushed_before_long_stage_and_success_is_final_only(self):
        code, rows = self.run_fixture()
        self.assertEqual(code, 0)
        self.assertEqual([r['stage'] for r in rows], [
            'fixed-controller-and-frozen-maintenance', 'purchase-maintenance',
            'backup-and-restore-verification', 'install-and-check-purchase-schema', 'complete'])
        self.assertTrue(all(r['status']=='purchase-execution-progress' for r in rows[:-1]))
        self.assertEqual(rows[-1]['status'], 'fixture-finished')
        self.assertTrue(all(type(r['elapsedSeconds']) is int for r in rows))

    def test_keyboard_interrupt_preserves_stage_without_claiming_recovery(self):
        code, rows = self.run_fixture(KeyboardInterrupt())
        self.assertEqual(code, 130)
        last = rows[-1]
        self.assertEqual(last['stage'], 'backup-and-restore-verification')
        self.assertEqual(last['code'], 'PURCHASE_EXECUTION_INTERRUPTED')
        self.assertEqual(last['status'], 'purchase-execution-stopped')
        self.assertFalse(last['liveStateVerified'])
        self.assertFalse(last['automaticRetry'])
        self.assertFalse(any(r['stage']=='complete' for r in rows))

    def test_unknown_error_is_sanitized_and_remains_failed(self):
        code, rows = self.run_fixture(RuntimeError('private runtime text must not appear'))
        self.assertEqual(code, 1)
        self.assertEqual(rows[-1]['code'], 'PURCHASE_EXECUTION_FAILED')
        self.assertNotIn('private runtime text', json.dumps(rows))


if __name__ == '__main__':unittest.main()
