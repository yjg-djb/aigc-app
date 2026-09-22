"""Real Progress lease + host entry ordering; external observations are fixtures.

These tests never stand in for the pending real-host preflight.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import time
import types
import unittest

ROOT = Path(__file__).parents[2]


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


F = load(Path(__file__).with_name('test_designer_maintenance_flow.py'))


class HostEntryTests(unittest.TestCase):
    def setUp(self):
        F.MaintenanceFlowTests.setUp(self)
        self.E = load(ROOT / 'ops/designer-orders/maintenance-host-entry.py')
        # Explicit relocation and baseline fixture, never production pin adoption.
        self.progress.close()
        value = dict(self.initial, phase='opened', revision=235)
        path = self.common.PRIVATE / 'progress.json'
        path.write_bytes(self.common.canonical(value))
        self.E.BASELINE = hashlib.sha256(self.common.canonical(value)).hexdigest()
        self.events = []
        self.valid = dict(health=True, schema=True, idle=True, candidate=True, gate=False)
        self.expired, self.fail_tools = False, False
        self.common.target = lambda: self.events.append('target')
        self.saved_progress = self.common.Progress
        def progress(pin):
            self.progress = self.saved_progress(pin)
            return self.progress
        self.common.Progress = progress
        def observer(ctx, current):
            result = F.FLOW.S.RuntimeStopGuard(ctx, current)
            result.health.verify_ready = lambda *args: self.valid['health']
            return result
        self.window = load(ROOT / 'ops/designer-orders/maintenance-review.py').W
        self.context['modules']['window'] = self.window
        self.context['modules']['renewal'] = object()
        self.context['modules']['operator'].F.PLAN.update(acceptanceId=self.window.ACCEPTANCE, afterTemplate=self.window.TEMPLATE)
        def query(sql):
            self.assertEqual(sql, self.window.SQL)
            self.events.append('proof')
            return dict(databaseNow=time.time(), acceptanceId=self.window.ACCEPTANCE,
                scopeHash=self.window.SCOPE, state='completed', purpose='probe', decision='allow',
                completedAt=time.time() - (90000 if self.expired else 3600))
        self.context['modules']['database'] = types.SimpleNamespace(Database=lambda *args: types.SimpleNamespace(
            verify_schema=lambda: self.valid['schema'], verify_idle=lambda _: self.valid['idle'], database=query))
        def verify_delivery(*args):
            self.events.append('candidate')
            return self.valid['candidate']
        flow = types.SimpleNamespace(B=F.FLOW.B, U=F.FLOW.U, S=types.SimpleNamespace(
            RuntimeStopGuard=observer, TransitionStopGuard=lambda *args: types.SimpleNamespace(state=lambda: self.state.copy())))
        binding = types.SimpleNamespace(RuntimeBinding=lambda C: types.SimpleNamespace(verify_image_delivery=verify_delivery))
        read = self.common.read
        def read_gate(path, *args, **kwargs):
            if path == Path(F.FLOW.U.AFTER) / 'runtime/linux-admission.py':
                return ('def verify():\n return ' + str(self.valid['gate']) + '\n').encode()
            return read(path, *args, **kwargs)
        self.common.read = read_gate
        self.loaded = {'flow': flow, 'runtime-binding': binding, 'transition-worker': types.SimpleNamespace(PINS={})}
        self.loaded['review'] = types.SimpleNamespace(W=self.window, PLAN=dict(acceptanceId=self.window.ACCEPTANCE, afterTemplate=self.window.TEMPLATE),
            database=lambda ctx, C, state, guard: ctx['modules']['database'].Database(),
            verify_receipt=lambda *args: True)  # Explicit provider receipt boundary.
        self.sources = {'explicit-fixture': b'fixture'}
        self.E.context = lambda *args: (self.context, self.loaded, self.sources)
        def verify(_):
            self.events.append('tools-final')
            if self.fail_tools:
                raise ValueError('FIXTURE_TOOLS_CHANGED')
            return self.sources
        self.verifier = types.SimpleNamespace(decode=json.loads, verify=verify)

    def tearDown(self):
        F.MaintenanceFlowTests.tearDown(self)

    def new_flow(self):
        return F.MaintenanceFlowTests.new_flow(self)

    def test_preflight_keeps_baseline_and_open_service_untouched(self):
        before = (self.common.PRIVATE / 'progress.json').read_bytes()
        result = self.E.check(self.verifier, 'f' * 64)
        self.assertEqual(result['status'], 'designer-maintenance-host-check-passed')
        self.assertEqual((result['servicesStopped'], result['containersCreated'], result['moderationPosts']), (0, 0, 0))
        self.assertFalse(result['maintenanceAuthorized'])
        self.assertEqual((self.common.PRIVATE / 'progress.json').read_bytes(), before)
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.stops, 0)
        self.assertEqual(self.events, ['target', 'proof', 'candidate', 'tools-final'])

    def test_expired_proof_refuses_before_candidate_check(self):
        self.expired = True
        with self.assertRaises(ValueError):
            self.E.check(self.verifier, 'f' * 64)
        self.assertNotIn('candidate', self.events)
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.stops, 0)

    def test_failed_readiness_schema_idle_delivery_or_open_candidate_refuses(self):
        original = dict(self.valid)
        for key in self.valid:
            self.valid = {**original, key: not original[key]}
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.E.check(self.verifier, 'f' * 64)
            self.assertIsNone(self.progress.fd)
            self.assertEqual(self.stops, 0)

    def test_changed_tools_close_lease_without_mutation(self):
        self.fail_tools = True
        with self.assertRaises(ValueError):
            self.E.check(self.verifier, 'f' * 64)
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.stops, 0)

    def execution_fixture(self):
        self.loaded['flow'].J = F.FLOW.J
        self.loaded['flow'].MaintenanceFlow = F.FLOW.MaintenanceFlow

    def test_execute_requires_scoped_authority_before_mutation(self):
        self.execution_fixture()
        with self.assertRaises(ValueError):
            self.E.execute(self.verifier, 'f' * 64, mode='apply', authorize=lambda *args: False)
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.stops, 0)
        self.assertNotIn('proof', self.events)

    def test_execute_expired_original_proof_never_stops_services(self):
        self.execution_fixture()
        self.expired = True
        with self.assertRaises(ValueError):
            self.E.execute(self.verifier, 'f' * 64, mode='apply', authorize=lambda *args: True)
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.stops, 0)
        self.assertFalse((self.common.PRIVATE / 'designer-stop-intent.json').exists())
        self.assertFalse((self.common.PRIVATE / 'designer-review-clock.json').exists())

    def test_resume_before_stop_rechecks_current_idle_without_new_proof(self):
        self.execution_fixture()
        self.valid['idle'] = False
        with self.assertRaises(ValueError):
            self.E.execute(self.verifier, 'f' * 64, mode='resume', authorize=lambda *args: True)
        self.assertIsNone(self.progress.fd)
        self.assertEqual(self.stops, 0)
        self.assertNotIn('proof', self.events)

    def test_saved_proof_cannot_be_recaptured_and_expiry_is_not_refreshed(self):
        self.progress = self.saved_progress(self.initial['manifestSha256'])
        observer = F.FLOW.S.RuntimeStopGuard(self.context, self.progress)
        proof = self.E.ProofWindow(self.common, self.window, self.context['modules']['operator'].F.PLAN,
                                   observer.assert_lease)
        query = self.context['modules']['database'].Database().database
        proof.save(query)
        before = proof.path.read_bytes()
        with self.assertRaises(ValueError):
            proof.save(query)
        self.assertEqual(self.events.count('proof'), 1)
        data = json.loads(before)
        self.window.clock = lambda: {**data['after'], 'uptime': data['after']['uptime'] + 1801,
                                    'wall': data['after']['wall'] + 1801}
        with self.assertRaises(ValueError):
            proof.verify('start')
        self.assertEqual(proof.path.read_bytes(), before)
        self.assertEqual(self.stops, 0)


if __name__ == '__main__':
    unittest.main()
