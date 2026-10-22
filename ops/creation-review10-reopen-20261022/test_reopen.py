"""Fixture tests for reopen-review10.py (Linux; no host, systemd or docker: both are simulated)."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('reopen', HERE / 'reopen-review10.py')
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)


class Fake:
    def __init__(self, root, **changes):
        self.root = root; self.calls = []
        self.units = {M.MAIN: 'inactive', M.RECOVERY: 'inactive', M.TIMER: 'inactive'}
        self.enabled = 'disabled'; self.volumes = {v: '' for v in M.VOLUMES}; self.review11 = ''
        self.start_result = 'active'; self.health = {'ok': True, 'schemaCompatible': True, 'databaseSchemaVersion': '0138_designer_order_intents', 'releaseSha': 'x'}
        self.viewing = 401
        self.__dict__.update(changes)
        self.write_state('stopped', {})

    def write_state(self, status, containers):
        M.STATE.write_text(json.dumps(dict(executionId=M.ID, runtimeTemplateSha256=self.__dict__.get('template', M.TEMPLATE_SHA),
                                           status=status, pending=None, resources=dict(container=containers))))

    def run(self, args, timeout=30, check=True):
        self.calls.append(tuple(args))
        if args[:1] == M.SYSTEMCTL:
            verb = args[1]
            if verb == 'show':
                unit, prop = args[2], args[3].split('=')[1]
                if prop == 'ActiveState': return self.units[unit]
                if prop == 'ExecStart': return '{ path=/usr/bin/python3 ; argv[]=/usr/bin/python3 -I -B ' + str(M.R10) + '/runtime/linux-runner.py --run }'
                if prop == 'NeedDaemonReload': return 'no'
                if prop == 'UnitFileState': return self.enabled
            if verb == 'list-units': return self.review11
            if verb == 'reset-failed': self.units[args[2]] = 'inactive'; return ''
            if verb == 'start':
                self.units[M.MAIN] = self.start_result
                if self.start_result == 'active': self.write_state('ready', {'api': 'api-container'})
                return ''
            if verb == 'enable': self.enabled = 'enabled'; self.units[M.TIMER] = 'active'; return ''
        if args[:len(M.DOCKER)] == M.DOCKER:
            rest = args[len(M.DOCKER):]
            if rest[:2] == ['container', 'ls']:
                f = rest[-1]
                if f.startswith('volume='): return self.volumes[f[7:]]
                return ''
            if rest[0] == 'inspect': return json.dumps([{'Image': M.API_IMAGE, 'State': {'Running': True}}])
        raise AssertionError(args)

    def https(self, path):
        if path.endswith('/api/health/ready') and 'agent-runtime' not in path: return 200, json.dumps(self.health).encode()
        if 'agent-runtime' in path: return 200, b'{"status":"ok"}'
        if 'viewing-history' in path: return self.viewing, b'{}'
        raise AssertionError(path)


class ReopenTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(); self.addCleanup(temp.cleanup); root = Path(temp.name)
        r10 = root / 'srv/creation-review10-20261020-v1'; (r10 / 'runtime').mkdir(parents=True); (r10 / 'admission').mkdir()
        (r10 / 'ai-deployment-manifest.json').write_bytes(b'm'); (r10 / 'runtime/linux-runtime-template.json').write_bytes(b't')
        private = root / 'private'; private.mkdir(); (private / 'lock').write_bytes(b'')
        units = root / 'units'; units.mkdir(); (units / M.TIMER).write_bytes(b'[Timer]')
        patches = dict(R10=r10, SRV=root / 'srv', STATE=root / 'state.json', PRIVATE=private,
                       MANIFEST_SHA=M.hashlib.sha256(b'm').hexdigest(), TEMPLATE_SHA=M.hashlib.sha256(b't').hexdigest())
        for k, v in patches.items():
            p = patch.object(M, k, v); p.start(); self.addCleanup(p.stop)
        real_path = M.Path
        def path(value='', *rest):
            value = str(value)
            if value.startswith('/etc/systemd/system/'): return units / value.rsplit('/', 1)[1]
            return real_path(value, *rest)
        for target, name, value in ((M, 'Path', path), (M.os, 'geteuid', lambda: 0), (M.socket, 'gethostname', lambda: 'ido-staging-app-01'), (M.time, 'sleep', lambda s: None)):
            p = patch.object(target, name, value, create=True); p.start(); self.addCleanup(p.stop)
        self.root = root

    def go(self, action='reopen', **changes):
        fake = Fake(self.root, **changes)
        with patch.object(M, 'run', fake.run), patch.object(M, 'https', fake.https), patch('builtins.print'):
            try: return M.main(action), fake
            except ValueError as error: return str(error), fake

    def gate(self): return M.R10 / 'admission' / 'open.json'

    def test_reopens_in_order(self):
        code, fake = self.go()
        self.assertEqual(code, 0)
        self.assertEqual(self.gate().read_bytes(), M.RECORD); self.assertEqual(oct(self.gate().stat().st_mode & 0o777), '0o444')
        verbs = [c[1] for c in fake.calls if c[:1] == tuple(M.SYSTEMCTL) and c[1] in ('start', 'enable')]
        self.assertEqual(verbs, ['start', 'enable'])
        self.assertEqual(sum(1 for c in fake.calls if c[1:2] == ('start',)), 1)

    def test_check_is_read_only(self):
        code, fake = self.go('check')
        self.assertEqual(code, 0); self.assertFalse(self.gate().exists())
        self.assertFalse(any(c[1] in ('start', 'enable', 'reset-failed') for c in fake.calls if c[:1] == tuple(M.SYSTEMCTL)))

    def test_refusals_change_nothing(self):
        cases = [(dict(volumes={M.VOLUMES[0]: 'abc', M.VOLUMES[1]: ''}), 'REOPEN_VOLUME_IN_USE'),
                 (dict(review11='ido-creation-review11-x.service loaded active running X'), 'REOPEN_REVIEW11_UNIT_RUNNING'),
                 (dict(units={M.MAIN: 'active', M.RECOVERY: 'inactive', M.TIMER: 'inactive'}), 'REOPEN_UNIT_ACTIVE'),
                 (dict(template='f' * 64), 'REOPEN_RUNTIME_NOT_SELECTED')]
        for changes, code in cases:
            with self.subTest(code=code):
                result, fake = self.go(**changes)
                self.assertEqual(result, code); self.assertFalse(self.gate().exists())
                self.assertFalse(any(c[1:2] in (('start',), ('enable',)) for c in fake.calls))
        self.gate().write_bytes(M.RECORD)
        result, fake = self.go(); self.assertEqual(result, 'REOPEN_GATE_ALREADY_OPEN')
        self.gate().unlink()

    def test_failed_start_or_health_keeps_the_entry_closed(self):
        for changes, code in ((dict(start_result='failed'), 'REOPEN_START_FAILED'),
                              (dict(viewing=404), 'REOPEN_VIEWING_HISTORY_ROUTE')):
            with self.subTest(code=code):
                result, fake = self.go(**changes)
                self.assertEqual(result, code); self.assertFalse(self.gate().exists())
                self.assertFalse(any(c[1:2] == ('enable',) for c in fake.calls))

    def test_busy_lock_refuses(self):
        import fcntl
        fd = os.open(M.PRIVATE / 'lock', os.O_RDWR); fcntl.flock(fd, fcntl.LOCK_EX)
        try:
            pid = os.fork()
            if pid == 0:
                result, _ = self.go(); os._exit(0 if result == 'REOPEN_MAINTENANCE_BUSY' else 1)
            self.assertEqual(os.waitpid(pid, 0)[1], 0)
        finally: os.close(fd)


if __name__ == '__main__':
    unittest.main(verbosity=2)
