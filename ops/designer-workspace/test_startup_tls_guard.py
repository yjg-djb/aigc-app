"""Restart preconditions through the actual workspace lifecycle; no live host actions."""
import contextlib
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


W = load('guard_workspace', ROOT / 'ops/designer-workspace/rollout-switch.py')
F = load('guard_flow', ROOT / 'ops/designer-flow/rollout-switch.py')
W.configure(F)


class GuardLifecycleTests(unittest.TestCase):
    def host(self, failure_at=None):
        events = []
        database = types.SimpleNamespace(status=lambda h: True, recovery_status=lambda h: {'present': True},
            idle=lambda h: None, install=lambda h, sql: events.append('backup'))
        derive = types.SimpleNamespace(sha=lambda raw: 'a' * 64, BEFORE='/old', AFTER='/new', PARENT='b' * 64,
            OLD_TEMPLATE='c' * 64, ID='d' * 32, IMAGES={'api': 'image'}, SOURCE='source', IMAGE_SOURCES={},
            SCHEMA='schema', GENERATION_SCHEMA='generation')
        # Keep the production check/apply/record orchestration. Only host transports are fixtures.
        class Base:
            def record(self, name, value):
                events.append(name)
                if name == 'intent':
                    self.saved_intent = value
            def live_database(self): return True
            def lease(self): return True
            def verify_release_inputs(self): return True
            def selected(self): return 'before'
            def theme_health(self): return True
            def live_review(self): return {'same': True}
            def close_gates(self): events.append('close')
            def systemctl(self, *args, **kwargs): events.append('stop')
            def stopped(self): events.append('stopped')
            def select(self, reverse=False): events.append('select-old' if reverse else 'select-new')
            def start(self, key): events.append('start-' + key)
        cls = W.host_class(types.SimpleNamespace(Switch=Base), derive,
            {'ai-deployment-manifest.json': b'manifest', 'runtime/linux-runtime-template.json': b'template'},
            None, database, b'sql')
        h = cls()
        h.verify_delivery = lambda: True
        h.live_review = lambda: {'same': True}
        h.template_health = lambda: True
        h.reopen = lambda key: events.append('open-' + key)
        h.initial_raw = b'progress'
        h.reader = types.SimpleNamespace(read=lambda: {'state': 'fixture'})
        h.health = types.SimpleNamespace(verify_ready=lambda *args: True)
        h.window = types.SimpleNamespace(clock=lambda: 1, elapsed=lambda a, b: 10)
        h.binding = types.SimpleNamespace(baseline_units=lambda: {'main': {'unit': b'unit'}})
        h.units = types.SimpleNamespace(UNITS=('main', 'recovery'), dropins=lambda p: {'main': b'old'})
        h.gates = {'after': types.SimpleNamespace(verify=lambda: False)}
        h.folder = types.SimpleNamespace(exists=lambda: False, is_symlink=lambda: False,
            mkdir=lambda **kw: events.append('intent-directory'), parent='/private')
        h.C = types.SimpleNamespace(fsync_directory=lambda p: None)
        h.guard = lambda *args: True
        h.verified = 0
        def verify():
            h.verified += 1
            events.append('tls-' + str(h.verified))
            if h.verified == failure_at:
                raise ValueError('TLS_LEAF_VALIDITY_WINDOW')
            return {'status': 'startup-tls-verified', 'fixture': True}
        h.verify_startup_tls = verify
        return h, events

    def test_invalid_tls_refuses_before_closing_or_backup(self):
        h, events = self.host(1)
        with self.assertRaisesRegex(ValueError, 'TLS_LEAF_VALIDITY_WINDOW'):
            h.apply(lambda _: True)
        self.assertEqual(events, ['tls-1'])

    def test_expiry_or_rotation_during_backup_never_stops_working_service(self):
        h, events = self.host(2)
        result = h.apply(lambda _: True)
        self.assertEqual(result['status'], 'workspace-restored-old')
        self.assertEqual(result['failure']['code'], 'TLS_LEAF_VALIDITY_WINDOW')
        self.assertNotIn('stop', events)
        self.assertNotIn('stop-claim', events)
        self.assertNotIn('start-after', events)
        self.assertEqual(events[-1], 'open-before')

    def test_success_rechecks_after_backup_before_stop_claim(self):
        h, events = self.host()
        self.assertEqual(h.apply(lambda _: True)['status'], 'workspace-live')
        self.assertLess(events.index('tls-1'), events.index('close'))
        self.assertLess(events.index('backup'), events.index('tls-2'))
        self.assertLess(events.index('tls-2'), events.index('stop-claim'))
        self.assertLess(events.index('stop-claim'), events.index('stop'))
        self.assertEqual(events.count('start-after'), 1)

    def test_authorization_refusal_does_not_decrypt(self):
        h, events = self.host()
        with self.assertRaises(ValueError): h.apply(lambda _: False)
        self.assertEqual(events, [])


