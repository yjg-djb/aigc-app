"""Real file gates/state validator; synthetic Docker, systemd and HTTPS."""
import base64
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest

SRC = Path('/work/src')
assert os.geteuid() == 0 and not Path('/var/run/docker.sock').exists()


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


assert hashlib.sha256((SRC / 'deployment-common.py').read_bytes()).hexdigest() == '4aebcbbdb1115a3f9cce3cc706c9dfe484897dd4ccfb644f833d9a5e9adb64d6'
files = {k: base64.b64decode(v) for k, v in json.loads((SRC / 'public.json').read_bytes()).items()}
assert hashlib.sha256(files['ai-deployment-manifest.json']).hexdigest() == 'd814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150'
manifest = json.loads(files['ai-deployment-manifest.json'])
for name in ('linux-state.py', 'linux-runtime.py', 'linux-admission.py'):
    raw = files['runtime/' + name]
    assert hashlib.sha256(raw).hexdigest() == manifest['files']['runtime/' + name]['sha256']
    (SRC / name).write_bytes(raw)
C = load('common', SRC / 'deployment-common.py')
STATE = load('state', SRC / 'linux-state.py')
GATE = load('gate', SRC / 'linux-admission.py')
A = load('admission', SRC / 'session-review-admission.py')
H = load('health', SRC / 'session-review-health.py')
template = json.loads(files['runtime/linux-runtime-template.json'])


class GateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='gates-')
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        A.DIRECTORIES = {key: root / key / 'admission' for key in ('before', 'after')}
        for folder in A.DIRECTORIES.values():
            folder.mkdir(parents=True)
        self.selected, self.allowed = 'before', True
        self.gate = A.Admission(C, {'before': GATE, 'after': GATE}, lambda: self.selected, lambda opened, which: self.allowed)

    def test_open_close_and_idempotence(self):
        self.assertFalse(self.gate.admission())
        self.gate.set_admission(True)
        path = A.DIRECTORIES['before'] / 'open.json'
        self.assertEqual(path.stat().st_mode & 0o777, 0o444)
        self.assertEqual(path.stat().st_nlink, 1)
        inode = path.stat().st_ino
        self.gate.set_admission(True)
        self.assertEqual(path.stat().st_ino, inode)
        self.gate.set_admission(False)
        self.gate.set_admission(False)
        self.assertFalse(self.gate.admission())

    def test_selected_new_opens_only_new(self):
        self.selected = 'after'
        self.gate.set_admission(True)
        self.assertFalse(GATE.verify(A.DIRECTORIES['before']))
        self.assertTrue(GATE.verify(A.DIRECTORIES['after']))

    def test_old_open_prevents_new_open(self):
        self.gate.set_admission(True)
        self.selected = 'after'
        with self.assertRaises(ValueError):
            self.gate.set_admission(True)
        self.gate.set_admission(False)
        self.assertFalse(any(self.gate.states().values()))

    def test_guard_denies(self):
        self.allowed = False
        with self.assertRaises(ValueError):
            self.gate.set_admission(True)

    def test_foreign_file_not_removed(self):
        path = A.DIRECTORIES['before'] / 'foreign'
        path.write_bytes(b'keep')
        with self.assertRaises(ValueError):
            self.gate.set_admission(False)
        self.assertEqual(path.read_bytes(), b'keep')

    def test_partial_record_refused(self):
        C.write_new(A.DIRECTORIES['before'] / 'open.json', b'{', 0o444)
        with self.assertRaises(ValueError):
            self.gate.admission()

    def test_symlink_refused(self):
        path = A.DIRECTORIES['before'] / 'open.json'
        path.symlink_to('/dev/null')
        with self.assertRaises(OSError):
            self.gate.set_admission(False)

    def test_guard_lost_before_publication(self):
        self.gate.guard = lambda opened, which: not list(A.DIRECTORIES[which].parent.glob('.session-admission-*'))
        with self.assertRaises(ValueError):
            self.gate.set_admission(True)
        self.assertFalse(self.gate.admission())
        self.assertEqual(list(A.DIRECTORIES['before'].parent.glob('.session-admission-*')), [])

    def test_extra_hardlink_refused(self):
        self.gate.set_admission(True)
        path = A.DIRECTORIES['before'] / 'open.json'
        os.link(path, path.parent.parent / 'orphan-link')
        with self.assertRaises(ValueError):
            self.gate.admission()


