"""Linux filesystem/crypto recovery tests; Docker, nginx and systemd transports are fixtures."""
import contextlib
import copy
import importlib.util
import io
import json
import os
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
MIRROR = ROOT / '.tmp/workspace-drafts-live-20261001/host-runtime'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


R = load('recovery', ROOT / 'ops/designer-workspace/tls-recovery.py')
D = load('diag', ROOT / 'ops/designer-workspace/inspect-startup-tls.py')
S = load('stage', ROOT / 'ops/designer-workspace/tls-renewal-stage.py')
H = load('health', ROOT / 'ops/mobile-candidate/session-review-health.py')
U = load('units', ROOT / 'ops/mobile-candidate/session-review-unit-switch.py')
B = load('binding', ROOT / 'ops/mobile-candidate/session-review-runtime-binding.py')
DB = load('database', ROOT / 'ops/mobile-candidate/session-review-database.py')
W = load('workspace', ROOT / 'ops/designer-workspace/rollout-database.py')
FLOW = load('flow', ROOT / 'ops/designer-workspace/rollout-switch.py')
T = load('tls', MIRROR / 'runtime/linux-tls.py')
STATE = load('state', MIRROR / 'runtime/linux-state.py')
G = load('admission', MIRROR / 'runtime/linux-admission.py')
S.D = D
for name in ('D', 'S', 'H', 'U', 'B', 'DB', 'W', 'FLOW'):
    setattr(R, name, globals()[name])


def write(path, raw, mode=0o400):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    if path.exists():
        path.chmod(0o600)
    path.write_bytes(raw)
    path.chmod(mode)