class ReportTests(unittest.TestCase):
    host = GuardLifecycleTests.host
    # These tests exercise the actual host parser using the same transport fixture.
    def proof_host(self):
        h, events = self.host()
        del h.verify_startup_tls
        h.units.AUTHORITY = 'e' * 64
        h.reader.read = lambda: {'authoritySha256': h.units.AUTHORITY}
        proof = {'status': 'startup-tls-verified', 'cipherSha256': 'a' * 64, 'leafSha256': 'b' * 64,
                 'authoritySha256': h.units.AUTHORITY, 'runtimes': ['/old', '/new'],
                 'minimumRemainingSeconds': 604800, 'operationReserveSeconds': 1800, 'notAfterEpoch': 1900000000}
        h.C.command = lambda *a, **kw: json.dumps(proof).encode()
        return h, events, proof

    def test_success_report_and_material_replacement_rejected(self):
        h, _, proof = self.proof_host()
        self.assertEqual(h.verify_startup_tls(), proof)
        proof['cipherSha256'] = 'c' * 64
        with self.assertRaisesRegex(ValueError, 'TLS_STARTUP_MATERIAL_CHANGED'): h.verify_startup_tls()

    def test_child_validation_failure_preserves_exact_error(self):
        h, _, _ = self.proof_host()
        h.C.command = lambda *a, **kw: b'{"status":"startup-tls-failed","code":"TLS_LEAF_VALIDITY_WINDOW"}'
        with self.assertRaisesRegex(ValueError, '^TLS_LEAF_VALIDITY_WINDOW$'): h.verify_startup_tls()

    def test_malformed_or_private_error_is_never_propagated(self):
        h, _, proof = self.proof_host()
        for value in ({'status': 'startup-tls-failed', 'code': 'PRIVATE KEY secret'},
                      {**proof, 'status': 'success'}, {**proof, 'minimumRemainingSeconds': 0},
                      {**proof, 'operationReserveSeconds': 0}, {**proof, 'authoritySha256': 'f' * 64}):
            with self.subTest(value=value):
                h.C.command = lambda *a, value=value, **kw: json.dumps(value).encode()
                with self.assertRaisesRegex(ValueError, '^TLS_STARTUP_REPORT_INVALID$'): h.verify_startup_tls()

    def test_state_trust_drift_refuses_before_decryption(self):
        h, _, _ = self.proof_host()
        h.reader.read = lambda: {'authoritySha256': 'f' * 64}
        h.C.command = lambda *a, **kw: self.fail('Unexpected command')
        with self.assertRaisesRegex(ValueError, 'TLS_STARTUP_STATE_BINDING'): h.verify_startup_tls()


