import copy
import importlib.util
import json
import os
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('lifecycle', Path(__file__).with_name('host-lifecycle-observation.py'))
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


def state():
    return dict(format='ido-linux-supervisor-state-v1', executionId=M.ID,
                authoritySha256='a' * 64, runtimeTemplateSha256='b' * 64,
                revision=5, status='ready', pending=None,
                resources={kind: {role: ('ido-mobile-candidate-v1-' + M.ID + '-' + role if kind == 'volume'
                           else M.sha(role.encode())) for role in roles} for kind, roles in M.ROLES.items()})


def unit(unit_name):
    values = {key: '' for key in M.fields(unit_name)}
    values.update(Id=unit_name, LoadState='loaded', ActiveState='active', SubState='running',
                  UnitFileState='enabled', NeedDaemonReload='no', FragmentPath='/etc/systemd/system/' + unit_name)
    if unit_name.endswith('.service'):
        values.update(Type='notify', Restart='no', MainPID='1234', ControlPID='0', WatchdogUSec='5min', NRestarts='0')
    return ('\n'.join(key + '=' + value for key, value in values.items()) + '\n').encode()


class Fixture:
    def __init__(self):
        self.calls = []
        self.reads = []
        self.documents = {M.STATE: json.dumps(state()).encode(),
                          M.PROGRESS: json.dumps(dict(revision=5, phase='admission-open', manifestSha256='c' * 64,
                                                       ignoredPrivateExample='do-not-output')).encode()}

    def command(self, args):
        self.calls.append(args)
        return unit(args[3])

    def read(self, path, uid, limit):
        self.reads.append((path, uid, limit))
        return self.documents[path]


class ObservationTests(unittest.TestCase):
    def test_bounded_projection_and_false_release_claims(self):
        f = Fixture()
        result = M.collect(f.command, f.read, owner_uid=1000)
        self.assertEqual(len(result['units']), len(M.UNITS))
        for key in ('unitFilesAuthenticated', 'credentialsRead', 'environmentRead', 'allTriggersEnumerated',
                    'writerQuiescenceVerified', 'lockAcquired', 'servicesChanged', 'deploymentReady'):
            self.assertFalse(result[key])
        self.assertEqual(result['databaseWrites'], 0)
        self.assertNotIn('do-not-output', json.dumps(result))
        self.assertEqual([x[0] for x in f.reads], [M.STATE, M.PROGRESS, M.STATE, M.PROGRESS])
        for args in f.calls:
            self.assertEqual(args[:3], ['/usr/bin/systemctl', '--system', 'show'])
            self.assertNotIn('Environment', args[-1])
            self.assertNotIn('ExecStart', args[-1])
            self.assertNotIn('LoadCredential', args[-1])
            if args[3].endswith('.timer'):
                self.assertNotIn('MainPID', args[-1])

    def test_unknown_unit_cannot_be_requested(self):
        with self.assertRaisesRegex(M.Refusal, 'UNIT_SCOPE'):
            M.unit_snapshot('unrelated-user.service', lambda _: self.fail('must not execute'))

    def test_missing_legacy_unit_is_an_observation(self):
        result = M.unit_snapshot(M.UNITS[5], lambda _: ('Id=' + M.UNITS[5] + '\nLoadState=not-found\nActiveState=inactive\nSubState=dead\n').encode())
        self.assertEqual(result['LoadState'], 'not-found')

    def test_field_confusion_and_secret_injection_refused(self):
        raw = unit(M.MAIN)
        for changed in (raw + b'Environment=secret\n', raw + b'Id=duplicate\n', raw.replace(b'Id=' + M.MAIN.encode(), b'Id=wrong.service'),
                        raw.replace(b'MainPID=1234\n', b''), raw + b'badline\n'):
            with self.subTest(changed=changed[-20:]), self.assertRaises(M.Refusal):
                M.unit_snapshot(M.MAIN, lambda _: changed)

    def test_unit_output_bound(self):
        with self.assertRaisesRegex(M.Refusal, 'LIMIT'):
            M.unit_snapshot(M.MAIN, lambda _: b'x' * 65537)

    def test_json_and_state_identity_rejections(self):
        for raw in (b'{"x":1,"x":2}', b'{"x":NaN}'):
            with self.assertRaises(M.Refusal):
                M.decode(raw)
        for key, value in (('executionId', 'wrong'), ('revision', True), ('status', 'fake-ready'), ('authoritySha256', 'bad')):
            candidate = state()
            candidate[key] = value
            with self.subTest(key=key), self.assertRaises(M.Refusal):
                M.state_snapshot(json.dumps(candidate).encode())

    def test_invalid_resource_and_pending_states_refused(self):
        cases = []
        value = state(); value['resources']['container'].pop('api'); cases.append(value)
        value = state(); value['resources']['container']['api'] = {'secret': 'no'}; cases.append(value)
        value = state(); value['resources']['volume']['app-db'] = 'other-volume'; cases.append(value)
        value = state(); value['pending'] = {'kind': 'container', 'role': 'api'}; cases.append(value)
        value = state(); value['status'] = 'stopped'; cases.append(value)
        value = state(); value['unexpected'] = 'secret'; cases.append(value)
        for value in cases:
            with self.subTest(value=value['status']), self.assertRaises(M.Refusal):
                M.state_snapshot(json.dumps(value).encode())

    def test_live_unit_change_refuses(self):
        f = Fixture()
        def run(args):
            raw = f.command(args)
            return raw.replace(b'MainPID=1234', b'MainPID=9999') if len(f.calls) > len(M.UNITS) else raw
        with self.assertRaisesRegex(M.Refusal, 'MAIN_CHANGED'):
            M.collect(run, f.read, 1000)

    def test_loader_and_restart_policy_change_refuses(self):
        for before, after in ((b'Restart=no', b'Restart=always'),
                              (b'NeedDaemonReload=no', b'NeedDaemonReload=yes'),
                              (b'KillMode=', b'KillMode=process')):
            f = Fixture()
            def run(args):
                raw = f.command(args)
                return raw.replace(before, after) if len(f.calls) > len(M.UNITS) else raw
            with self.subTest(field=before), self.assertRaisesRegex(M.Refusal, 'MAIN_CHANGED'):
                M.collect(run, f.read, 1000)

    def test_state_or_progress_change_refuses(self):
        for target in (M.STATE, M.PROGRESS):
            f = Fixture()
            def read(path, uid, limit):
                raw = f.read(path, uid, limit)
                return raw + b' ' if path == target and len(f.reads) > 2 else raw
            with self.subTest(target=target), self.assertRaisesRegex(M.Refusal, 'CHANGED'):
                M.collect(f.command, read, 1000)


if __name__ == '__main__':
    unittest.main()
