"""Actual pinned v2 and original binding with synthetic, metadata-only host I/O."""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
OPS = Path(os.environ.get('DIAGNOSTIC_TEST_OPS', '/repo/ops/review11'))
SEALED = Path(os.environ.get('DIAGNOSTIC_TEST_SEALED', '/sealed.py'))
sys.path.insert(0, str(OPS))
import test_process_entry_integration as integration

SPEC = importlib.util.spec_from_file_location('binding_diagnostic', HERE / 'diagnose-database-binding.py')
D = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(D)
PRIVATE = 'PRIVATE_CONFIGURATION_MUST_NOT_ESCAPE'


def messages(raw):
    result = []
    decoder = json.JSONDecoder()
    while raw.strip():
        raw = raw.lstrip()
        value, count = decoder.raw_decode(raw)
        result.append(value)
        raw = raw[count:]
    return result


def entry():
    raw = SEALED.read_bytes()
    if len(raw) != 369797 or hashlib.sha256(raw).hexdigest() != D.SHA:
        raise AssertionError('fixed sealed v2 changed')
    value = {'__name__': 'binding_fixture'}
    exec(compile(raw, 'sealed-fixture', 'exec'), value)
    return value


class Host(integration.FakeHost):
    def __init__(self, case):
        super().__init__(case)
        self.container_reads = 0

    def run(self, guard, args, data=b'', timeout=20, limit=131072):
        # Every operation must be an original metadata inspection. A regression
        # into SQL or temporary worker creation fails before any simulated I/O.
        if args[0] != 'inspect':
            raise AssertionError('only metadata inspect is permitted')
        value = json.loads(super().run(guard, args, data, timeout, limit))
        if args[2] == 'container':
            self.container_reads += 1
            changed = self.container_reads > 1
            if changed and self.case in ('mount-order', 'both-orders'):
                value['mounts'].reverse()
            if changed and self.case == 'both-orders':
                value['configuredMounts'].reverse()
            if changed and self.case == 'restart':
                value.update(started='2026-10-21T00:00:00Z', restartCount=1)
            if self.case == 'unknown-change':
                value[PRIVATE] = 'first' if not changed else PRIVATE
            if changed and self.case == 'invalid-binding':
                value['image'] = PRIVATE
            if changed and self.case == 'known-private-value':
                value['started'] = PRIVATE
        return self.namespace['canonical'](value)


