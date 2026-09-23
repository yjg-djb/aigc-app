"""Run with Python in a disposable Linux container: no Docker socket or live state."""
import copy
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch
import zlib

ROOT = Path('/repo')
assert os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


SWITCH = load(ROOT / 'ops/display-repair/switch.py')
DERIVE = load(ROOT / 'ops/display-repair/derive.py')
CATALOG = load(ROOT / 'ops/display-repair/catalog.py')
REPAIR = load(ROOT / 'scripts/experience-catalog/repair-ski-try-on.py')


class Lifecycle(unittest.TestCase):
    def fixture(self, failure=None, catalog_failure=False):
        base = load(ROOT / 'ops/management/switch-management-login-runtime.py')
        catalog = types.SimpleNamespace(apply=lambda *args: (_ for _ in ()).throw(ValueError())
            if catalog_failure else dict(updated=5, verified=5))
        cls = SWITCH.host_class(base, DERIVE, {}, catalog, REPAIR)
        host = cls.__new__(cls)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        host.folder = Path(folder.name) / 'intent'
        host.initial_raw = b'fixed historical progress'
        events = []
        host.C = types.SimpleNamespace(fsync_directory=lambda p: None,
            read=lambda p, **kwargs: p.read_bytes())
        host.check = lambda: events.append('check')
        host.lease = lambda: True
        host.live_review = lambda: {'sha256': 'unchanged'}
        host.window = types.SimpleNamespace(clock=lambda: {'tick': 1}, elapsed=lambda a, b: 10)
        host.reader = types.SimpleNamespace(read=lambda: {'state': 'test'})
        host.binding = types.SimpleNamespace(baseline_units=lambda: {'main': {'unit': b'unit', 'theme': b'theme'}})
        host.units = types.SimpleNamespace(UNITS=('main', 'recovery'), dropins=lambda p: {'main': b'original'})
        host.health = types.SimpleNamespace(verify_ready=lambda *args: True)
        def record(name, value):
            events.append(name)
            with (host.folder / (name + '.json')).open('xb') as out:
                out.write(json.dumps(value).encode())
        host.record = record
        host.close_gates = lambda: events.append('close')
        host.live_database = lambda: events.append('database-idle')
        host.systemctl = lambda *args, **kwargs: events.append('stop')
        host.stopped = lambda: events.append('stopped')
        host.select = lambda reverse=False: events.append('select-old' if reverse else 'select-new')
        def start(key):
            host.guard('start')
            events.append('start-' + key)
            if failure == key or failure == 'both':
                raise ValueError('INJECTED_START_FAILURE')
        host.start = start
        host.reopen = lambda key: events.append('open-' + key)
        return host, events

    def test_success_restores_business_before_catalog(self):
        host, events = self.fixture()
        result = host.apply(lambda scope: scope == SWITCH.SCOPE)
        self.assertEqual(result['status'], 'display-repair-live')
        self.assertEqual(events.count('start-after'), 1)
        self.assertNotIn('start-before', events)
        self.assertLess(events.index('database-idle'), events.index('stop'))
        self.assertEqual(json.loads((host.folder / 'intent.json').read_bytes())['scope'], SWITCH.SCOPE)

    def test_new_start_failure_restores_old_once_without_catalog_write(self):
        host, events = self.fixture(failure='after')
        result = host.apply(lambda _: True)
        self.assertEqual(result['status'], 'display-repair-restored-old')
        self.assertEqual(events.count('start-after'), 1)
        self.assertEqual(events.count('start-before'), 1)
        self.assertIn('open-before', events)
        self.assertNotIn('catalog-before', events)

    def test_double_failure_keeps_closed_and_stopped(self):
        host, events = self.fixture(failure='both')
        with self.assertRaises(ValueError):
            host.apply(lambda _: True)
        self.assertEqual(events[-1], 'cleanup-complete')
        self.assertNotIn('open-before', events)
        self.assertNotIn('open-after', events)
        self.assertEqual(events.count('start-after'), 1)

    def test_uncertain_catalog_never_retries_or_stops_healthy_service(self):
        host, events = self.fixture(catalog_failure=True)
        result = host.apply(lambda _: True)
        self.assertEqual(result['status'], 'display-service-live-catalog-unconfirmed')
        self.assertEqual(events.count('stop'), 1)
        self.assertNotIn('start-before', events)

    def test_no_authorization_means_no_actions(self):
        host, events = self.fixture()
        with self.assertRaises(ValueError):
            host.apply(lambda _: False)
        self.assertEqual(events, [])

    def test_expired_window_cannot_start_but_cleanup_can_stop(self):
        host, events = self.fixture()
        host.apply(lambda _: True)
        host.window.elapsed = lambda a, b: 1801
        with self.assertRaises(ValueError):
            host.guard('start')
        host.safe_stop()
        self.assertEqual(events[-1], 'cleanup-complete')
        with self.assertRaises(ValueError):
            host.guard('start')

    def test_operations_fingerprint_rejects_paused_or_missing_acceptance(self):
        value = dict(schema=[dict(version=1, checksum='b1eb145cdd63498011037939e4575bd53883d24496e5f11b1dc64b858e0d4f9e')],
            mediaSchema=[dict(version=1, checksum='6da571d76e2b9d5153e5bab011c5006c48519614a3cede626c289fd91f152725')],
            settings={'enabled': True}, bindings=[{'capability': c} for c in ('dialogue','image','vision','review')], reviewAccepted=True)
        self.assertIn('sha256', SWITCH.operations_fingerprint(value))
        for changed in ({**value, 'reviewAccepted': False}, {**value, 'settings': {'enabled': False}},
                        {**value, 'bindings': []}, {**value, 'mediaSchema': []}):
            with self.assertRaises(ValueError):
                SWITCH.operations_fingerprint(changed)


