"""Composed Host: real files/locks/worker; synthetic Docker/systemd/HTTPS/SQL."""
import copy
import hashlib
import json
import os
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SRC = Path('/work/src')
import importlib.util


def load(name):
    spec = importlib.util.spec_from_file_location(name, SRC / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


E = load('rehearse-session-review-evidence')
I, C = E.I, E.I.H.C
H = load('session-review-host')
D = load('session-review-database')
A = load('session-review-admission')
HEALTH = load('session-review-health')
WORKER = load('session-review-transition-worker')
STATE = Path('/var/lib/ido-mobile-candidate-v1')
SOURCES = {name: (SRC / ('old/' if name.startswith('old-') else 'new/') /
                        ('linux-runtime.py' if name.endswith('-runtime') else 'linux-state.py')).read_bytes()
           for name in ('old-runtime', 'new-runtime', 'old-state', 'new-state')}
SOURCES.update({key: (SRC / ('session-review-' + suffix + '.py')).read_bytes()
                for key, suffix in [('channel', 'transition-channel'), ('transition', 'state-transition')]})
M = WORKER.load_sources(SOURCES)
GATE = load('linux-admission')
TEMPLATE = json.loads((SRC / 'runtime-template.json').read_bytes())


class CombinedTests(E.EvidenceTests):
    def setUp(self):
        super().setUp()
        self.sim = self.host
        self.busy = False
        self.bad_health = False
        self.fail_after_start = False
        self.sql_calls = 0
        self.lose_start_ack = False
        self.denied = False
        for path in STATE.iterdir():
            path.unlink()
        self.state = {'format': M['old-state'].FORMAT, 'executionId': H.ID, 'authoritySha256': H.AUTHORITY,
                      'runtimeTemplateSha256': H.TEMPLATES['before'], 'revision': 1806,
                      'status': 'ready', 'pending': None, 'resources': {'container': {}, 'network': {}, 'volume': {
                          role: 'ido-mobile-candidate-v1-' + H.ID + '-' + role for role in ('app-db', 'identity-db')}}}
        self.ready_resources()
        self.write_state()
        A.DIRECTORIES = {key: C.PRIVATE / key / 'admission' for key in ('before', 'after')}
        for folder in A.DIRECTORIES.values():
            folder.mkdir(parents=True)
        C.write_new(A.DIRECTORIES['before'] / 'open.json', GATE.RECORD, 0o444)
        account = SimpleNamespace(pw_name='ecs-user', pw_uid=1000, pw_gid=1000, pw_dir='/home/ecs-user')
        for module, name, value in [(H.pwd, 'getpwnam', lambda name: account),
                                    (C, 'command', self.command), (C, 'inspect', self.inspect), (C, 'docker', self.docker)]:
            p = patch.object(module, name, value)
            p.start(); self.addCleanup(p.stop)
        original_read = C.read
        def read(path, **kwargs):
            for name, (source_path, _) in WORKER.PINS.items():
                if path == source_path:
                    return SOURCES[name]
            return original_read(path, **kwargs)
        p = patch.object(C, 'read', read)
        p.start(); self.addCleanup(p.stop)
        original_command = WORKER.worker_command
        def command(sources):
            result = original_command(sources)
            result[0] = sys.executable  # Container interpreter path only.
            return result
        p = patch.object(WORKER, 'worker_command', command)
        p.start(); self.addCleanup(p.stop)
        self.binding = SimpleNamespace(baseline_units=lambda: I.BASELINE,
            verify_public_files=lambda plan: not self.denied,
            verify_effective_units=self.sim.verify_effective_units)
        self.modules = {**I.MODULES, 'operator': I.O, 'admission': A, 'health': HEALTH, 'worker': WORKER,
                        'evidence': E.E, 'renewal': E.R, 'database': D}
        self.runtimes = {key: {'state': M[prefix + '-state'], 'template': TEMPLATE,
                              'manifest': {'newTemplateSha256': H.TEMPLATES[key], 'schema': I.H.F.PLAN['schema'],
                                           'apiSourceCommit': 'fixture-release'}}
                         for key, prefix in [('before', 'old'), ('after', 'new')]}
        self.operator = self.make_combined()
        self.host = self.operator.host

    def make_combined(self):
        op = H.build_with_database(C, self.progress, self.modules, self.runtimes,
                                  {'before': GATE, 'after': GATE}, self.binding,
                                  lambda plan, mode: True, lambda: dict(self.sim.now))
        op.host.health.request = self.request
        return op

    def ready_resources(self):
        self.state['status'] = 'ready'
        for kind in ('container', 'network'):
            self.state['resources'][kind] = {role: hashlib.sha256((kind + role).encode()).hexdigest()
                                            for role in M['old-state'].ROLES[kind]}

    def write_state(self):
        path = STATE / 'state.json'
        path.write_text(json.dumps(self.state))
        if path.stat().st_uid == 0:
            path.chmod(0o600)
            os.chown(path, 1000, 1000)

    def command(self, args, **kwargs):
        if args[1] == 'is-active':
            return b'active' if self.sim.running else b'inactive'
        result = self.sim.command(args, **kwargs)
        if args[1] == 'stop':
            self.state['status'] = 'stopped'
            self.state['resources']['container'] = {}
            self.state['resources']['network'] = {}
            self.write_state()
        if args[1] == 'start':
            self.state = json.loads((STATE / 'state.json').read_bytes())
            self.assertEqual(self.state['runtimeTemplateSha256'], H.TEMPLATES['after'])
            self.ready_resources()
            self.write_state()
            self.bad_health = self.fail_after_start
            if self.lose_start_ack:
                raise TimeoutError('synthetic start acknowledgement lost')
        return result

    def inspect(self, kind, identifier):
        state = json.loads((STATE / 'state.json').read_bytes())
        role = next(role for role, cid in state['resources']['container'].items() if cid == identifier)
        return {'Id': identifier, 'Image': TEMPLATE['compose']['services'][role]['image'], 'RestartCount': 0,
                'State': {'Running': self.sim.running, 'OOMKilled': False, 'StartedAt': 'fixture-start'},
                'Config': {'Labels': {'io.ido.mobile-candidate-deployment': H.ID, 'io.ido.mobile-candidate-role': role}}}

    def docker(self, args, raw=None, **kwargs):
        if args[0] in ('container', 'network'):
            self.assertFalse(self.sim.running)
            return b''
        self.assertEqual(args[:4], ['exec', '-i', '--user', 'postgres'])
        self.assertTrue(self.sim.running, 'SQL while stopped')
        self.assertTrue(raw.startswith(D.PREFIX.encode()) and raw.endswith(b'\nROLLBACK;\n'))
        self.sql_calls += 1
        sql = raw.decode()[len(D.PREFIX):-len('\nROLLBACK;\n')]
        if sql == D.IDLE_SQL:
            return json.dumps({**dict.fromkeys(D.IDLE_KEYS, 0), 'jobs': int(self.busy)}).encode()
        if sql == I.W.SQL:
            return json.dumps(self.sim.database(sql)).encode()
        return_value = None
        if "json_build_object('scope',scope_hash)" in sql:
            return_value = {'scope': E.R.SCOPE}
        elif sql == D.ROW_SQL:
            return (self.row_sha + '\n').encode()
        elif "'maxCalls'" in sql:
            return_value = self.current
        else:
            raise AssertionError('unexpected SQL')
        return json.dumps(return_value).encode()

    def request(self, path):
        if path == HEALTH.API:
            return 200, json.dumps({'ok': not self.bad_health, 'schemaCompatible': True,
                                   'databaseSchemaVersion': I.H.F.PLAN['schema'], 'releaseSha': 'fixture-release'}).encode()
        if path == HEALTH.AGENT:
            return 200, b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}'
        if path == HEALTH.ACCOUNT:
            return (401 if self.host.admission() else 503), b''
        if path == '/manage/':
            return 200, b'<html>fixture</html>'
        self.assertIn(path, HEALTH.PATHS)
        return 200, json.dumps({'issuer': 'https://' + HEALTH.HOST + path.removesuffix('/.well-known/openid-configuration')}).encode()

    def test_combined_success_and_completed_recheck(self):
        self.assertEqual(self.operator.execute('apply')['status'], 'candidate-ready')
        self.assertTrue(self.host.admission())
        self.assertFalse(GATE.verify(A.DIRECTORIES['before']))
        self.assertEqual(self.host.reader.read()['revision'], 1807)
        self.operator.execute('recover')
        self.assertEqual([a for a, _, _ in self.sim.fake.calls if a in ('stop', 'start')], ['stop', 'start'])

    def test_combined_busy_prevents_closing(self):
        self.busy = True
        with self.assertRaises(I.H.F.SwitchFailed):
            self.operator.execute('apply')
        self.assertTrue(self.host.admission())
        self.assertEqual(self.sim.fake.calls, [])

    def test_combined_bad_receipt_prevents_closing(self):
        (E.R.DIRECTORY / 'receipt.json').unlink()
        with self.assertRaises(I.H.F.SwitchFailed):
            self.operator.execute('apply')
        self.assertTrue(self.host.admission())

    def test_combined_lost_start_ack_finishes_without_restart(self):
        self.lose_start_ack = True
        with self.assertRaises(I.H.F.SwitchFailed):
            self.operator.execute('apply')
        self.assertFalse(self.host.admission())
        self.reopen()
        self.operator = self.make_combined()
        self.host = self.operator.host
        self.assertEqual(self.operator.execute('finish')['status'], 'candidate-ready')
        self.assertEqual([a for a, _, _ in self.sim.fake.calls if a == 'start'], ['start'])

    def test_combined_failed_new_health_keeps_gate_closed(self):
        self.fail_after_start = True
        with self.assertRaises(I.H.F.SwitchFailed):
            self.operator.execute('apply')
        self.assertFalse(self.host.admission())
        self.assertEqual([a for a, _, _ in self.sim.fake.calls if a == 'start'], ['start'])


if __name__ == '__main__':
    suite = unittest.TestSuite(CombinedTests(name) for name in unittest.defaultTestLoader.getTestCaseNames(CombinedTests)
                               if name.startswith('test_combined_'))
    result = unittest.TextTestRunner().run(suite)
    print(json.dumps({'suite': 'session-combined-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realHostFilesJournalWorker': True, 'dockerSystemdHTTPSandSQLSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