@unittest.skipUnless(sys.platform == 'linux', 'Real TLS reader requires Linux memfd')
class RealTlsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        stage = load('guard_synthetic_pki', ROOT / 'ops/designer-workspace/tls-renewal-stage.py')
        cls.material, cls.issuer, cls.pin = stage.generate()
        cls.identifier = stage.ID
        cls.test_root = Path('/guard-tests')
        cls.test_root.mkdir(mode=0o700, exist_ok=True)
        mirror = ROOT / '.tmp/workspace-drafts-live-20261001/host-runtime/runtime'
        cls.sources = {name: (mirror / name).read_bytes() for name in ('linux-tls.py', 'linux-credentials.py')}

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=self.test_root)
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.roots = [str(self.folder / name) for name in ('before', 'after')]
        self.program = types.ModuleType('startup_child_fixture')
        exec(compile(W.STARTUP_TLS_PROGRAM, 'startup-child', 'exec'), self.program.__dict__)  # noqa: S102 - exact production child tested in isolation
        for root in self.roots:
            target = Path(root) / 'runtime'
            target.mkdir(mode=0o700, parents=True)
            for name, raw in self.sources.items():
                path = target / name
                path.write_bytes(raw)
                path.chmod(0o444)
        self.program.CIPHER = self.folder / 'tls.cred'
        self.program.CIPHER.write_bytes(b'synthetic encrypted input')
        self.program.CIPHER.chmod(0o600)
        self.calls = []
        self.plain = json.dumps(self.material).encode()
        def decrypt(args, **kwargs):
            self.assertEqual(args, ['/usr/bin/systemd-creds', 'decrypt', '--name=tls', '--newline=no', '-', '-'])
            self.assertEqual(kwargs['input'], b'synthetic encrypted input')
            self.calls.append(args)
            return types.SimpleNamespace(returncode=0, stdout=self.plain, stderr=b'')
        self.decrypt = decrypt

    def inspect(self, pin=None):
        with patch.object(self.program.subprocess, 'run', side_effect=self.decrypt):
            return self.program.inspect(self.roots, self.identifier, pin or self.pin)

    def test_real_key_chain_both_readers_and_only_public_proof(self):
        result = self.inspect()
        self.assertEqual(result['status'], 'startup-tls-verified')
        self.assertEqual(result['runtimes'], self.roots)
        self.assertEqual(result['minimumRemainingSeconds'], 7 * 86400)
        self.assertEqual(result['operationReserveSeconds'], 1800)
        self.assertEqual(len(self.calls), 1)
        self.assertNotIn('PRIVATE', json.dumps(result))
        # The child runs with -B; no bytecode or private material should appear beside release sources.
        self.assertEqual(sorted(p.name for p in (Path(self.roots[0]) / 'runtime').iterdir()), sorted(self.sources))

    def test_original_seven_day_failure_and_operation_reserve(self):
        expiry = self.inspect()['notAfterEpoch']
        for remaining, code in ((6.528 * 86400, 'TLS_LEAF_VALIDITY_WINDOW'),
                                (7 * 86400 + 600, 'TLS_STARTUP_RESERVE_WINDOW')):
            with self.subTest(code=code), patch.object(time, 'time', return_value=expiry - remaining), self.assertRaisesRegex(Exception, '^' + code + '$'):
                self.inspect()

    def test_wrong_pin_and_key_do_not_pass(self):
        with self.assertRaisesRegex(Exception, 'TLS_TRUST_PIN_MISMATCH'): self.inspect('f' * 64)
        self.plain = json.dumps({**self.material, 'keyPem': self.issuer['keyPem']}).encode()
        with self.assertRaisesRegex(Exception, 'TLS_CRYPTOGRAPHIC_VALIDATION_FAILED'): self.inspect()

    def test_either_modified_reader_refuses_before_decryption(self):
        for index in (0, 1):
            path = Path(self.roots[index]) / 'runtime/linux-tls.py'
            path.chmod(0o600)
            path.write_bytes(self.sources[path.name] + b'\n')
            with self.assertRaisesRegex(ValueError, 'TLS_STARTUP_SOURCE_CHANGED'): self.inspect()
            self.assertEqual(self.calls, [])
            path.write_bytes(self.sources[path.name])
            path.chmod(0o444)

    def test_symlink_or_exposed_cipher_refuses_before_decryption(self):
        path = self.program.CIPHER
        for mode in (0o644, 0o666):
            path.chmod(mode)
            with self.assertRaisesRegex(ValueError, 'TLS_STARTUP_(CIPHER_MODE|FILE_UNSAFE)'): self.inspect()
        path.chmod(0o600)
        link = self.folder / 'link'
        link.symlink_to(path)
        self.program.CIPHER = link
        with self.assertRaises(OSError): self.inspect()
        self.assertEqual(self.calls, [])

    def test_credential_change_during_check_refused(self):
        decrypt = self.decrypt
        def changed(*args, **kwargs):
            value = decrypt(*args, **kwargs)
            self.program.CIPHER.write_bytes(b'changed synthetic cipher')
            return value
        self.decrypt = changed
        with self.assertRaisesRegex(ValueError, 'TLS_STARTUP_CIPHER_CHANGED'): self.inspect()

    def test_decrypt_failure_cannot_become_verified_or_leak_stderr(self):
        self.decrypt = lambda *a, **kw: types.SimpleNamespace(returncode=1, stdout=b'', stderr=b'PRIVATE KEY secret')
        with self.assertRaisesRegex(ValueError, '^TLS_DECRYPT_FAILED$'): self.inspect()

    def test_child_timeout_is_redacted(self):
        output = io.StringIO()
        with patch.object(self.program, 'inspect', side_effect=subprocess.TimeoutExpired('private input', 20, output=b'PRIVATE KEY secret')), \
             patch.object(sys, 'argv', ['child', json.dumps(self.roots), self.identifier, self.pin]), contextlib.redirect_stdout(output):
            self.program.main()
        self.assertEqual(json.loads(output.getvalue()), {'status': 'startup-tls-failed', 'code': 'TLS_STARTUP_PREFLIGHT_FAILED'})


if __name__ == '__main__':
    # Keep a precise count of the transport, lifecycle, and real-crypto cases.
    suite = unittest.TestSuite()
    for cls in (GuardLifecycleTests, ReportTests, RealTlsTests):
        suite.addTests(cls(name) for name in cls.__dict__ if name.startswith('test_'))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(not result.wasSuccessful())