class Fixture:
    def __init__(self, case, folder):
        self.case, self.folder = case, folder
        self.calls, self.starts, self.stops, self.writes = [], 0, 0, 0
        self.active, self.loaded_pin, self.inject = False, S.OLD_PIN, None
        self.manifest = json.loads((MIRROR / 'ai-deployment-manifest.json').read_bytes())
        self.template = STATE.RUNTIME.render_template(S.ID, R.PIN)
        self.initial = {'format': STATE.FORMAT, 'executionId': S.ID, 'authoritySha256': S.OLD_PIN,
                        'runtimeTemplateSha256': S.TEMPLATE, 'revision': 200, 'status': 'stopped', 'pending': None,
                        'resources': {'container': {}, 'network': {}, 'volume': {k: 'ido-mobile-candidate-v1-' + S.ID + '-' + k
                                                                               for k in ('app-db', 'identity-db')}}}
        self.gate = S.BASE / 'admission'
        self.gate.mkdir(parents=True)
        (S.BASE.parent / 'workspace-confirmed-20261001-v1/admission').mkdir(parents=True)
        S.PRIVATE.mkdir(parents=True)
        write(S.PRIVATE / 'lock', b'', 0o600)
        write(R.STATE_PATH, R.canonical(self.initial), 0o600)
        write(R.STATE_PATH.parent / 'owner.lock', b'', 0o600)
        R.STATE_PATH.parent.chmod(0o700)
        S.STAGE.mkdir()
        self.original = {}
        paths = [R.CONFIG / n for n in ('tls.cred', 'runtime.cred', 'ai.cred', 'receipt.json')] + [R.CA]
        paths += [R.SYSTEMD / name for u in S.UNITS
                  for name in (u, u + '.d/90-ido-ai-experience.conf', u + '.d/80-ido-login-theme.conf')]
        for index, p in enumerate(paths):
            raw = ('original fixture ' + p.name).encode()
            if p.name == '90-ido-ai-experience.conf':
                raw = U.dropins(str(S.BASE))[p.parent.name[:-2]]
            mode = 0o644 if 'systemd' in str(p) else 0o400
            write(p, raw, mode)
            self.original[p] = raw
            write(S.STAGE / 'before' / str(index), raw)
        write(S.STAGE / 'before-state.json', R.canonical(self.initial))
        write(S.STAGE / 'tls.cred', b'encrypted tls fixture')
        write(S.STAGE / 'issuer.cred', b'encrypted issuer fixture')
        write(S.STAGE / 'authority.pem', case.material['authorityPem'].encode())
        receipt = {'executionId': S.ID, 'authorityPin': R.PIN, 'previousAuthority': S.OLD_PIN,
                   'status': 'tls-renewal-staged-not-installed', 'runtimeTemplate': S.TEMPLATE,
                   'runtimeManifest': S.MANIFEST, 'beforeStateSha256': S.sha(R.canonical(self.initial)),
                   'before': {str(p): {'backup': 'before/' + str(i), 'bytes': len(raw), 'sha256': S.sha(raw)}
                              for i, (p, raw) in enumerate(self.original.items())},
                   'files': {n: {'bytes': len((S.STAGE / n).read_bytes()), 'sha256': S.sha((S.STAGE / n).read_bytes())}
                             for n in ('tls.cred', 'issuer.cred')}}
        raw = R.canonical(receipt)
        write(S.STAGE / 'receipt.json', raw)
        self.receipt_hash = S.sha(raw)
        self.baseline = {u: {'unit': S.sha(self.original[R.SYSTEMD / u]),
                            'theme': S.sha(self.original[R.SYSTEMD / (u + '.d/80-ido-login-theme.conf')])} for u in S.UNITS}

    def state(self):
        return json.loads(R.STATE_PATH.read_bytes())

    def transition(self, ready):
        state = self.state()
        state.update(status='ready' if ready else 'stopped', revision=state['revision'] + 1)
        for kind in ('container', 'network'):
            state['resources'][kind] = {r: f'{i + (10 if kind == "network" else 1):064x}' for i, r in enumerate(STATE.ROLES[kind])} if ready else {}
        write(R.STATE_PATH, R.canonical(state), 0o600)
        self.active = ready

    def command(self, args, data=b'', timeout=30, limit=65536):
        self.calls.append(args)
        if args[0].endswith('systemd-creds'):
            self.case.assertEqual(args, ['/usr/bin/systemd-creds', 'decrypt', '--name=tls', '--newline=no', '-', '-'])
            self.case.assertEqual(data, b'encrypted tls fixture')
            return json.dumps(self.case.material).encode()
        if args[0].endswith('nginx'):
            self.case.assertEqual(args[1:], ['-t'])
            return b''
        if args[0].endswith('systemctl'):
            action = args[1]
            if action == 'is-active':
                return b'' if '--quiet' in args else b'active'
            if action == 'show':
                if '--property=ActiveState' in args:
                    return b'active' if self.active and args[2] == S.UNITS[0] else b'inactive'
                unit = args[2]
                runner = '/usr/bin/python3 -I -B ' + str(S.BASE) + '/runtime/linux-runner.py'
                suffix = ' ' + S.ID + ' ' + self.loaded_pin
                def command(mode):
                    return '{ path=/usr/bin/python3 ; argv[]=' + runner + ' --' + mode + suffix + ' ; ignore_errors=no ; }'
                props = {'FragmentPath': str(R.SYSTEMD / unit), 'DropInPaths': ' '.join(str(R.SYSTEMD / (unit + '.d') / n) for n in ('80-ido-login-theme.conf', '90-ido-ai-experience.conf')),
                         'NeedDaemonReload': 'no', 'ExecStart': command('run' if unit == S.UNITS[0] else 'recover'),
                         'ExecStopPost': command('recover') if unit == S.UNITS[0] else ''}
                return ''.join(k + '=' + v + '\n' for k, v in props.items()).encode()
            if action == 'daemon-reload':
                raw = (R.SYSTEMD / (S.UNITS[0] + '.d/90-ido-ai-experience.conf')).read_text()
                self.loaded_pin = R.PIN if R.PIN in raw else S.OLD_PIN
                return b''
            if action == 'reload':
                if self.inject == 'reload-once':
                    self.inject = None
                    raise ValueError('TLS_RECOVERY_COMMAND_FAILED')
                return b''
            if action == 'reset-failed':
                return b''
            if action == 'start':
                self.starts += 1
                # The supervisor must be able to take its owner lock before starting.
                with R.lock(R.STATE_PATH.parent / 'owner.lock', 0):
                    pass
                self.transition(True)
                if self.inject == 'start':
                    raise ValueError('TLS_RECOVERY_COMMAND_FAILED')
                return b''
            if action == 'stop':
                self.stops += 1
                if self.inject == 'stop':
                    raise ValueError('TLS_RECOVERY_COMMAND_FAILED')
                self.transition(False)
                return b''
        if args[0].endswith('docker'):
            args = args[3:]
            if args[0] == 'inspect':
                kind, name = args[args.index('--type') + 1], args[-1]
                if kind == 'volume':
                    role = 'app-db' if name.endswith('app-db') else 'identity-db'
                    value = {'Name': name, 'Driver': 'local', 'Scope': 'local', 'Options': None,
                             'Labels': self.template['volumes'][role]['labels']}
                else:
                    role = next(k for k, v in self.state()['resources']['container'].items() if v == name)
                    value = {'Id': name, 'Image': self.template['compose']['services'][role]['image'],
                             'State': {'Running': True, 'OOMKilled': False, 'StartedAt': 'fixture-start'},
                             'RestartCount': 0, 'Mounts': [], 'Config': {'Labels': {'io.ido.mobile-candidate-deployment': S.ID,
                                                                                 'io.ido.mobile-candidate-role': role}}}
                return json.dumps(value).encode()
            if args[1] == 'ls':
                return b''
            if args[0] == 'exec':
                if 'psql' in args:
                    self.case.assertIn(b'READ ONLY;', data)
                    self.case.assertTrue(data.endswith(b'ROLLBACK;\n'))
                    responses = {W.IDENTITY: {'database': W.DATABASE, 'systemIdentifier': W.SYSTEM, 'databaseOid': W.OID,
                                              'schemaHead': '0138_designer_order_intents', 'generationSchema': [{'version': 1, 'checksum': W.GENERATION}]},
                                 W.PRESENT: {'present': True}, W.VERSION: {'versions': [{'version': 1, 'checksum': W.CHECKSUM}]},
                                 W.STRUCTURE: {'drafts': True, 'rls': True, 'ownerPolicy': True, 'ownerIndex': True},
                                 W.PENDING: {'pendingIntents': 0}, DB.IDLE_SQL: dict.fromkeys(DB.IDLE_KEYS, 0)}
                    sql = next(q for q in responses if data == (DB.PREFIX + q + '\nROLLBACK;\n').encode())
                    if self.inject == 'database':
                        raise ValueError('TLS_RECOVERY_COMMAND_FAILED')
                    return json.dumps(responses[sql]).encode()
                self.case.assertEqual(args[-1], FLOW.PROBE)
                if self.inject == 'templates':
                    return b'{"status":"bad"}'
                return b'{"status":"workspace-templates-read-verified","items":20,"paidCalls":0}'
        raise AssertionError('Unallowed fixture command: ' + str(args))

    def request(self, path):
        if self.inject in ('health', 'stop') or (self.inject == 'after-open' and (self.gate / 'open.json').exists()):
            return 503, b'{}'
        if path == H.API:
            value = {'ok': True, 'schemaCompatible': True, 'databaseSchemaVersion': self.manifest['schema'], 'releaseSha': self.manifest['apiSourceCommit']}
        elif path == H.AGENT:
            value = {'status': 'ok', 'dependencies': [{'name': 'postgres', 'status': 'ok', 'detail': None}]}
        elif path == H.ACCOUNT:
            return (401 if (self.gate / 'open.json').exists() else 503), b'{}'
        elif path == '/manage/':
            return 200, b'<html>fixture</html>'
        else:
            self.case.assertTrue(path.endswith('/.well-known/openid-configuration'))
            value = {'issuer': 'https://' + H.HOST + path.removesuffix('/.well-known/openid-configuration')}
        return 200, json.dumps(value).encode()

    def host(self):
        fixture = self
        class Host(R.Recovery):
            def load_runtime(self):
                self.state_module, self.gate_module, self.tls = STATE, G, T
                self.runtime = {'manifest': fixture.manifest, 'template': fixture.template, 'state': STATE}
                self.volumes = fixture.initial['resources']['volume']
                self.binding = B.RuntimeBinding(self, None, U)
                self.health = H.RuntimeHealth(self, self.binding, {'before': self.runtime}, self.state, self.admission, fixture.request)
                self.bind_pin(S.OLD_PIN)
            def command(self, *args, **kwargs):
                return fixture.command(*args, **kwargs)
        return Host()


class RecoveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.material, cls.issuer, cls.newpin = S.generate()
        material = T.validate_tls(json.dumps(cls.material).encode(), S.ID, cls.newpin)
        cls.expiry = material.report['notAfterEpoch']
        material.close()

    def setUp(self):
        self.context = contextlib.ExitStack()
        self.addCleanup(self.context.close)
        folder = Path(self.context.enter_context(tempfile.TemporaryDirectory(dir='/sandbox')))
        self.context.enter_context(patch.multiple(R, PIN=self.newpin, EXPIRES=self.expiry, STATE_PATH=folder / 'state/state.json',
                                                 CONFIG=folder / 'config', CA=folder / 'nginx/authority.pem', SYSTEMD=folder / 'systemd'))
        base = folder / 'srv/workspace-drafts-20261001-v1'
        private = folder / 'private'
        self.context.enter_context(patch.multiple(S, BASE=base, PRIVATE=private, STAGE=private / 'stage', OP=private / 'original-op'))
        self.context.enter_context(patch.multiple(U, BEFORE=str(base), AFTER=str(base), AUTHORITY=S.OLD_PIN))
        self.context.enter_context(patch.object(B, 'ROOT', R.SYSTEMD))
        self.context.enter_context(patch.object(R.pwd, 'getpwnam', return_value=types.SimpleNamespace(pw_uid=0)))
        self.fixture = Fixture(self, folder)
        self.context.enter_context(patch.object(R, 'RECEIPT', self.fixture.receipt_hash))
        self.context.enter_context(patch.object(B, 'BASELINE', self.fixture.baseline))
        self.context.enter_context(patch.object(G, 'DIRECTORY', self.fixture.gate))
        # verify()'s default directory binds at import time; pass fixture directory explicitly.
        original_verify = G.verify
        self.context.enter_context(patch.object(G, 'verify', side_effect=lambda directory=None: original_verify(directory or self.fixture.gate)))
        self.context.enter_context(patch.object(S, 'preflight', return_value={'status': 'tls-invalid'}))
        self.host = self.fixture.host()
        self.output = io.StringIO()
        self.context.enter_context(contextlib.redirect_stdout(self.output))

    def assert_stopped(self):
        self.assertFalse(self.fixture.active)
        self.assertEqual(self.fixture.state()['status'], 'stopped')
        self.assertEqual(self.fixture.state()['authoritySha256'], S.OLD_PIN)
        self.assertEqual(self.fixture.state()['resources']['volume'], self.fixture.initial['resources']['volume'])
        self.assertFalse((self.fixture.gate / 'open.json').exists())
        for path, raw in self.fixture.original.items():
            self.assertEqual(path.read_bytes(), raw)

    def test_full_success_keeps_old_images_and_requires_all_checks_before_open(self):
        mask = os.umask(0o077)
        try:
            result = self.host.run()
        finally:
            os.umask(mask)
        self.assertEqual(result['status'], 'tls-renewal-old-runtime-live')
        self.assertEqual(result['images'], self.fixture.manifest['workspaceDelivery']['images'])
        self.assertEqual(self.fixture.starts, 1)
        self.assertEqual(self.fixture.stops, 0)
        self.assertEqual((self.fixture.gate / 'open.json').stat().st_mode & 0o777, 0o444)
        self.assertEqual(self.fixture.state()['authoritySha256'], R.PIN)
        self.assertTrue((self.host.folder / 'business-readonly-verified.json').is_file())
        self.assertTrue((self.host.folder / 'complete.json').is_file())
        self.assertEqual((R.CONFIG / 'runtime.cred').read_bytes(), self.fixture.original[R.CONFIG / 'runtime.cred'])

    def test_consumed_operation_cannot_start_twice(self):
        self.host.run()
        with self.assertRaisesRegex(ValueError, 'ALREADY_ATTEMPTED'):
            self.fixture.host().run()
        self.assertEqual(self.fixture.starts, 1)

    def test_receipt_digest_change_is_refused_without_install(self):
        write(S.STAGE / 'receipt.json', b'{}')
        with self.assertRaisesRegex(ValueError, 'RECEIPT_MISMATCH'):
            self.host.run()
        self.assert_stopped()
        self.assertEqual(self.fixture.starts, 0)

    def test_staged_cipher_change_is_refused_without_install(self):
        write(S.STAGE / 'tls.cred', b'bad')
        with self.assertRaisesRegex(ValueError, 'CIPHER_CHANGED'):
            self.host.run()
        self.assert_stopped()

    def test_fresh_state_drift_is_refused(self):
        state = self.fixture.state()
        state['revision'] += 1
        write(R.STATE_PATH, R.canonical(state), 0o600)
        with self.assertRaisesRegex(ValueError, 'STATE_DRIFT'):
            self.host.run()
        self.assertEqual(self.fixture.starts, 0)

    def test_reload_failure_restores_before_any_service_start(self):
        self.fixture.inject = 'reload-once'
        with self.assertRaisesRegex(ValueError, 'STOPPED_AT_INSTALL_TRUST'):
            self.host.run()
        self.assert_stopped()
        self.assertEqual(self.fixture.starts, 0)
        self.assertGreater(self.fixture.state()['revision'], self.fixture.initial['revision'])

    def test_start_failure_stops_once_and_restores_config_without_db_restore(self):
        self.fixture.inject = 'start'
        with self.assertRaisesRegex(ValueError, 'STOPPED_AT_START_OLD_RUNTIME'):
            self.host.run()
        self.assert_stopped()
        self.assertEqual((self.fixture.starts, self.fixture.stops), (1, 1))

    def test_health_failure_never_opens_gate(self):
        self.fixture.inject = 'health'
        with self.assertRaisesRegex(ValueError, 'STOPPED_AT_VERIFY_READY'):
            self.host.run()
        self.assert_stopped()
        self.assertFalse((self.host.folder / 'open-intent.json').exists())

    def test_database_failure_never_opens_gate(self):
        self.fixture.inject = 'database'
        with self.assertRaisesRegex(ValueError, 'STOPPED_AT_VERIFY_DATABASE_AND_TEMPLATES'):
            self.host.run()
        self.assert_stopped()

    def test_template_failure_never_opens_gate(self):
        self.fixture.inject = 'templates'
        with self.assertRaisesRegex(ValueError, 'STOPPED_AT_VERIFY_DATABASE_AND_TEMPLATES'):
            self.host.run()
        self.assert_stopped()

    def test_failed_cleanup_does_not_claim_recovery_or_restore_trust_while_running(self):
        self.fixture.inject = 'stop'
        with self.assertRaisesRegex(ValueError, 'CLEANUP_NEEDS_OPERATOR'):
            self.host.run()
        self.assertEqual(self.fixture.state()['authoritySha256'], R.PIN)
        self.assertFalse((self.fixture.gate / 'open.json').exists())
        self.assertFalse((self.host.folder / 'failure-stopped.json').exists())
        self.assertFalse((self.host.folder / 'complete.json').exists())

    def test_post_open_health_failure_closes_gate_and_restores(self):
        self.fixture.inject = 'after-open'
        with self.assertRaisesRegex(ValueError, 'STOPPED_AT_REOPEN_ADMISSION'):
            self.host.run()
        self.assert_stopped()
        self.assertTrue((self.host.folder / 'open-intent.json').exists())
        self.assertFalse((self.host.folder / 'complete.json').exists())

    def test_every_partial_install_boundary_rolls_back_without_start(self):
        real = R.replace
        for stop_at in range(1, 6):
            with self.subTest(stop_at=stop_at):
                # Each boundary is checked with a fresh fixed-operation journal name.
                host = self.fixture.host()
                host.folder = S.PRIVATE / ('partial-' + str(stop_at))
                # Previous rollback can increment revision; repin this fixture's before-state receipt.
                write(R.STATE_PATH, R.canonical(self.fixture.initial), 0o600)
                calls = [0]
                def fail_once(*args, calls=calls, stop_at=stop_at, **kwargs):
                    calls[0] += 1
                    if calls[0] == stop_at:
                        raise OSError('fixture disk interruption')
                    return real(*args, **kwargs)
                with patch.object(R, 'replace', side_effect=fail_once), self.assertRaisesRegex(ValueError, 'STOPPED_AT_INSTALL_TRUST'):
                    host.run()
                self.assert_stopped()
                self.assertEqual(self.fixture.starts, 0)

    def test_atomic_replacement_preserves_mode_and_refuses_symlink_or_stale_bytes(self):
        path = self.fixture.folder / 'atomic'
        write(path, b'old', 0o600)
        R.replace(path, b'old', b'new')
        self.assertEqual((path.read_bytes(), path.stat().st_mode & 0o777), (b'new', 0o600))
        with self.assertRaisesRegex(ValueError, 'FILE_DRIFT'):
            R.replace(path, b'old', b'bad')
        link = self.fixture.folder / 'link'
        link.symlink_to(path)
        with self.assertRaisesRegex(ValueError, 'LINK_REFUSED'):
            R.replace(link, b'new', b'bad')
        self.assertEqual(path.read_bytes(), b'new')

    def test_running_or_pending_state_cannot_rotate(self):
        state = copy.deepcopy(self.fixture.initial)
        state['status'] = 'starting'
        with self.assertRaisesRegex(ValueError, 'STATE_NOT_STOPPED'):
            R.rotate_state(STATE, state, S.OLD_PIN, R.PIN)

    def test_expired_window_refuses_start(self):
        self.host.started = time.monotonic() - 1801
        with self.assertRaisesRegex(ValueError, 'WINDOW_EXPIRED'):
            self.host.run()
        self.assert_stopped()


if __name__ == '__main__':
    unittest.main()