class SealedControl(unittest.TestCase):
    def test_sealed_bytes_match_reviewed_sources_and_wrong_scope_cannot_read_host(self):
        control = load(ROOT / '.tmp/display-repair-20260923-v1/display-repair-control.py')
        self.assertEqual(set(control.SOURCES), {'switch.py', 'catalog.py'})
        for name, sealed in control.SOURCES.items():
            raw = zlib.decompress(base64.b64decode(sealed['data']))
            self.assertEqual(hashlib.sha256(raw).hexdigest(), sealed['sha256'])
            self.assertEqual(raw, (ROOT / 'ops/display-repair' / name).read_bytes().replace(b'\r\n', b'\n'))
        with patch.object(control.socket, 'gethostname', return_value='ido-staging-app-01'), \
                patch.object(control, 'read', side_effect=AssertionError('host read before scope check')) as reader:
            with self.assertRaisesRegex(ValueError, 'DISPLAY_CONTROL_REFUSED'):
                control.run('apply', 'wrong-scope')
            reader.assert_not_called()


class ReleaseInputs(unittest.TestCase):
    def test_actual_reader_accepts_successor_and_rejects_changed_launcher(self):
        source = ROOT / '.tmp/display-repair-20260923-v1/host-runtime'
        for parent in ('runtime', 'release'):
            for file in (source / parent).rglob('*'):
                if file.is_file():
                    target = Path(DERIVE.AFTER) / file.relative_to(source)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(file.read_bytes()); target.chmod(0o444)
        release = load(Path(DERIVE.AFTER) / 'runtime/linux-release.py')
        self.assertEqual(release.ROOT_PARTS, ('srv', 'ido-mobile-candidate-v1', Path(DERIVE.AFTER).name, 'release'))
        args = ('34bcd68236c945dcaa6c181b1d505867', '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6')
        proof = release.verify_release_inputs(*args)
        self.assertEqual(proof.recheck()['status'], 'public-release-inputs-verified')
        proof.close()
        target = Path(DERIVE.AFTER) / 'release' / args[0] / 'agent-start.py'
        target.chmod(0o644); target.write_bytes(target.read_bytes() + b'\n'); target.chmod(0o444)
        with self.assertRaises(release.ReleaseError):
            release.verify_release_inputs(*args)


if __name__ == '__main__':
    # Actual Linux atomic unit replacement, uid-1000 state worker and public
    # release reader, with only external systemd/host-account calls as fixtures.
    old = load(ROOT / 'scripts/rehearse-management-login-switch.py')
    SWITCH.host_class(old.S, DERIVE, {}, CATALOG, REPAIR)
    old.BEFORE_SOURCE = '.tmp/managed-system-models-20260923-v3/runtime'
    old.AFTER_SOURCE = '.tmp/display-repair-20260923-v1/host-runtime'
    suite = unittest.TestSuite([unittest.defaultTestLoader.loadTestsFromTestCase(Lifecycle),
        unittest.defaultTestLoader.loadTestsFromTestCase(SealedControl),
        old.RoundTrip('test_actual_owner_state_and_atomic_units_round_trip'),
        unittest.defaultTestLoader.loadTestsFromTestCase(ReleaseInputs)])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
