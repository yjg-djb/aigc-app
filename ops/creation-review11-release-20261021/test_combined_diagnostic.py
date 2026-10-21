"""Original classifier diagnostics and pinned v2, with passive binding observations."""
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
SPEC = importlib.util.spec_from_file_location('combined_diagnostic', HERE / 'diagnose-classifier-and-binding.py')
C = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(C)
PINNED_DIAGNOSTIC = HERE / 'diagnose-process-classifier.py'
ORIGINAL_HOST = base.Host


class Host(ORIGINAL_HOST):
    def __init__(self, case):
        super().__init__(case)
        self.binding_reads = 0

    def run(self, guard, args, data=b'', timeout=20, limit=131072):
        raw = super().run(guard, args, data, timeout, limit)
        if args[0] == 'inspect' and args[-1] == self.resources['container']['app-db']:
            self.binding_reads += 1
            value = json.loads(raw)
            if self.case == 'second-binding-order' and self.binding_reads >= 2:
                value['mounts'].reverse()
            if self.case == 'third-binding-order' and self.binding_reads >= 3:
                value['configuredMounts'].reverse()
            if self.case == 'unknown-binding-change':
                value[base.PRIVATE] = 'before' if self.binding_reads == 1 else base.PRIVATE
            if self.case == 'private-start-change' and self.binding_reads >= 2:
                value['started'] = base.PRIVATE
            return self.namespace['canonical'](value)
        return raw


class CombinedDiagnosticTests(base.DiagnosticTests):
    def execute(self, case='success', pipe_output=None, pipe_code=7):
        # Install over the original diagnostic for each inherited test, then
        # restore it so wrappers and observations cannot leak between runs.
        with patch.object(base.D, 'instrument', base.D.instrument), patch.object(base, 'Host', Host):
            C.install(base.D.__dict__)
            returned, parsed, host = super().execute(case, pipe_output, pipe_code)
        detail = parsed[-1]
        observations = detail['bindingObservations']
        self.assertEqual(len(observations), host.binding_reads)
        if observations:
            self.assertEqual(observations[0], {'check': 1, 'baselineCaptured': True})
        self.assertNotIn(base.PRIVATE, json.dumps(detail))
        if returned == 0:
            self.assertEqual(len(observations), 3)
            self.assertEqual(sum(operation == 'exec' for operation, _ in host.calls), 1)
            self.assertEqual(len(host.created), 3)
            self.assertEqual(set(host.created), set(host.removed))
            self.assertTrue(all(item['changedFields'] == [] for item in observations[1:]))
        return returned, parsed, host

    def test_second_binding_mount_order_change_preserves_original_refusal(self):
        returned, parsed, host = self.execute('second-binding-order')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_BINDING_CHANGED')
        self.assertFalse(parsed[-1]['classifierEntered'])
        self.assertEqual(len(parsed[-1]['bindingObservations']), 2)
        change = parsed[-1]['bindingObservations'][1]
        self.assertEqual(change['changedFields'], ['container.mounts'])
        self.assertEqual(change['listOrderOnly'], {'mounts': True, 'configuredMounts': False})
        self.assertEqual(sum(operation == 'exec' for operation, _ in host.calls), 1)
        self.assertFalse(host.created or host.started or host.removed)

    def test_third_binding_order_change_still_refuses_after_clean_workers(self):
        returned, parsed, host = self.execute('third-binding-order')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_PROCESS_BINDING_CHANGED')
        self.assertTrue(parsed[-1]['classificationReturned'])
        self.assertEqual(len(parsed[-1]['bindingObservations']), 3)
        change = parsed[-1]['bindingObservations'][2]
        self.assertEqual(change['changedFields'], ['container.configuredMounts'])
        self.assertTrue(change['listOrderOnly']['configuredMounts'])
        self.assertEqual(len(host.created), 3)
        self.assertEqual(set(host.created), set(host.removed))

    def test_unknown_binding_field_or_value_is_only_a_boolean(self):
        returned, parsed, host = self.execute('unknown-binding-change')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_BINDING_CHANGED')
        change = parsed[-1]['bindingObservations'][1]
        self.assertEqual(change['changedFields'], [])
        self.assertTrue(change['unknownFieldChanged'])
        self.assertFalse(host.created)

    def test_known_binding_field_private_value_is_not_output(self):
        returned, parsed, host = self.execute('private-start-change')
        self.assertEqual(returned, 1)
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_BINDING_CHANGED')
        self.assertEqual(parsed[-1]['bindingObservations'][1]['changedFields'], ['container.started'])
        self.assertFalse(host.created)

    def test_actual_main_loads_hash_pinned_original_diagnostic(self):
        raw = PINNED_DIAGNOSTIC.read_bytes()
        self.assertEqual(len(raw), 14004)
        self.assertEqual(hashlib.sha256(raw).hexdigest(), C.SHA)
        seen = []
        original = C.install

        def install(value):
            self.assertEqual(value['SHA'], base.D.SHA)
            self.assertEqual(value['SIZE'], 369797)
            self.assertTrue(callable(value['diagnose']) and callable(value['instrument']))
            original(value)
            # Verify main delegates without executing host I/O in this loader test.
            value['main'] = lambda: seen.append(True) or 23

        with patch.object(C, 'PATH', str(PINNED_DIAGNOSTIC)), patch.object(C, 'install', side_effect=install):
            self.assertEqual(C.main(), 23)
        self.assertEqual(seen, [True])

    def test_actual_main_refuses_same_size_changed_diagnostic_without_loading(self):
        raw = PINNED_DIAGNOSTIC.read_bytes()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'changed.py'
            path.write_bytes(b'!' + raw[1:])
            output = io.StringIO()
            with patch.object(C, 'PATH', str(path)), patch.object(C, 'install') as install, contextlib.redirect_stdout(output):
                self.assertEqual(C.main(), 1)
            install.assert_not_called()
            self.assertEqual(json.loads(output.getvalue()), {'status': 'COMBINED_DIAGNOSTIC_STOPPED', 'rolloutReady': False})


if __name__ == '__main__':
    unittest.main(verbosity=2)