class HealthTests(unittest.TestCase):
    def setUp(self):
        self.opened, self.active, self.binding_ok = True, b'active', True
        self.orphans = b''
        self.state = {'format': STATE.FORMAT, 'executionId': H.ID, 'authoritySha256': H.AUTHORITY,
                      'runtimeTemplateSha256': manifest['newTemplateSha256'], 'revision': 1805,
                      'status': 'ready', 'pending': None, 'resources': {}}
        for kind, roles in STATE.ROLES.items():
            self.state['resources'][kind] = {role: STATE.name(H.ID, role) if kind == 'volume'
                                            else hashlib.sha256((kind + role).encode()).hexdigest() for role in roles}
        self.containers = {identifier: {'Id': identifier, 'Image': template['compose']['services'][role]['image'],
                         'State': {'Running': True, 'OOMKilled': False}, 'Config': {'Labels': {
                             'io.ido.mobile-candidate-deployment': H.ID, 'io.ido.mobile-candidate-role': role}}}
                           for role, identifier in self.state['resources']['container'].items()}
        self.responses = {H.API: (200, json.dumps({'ok': True, 'schemaCompatible': True,
                          'databaseSchemaVersion': manifest['schema'], 'releaseSha': manifest['apiSourceCommit']}).encode()),
                          H.AGENT: (200, b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}'),
                          '/manage/': (200, b'<html>management</html>')}
        for realm in H.REALMS:
            path = '/mobile-candidate/auth/realms/' + realm
            self.responses[path + '/.well-known/openid-configuration'] = (200, json.dumps({'issuer': 'https://' + H.HOST + path}).encode())
        from types import SimpleNamespace
        common = SimpleNamespace(command=lambda *args, **kw: self.active,
                                 inspect=lambda kind, identifier: self.containers[identifier],
                                 docker=lambda args: self.orphans)
        binding = SimpleNamespace(verify_effective_units=lambda which: self.binding_ok)
        self.health = H.RuntimeHealth(common, binding, {'before': {'manifest': manifest, 'template': template, 'state': STATE}},
                                      lambda: copy.deepcopy(self.state), lambda: self.opened, self.request)

    def request(self, path):
        assert path in H.PATHS
        return (401 if self.opened else 503, b'') if path == H.ACCOUNT else self.responses[path]

    def test_ready_open_and_closed(self):
        self.assertTrue(self.health.verify_ready('before', True))
        self.opened = False
        self.assertTrue(self.health.verify_ready('before', False))

    def test_wrong_release(self):
        self.responses[H.API] = (200, b'{"ok":true,"schemaCompatible":true,"releaseSha":"wrong"}')
        with self.assertRaises(ValueError):
            self.health.verify_ready('before', True)

    def test_wrong_container_image(self):
        next(iter(self.containers.values()))['Image'] = 'wrong'
        with self.assertRaises(ValueError):
            self.health.verify_ready('before', True)

    def test_oom_container(self):
        next(iter(self.containers.values()))['State']['OOMKilled'] = True
        with self.assertRaises(ValueError):
            self.health.verify_ready('before', True)

    def test_wrong_realm(self):
        self.responses['/mobile-candidate/auth/realms/ido-store/.well-known/openid-configuration'] = (200, b'{"issuer":"wrong"}')
        with self.assertRaises(ValueError):
            self.health.verify_ready('before', True)

    def test_redirect_not_success(self):
        self.responses[H.API] = (302, b'')
        with self.assertRaises(ValueError):
            self.health.verify_ready('before', True)

    def test_stopped_requires_no_orphans(self):
        self.state.update(status='stopped')
        self.state['resources'].update(container={}, network={})
        self.opened, self.active = False, b'inactive'
        self.assertTrue(self.health.verify_all_stopped())
        self.orphans = b'untracked-container'
        with self.assertRaises(ValueError):
            self.health.verify_all_stopped()

    def test_gate_status_mismatch(self):
        original = self.health.request
        self.health.request = lambda path: (200, b'') if path == H.ACCOUNT else original(path)
        with self.assertRaises(ValueError):
            self.health.verify_ready('before', True)


if __name__ == '__main__':
    suite = unittest.TestSuite(unittest.defaultTestLoader.loadTestsFromTestCase(cls) for cls in (GateTests, HealthTests))
    result = unittest.TextTestRunner().run(suite)
    print(json.dumps({'suite': 'session-health-admission-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realAdmissionFilesAndStateValidator': True, 'dockerSystemctlHTTPSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