class BindingDiagnosticTests(unittest.TestCase):
    def execute(self, case='stable'):
        value, host = entry(), Host(case)
        original_module = value['module']

        def module(raw, name):
            loaded = original_module(raw, name)
            if name == 'review11_gates':
                original_load = loaded.load_base
                loaded.load_base = lambda source: host.install(original_load(source))
            return loaded

        value['module'] = module

        def main():
            namespace = value['configure'](value['PACK'])
            namespace['Snapshot'] = lambda: contextlib.nullcontext(host.guard)
            return namespace['main']()

        value['main'] = main
        output = io.StringIO()
        with patch('sys.argv', ['check']), patch('socket.gethostname', return_value='ido-staging-app-01'), contextlib.redirect_stdout(output):
            returned = D.diagnose(value)
        self.assertEqual(returned, 1)
        self.assertNotIn(PRIVATE, output.getvalue())
        parsed = messages(output.getvalue())
        self.assertEqual(len(parsed), 2)
        self.assertEqual(parsed[-1]['entryReturnCode'], 1)
        self.assertEqual(parsed[-1]['databaseQueries'], 0)
        self.assertEqual(parsed[-1]['databaseWrites'], 0)
        self.assertEqual(parsed[-1]['workerContainersStarted'], 0)
        self.assertFalse(parsed[-1]['servicesChanged'])
        self.assertFalse(parsed[-1]['rawConfigurationEmitted'])
        self.assertFalse(parsed[-1]['rolloutReady'])
        self.assertTrue(all(operation == 'inspect' for operation, _ in host.calls))
        self.assertFalse(host.created or host.started or host.removed or host.database.queries)
        return parsed, host

    def test_stable_four_original_bindings_still_stop_before_query(self):
        parsed, host = self.execute()
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_BINDING_PROBE_STOP')
        self.assertEqual(parsed[-1]['status'], 'BINDING_METADATA_OBSERVED')
        self.assertEqual(parsed[-1]['metadataSamples'], 4)
        self.assertEqual(len(host.calls), 12)
        self.assertGreaterEqual(host.guard.checks, 8)
        for item in parsed[-1]['comparisons']:
            self.assertEqual(item['changedFields'], [])
            self.assertFalse(item['unknownFieldChanged'])
            self.assertEqual(item['listOrderOnly'], {'mounts': False, 'configuredMounts': False})

    def test_mount_order_change_is_identified_and_still_stops(self):
        parsed, _ = self.execute('mount-order')
        for item in parsed[-1]['comparisons']:
            self.assertEqual(item['changedFields'], ['container.mounts'])
            self.assertEqual(item['listOrderOnly'], {'mounts': True, 'configuredMounts': False})

    def test_both_mount_orders_are_independently_identified(self):
        parsed, _ = self.execute('both-orders')
        for item in parsed[-1]['comparisons']:
            self.assertEqual(item['changedFields'], ['container.mounts', 'container.configuredMounts'])
            self.assertEqual(item['listOrderOnly'], {'mounts': True, 'configuredMounts': True})

    def test_real_restart_metadata_changes_are_not_order_only(self):
        parsed, _ = self.execute('restart')
        for item in parsed[-1]['comparisons']:
            self.assertEqual(item['changedFields'], ['container.started', 'container.restartCount'])
            self.assertFalse(any(item['listOrderOnly'].values()))

    def test_unknown_keys_and_values_are_reduced_to_boolean(self):
        parsed, _ = self.execute('unknown-change')
        for item in parsed[-1]['comparisons']:
            self.assertTrue(item['unknownFieldChanged'])
            self.assertEqual(item['changedFields'], [])

    def test_known_field_values_are_not_emitted(self):
        parsed, _ = self.execute('known-private-value')
        for item in parsed[-1]['comparisons']:
            self.assertEqual(item['changedFields'], ['container.started'])

    def test_original_binding_rejection_is_retained(self):
        parsed, host = self.execute('invalid-binding')
        self.assertEqual(parsed[0]['code'], 'REVIEW11_DATABASE_CONTAINER')
        self.assertEqual(parsed[-1]['status'], 'BINDING_PROBE_NOT_REACHED')
        self.assertEqual(parsed[-1]['metadataSamples'], 1)
        self.assertEqual(parsed[-1]['comparisons'], [])
        self.assertEqual(len(host.calls), 6)

    def test_compare_never_echoes_nested_private_values(self):
        before = {'container': {'mounts': [{'private': PRIVATE}, {'n': 2}], 'started': PRIVATE},
                  'volume': {}, 'network': {}}
        after = copy.deepcopy(before)
        after['container']['mounts'].reverse()
        after['container']['started'] += '-changed'
        value = D.compare(before, after)
        self.assertNotIn(PRIVATE, json.dumps(value))
        self.assertTrue(value['listOrderOnly']['mounts'])
        self.assertIn('container.started', value['changedFields'])

    def test_changed_mount_content_is_not_misreported_as_order_only(self):
        before = {'container': {'mounts': [{'n': 1}, {'n': 2}]}, 'volume': {}, 'network': {}}
        after = copy.deepcopy(before)
        after['container']['mounts'][1]['n'] = 3
        value = D.compare(before, after)
        self.assertFalse(value['listOrderOnly']['mounts'])
        self.assertEqual(value['changedFields'], ['container.mounts'])

    def test_missing_and_null_field_are_distinct(self):
        before = {'container': {}, 'volume': {}, 'network': {}}
        after = copy.deepcopy(before)
        after['container']['started'] = None
        value = D.compare(before, after)
        self.assertEqual(value['changedFields'], ['container.started'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
