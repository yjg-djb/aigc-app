import importlib.util
import json
from pathlib import Path, PurePosixPath
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock

ROOT = Path(__file__).resolve().parents[2]


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/management' / (name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


class CutoverTests(unittest.TestCase):
    def setUp(self):
        self.db = module('cutover-databases')
        self.switch = module('switch-management-runtime')

    def test_committed_or_unknown_schema_cannot_restart_old_api(self):
        self.switch.assert_backward_recovery('pending')
        for state in ['current', 'applied', 'unknown', None]:
            with self.assertRaisesRegex(ValueError, 'FORWARD_RECOVERY_ONLY'):
                self.switch.assert_backward_recovery(state)

    def test_uncertain_start_and_restored_baseline_cannot_repeat_apply(self):
        for entry in [{'stage': 'repair-required', 'events': [{'stage': 'start-intent'}]},
                      {'stage': 'prior-restored'}]:
            with self.assertRaises(ValueError):
                self.switch.assert_start_not_attempted(entry)

    def test_resume_rejects_changed_history_and_delivery(self):
        data = {'revision': 208, 'phase': 'runtime-installed', 'previousWork': {'preserved': True}}
        data[self.switch.FIELD] = {'deliverySha256': 'pin', 'sourceProgressSha256': self.switch.SOURCE_PROGRESS,
            'parentSha256': self.switch.sha(self.switch.canonical(self.switch.history(data)))}
        self.switch.validate_progress(data, 'pin')
        with self.assertRaises(ValueError):
            self.switch.validate_progress(data, 'other')
        data['previousWork']['preserved'] = False
        with self.assertRaises(ValueError):
            self.switch.validate_progress(data, 'pin')

    def maintenance(self):
        m = object.__new__(self.db.Maintenance)
        m.C = NS(ID='test', module=Mock(return_value=NS(verify_volume=Mock())))
        m.op = NS(before=PurePosixPath('/verified'))
        m.stopped = Mock()
        m.image_labels = {'app-db': {'image-build': 'pinned-build'}}
        m.template = {'compose': {'services': {'app-db': {'image': 'sha256:pinned'}}},
                      'volumes': {'app-db': {'name': 'owned-volume'}}}
        value = {'Id': 'abc', 'Name': '/' + m.name('app-db'), 'Image': 'sha256:pinned',
            'Config': {'Labels': {'image-build': 'pinned-build', self.db.LABEL: 'test', self.db.LABEL + '.role': 'app-db', self.db.LABEL + '.plan': self.db.PLAN},
                       'Entrypoint': ['/bin/bash'], 'Cmd': ['/candidate-start.sh', 'app-db']},
            'HostConfig': {'NetworkMode': 'none', 'PortBindings': {}, 'Privileged': False, 'PublishAllPorts': False,
                'SecurityOpt': ['no-new-privileges'], 'RestartPolicy': {'Name': 'no'}, 'LogConfig': {'Type': 'none'},
                'Memory': 512 * 1024 * 1024, 'PidsLimit': 128},
            'Mounts': [{'Destination': '/candidate-start.sh', 'Type': 'bind', 'Source': '/verified/release/test/service-start.sh', 'RW': False},
                       {'Destination': '/var/lib/postgresql/data', 'Type': 'volume', 'Name': 'owned-volume', 'RW': True}],
            'State': {'Running': True}}
        m.C.inspect = Mock(return_value=value)
        m.C.docker = Mock(return_value=b'abc\n')
        return m, value

    def test_maintenance_requires_exclusive_exact_volume_and_no_network(self):
        m, value = self.maintenance()
        self.assertEqual(m.verify('app-db'), value)
        for key, changed in [('NetworkMode', 'bridge'), ('PublishAllPorts', True), ('Privileged', True),
                             ('SecurityOpt', []), ('Memory', 0)]:
            original = value['HostConfig'][key]
            value['HostConfig'][key] = changed
            with self.assertRaises(ValueError):
                m.verify('app-db')
            value['HostConfig'][key] = original
        m.C.docker.return_value = b'abc\nother-writer\n'
        with self.assertRaisesRegex(ValueError, 'VOLUME_OTHER_WRITER'):
            m.verify('app-db')

    def test_foreign_container_never_removed(self):
        m, value = self.maintenance()
        value['Config']['Labels'][self.db.LABEL] = 'foreign'
        m.exists = Mock(return_value=True)
        m.secret = NS(close=Mock())
        m.attachments = {}
        with self.assertRaisesRegex(ValueError, 'OWNER_CHANGED'):
            m.close()
        self.assertFalse(any('rm' in call.args[0] or 'stop' in call.args[0] for call in m.C.docker.call_args_list))
        m.secret.close.assert_called_once()

    def test_migration_password_only_stdin_and_erased(self):
        m, _ = self.maintenance()
        m.verify = Mock(return_value={'Id': 'fixture'})
        m.op.following = {'images': {'api-image.tar.gz': {'image': 'sha256:candidate'}}}
        frame = bytearray(b'a' * 64 + b'\n')
        m.secret = NS(frame=Mock(return_value=frame))
        def transient(args, image, raw, **kwargs):
            self.assertEqual(raw, b'a' * 64 + b'\n')
            self.assertNotIn('a' * 64, repr(args))
            self.assertIn('container:fixture', args)
            self.assertIn('/^[a-f0-9]{64}\\n$/', args[-1])
            return json.dumps({'state': 'pending', 'planSha256': self.db.PLAN}).encode()
        m.C.transient = transient
        self.assertEqual(m.migrate('inspect')['state'], 'pending')
        self.assertEqual(frame, b'\0' * 65)

    def test_failed_migration_also_erases_password(self):
        m, _ = self.maintenance()
        m.verify = Mock(return_value={'Id': 'fixture'})
        m.op.following = {'images': {'api-image.tar.gz': {'image': 'sha256:candidate'}}}
        frame = bytearray(b'b' * 64 + b'\n')
        m.secret = NS(frame=Mock(return_value=frame))
        m.C.transient = Mock(side_effect=RuntimeError('transport failed'))
        with self.assertRaises(RuntimeError):
            m.migrate('apply')
        self.assertEqual(frame, b'\0' * 65)


if __name__ == '__main__':
    unittest.main()
