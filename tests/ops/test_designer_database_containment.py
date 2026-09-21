"""Real isolated Docker resources; synthetic stopped/lease guards, no live service state."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import time
import types
import unittest
import uuid

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location('containment', ROOT / 'ops/designer-orders/maintenance-database.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)
IMAGE = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'


def docker(args):
    return subprocess.run(['docker', *args], check=True, capture_output=True, timeout=45).stdout


def inspect(kind, name):
    return json.loads(docker([kind, 'inspect', name]))[0]


class ContainmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.name = 'ido-designer-containment-' + uuid.uuid4().hex[:12]
        cls.volume = cls.name + '-data'
        cls.peer = None
        cls.container = None
        cls.temp = tempfile.TemporaryDirectory(dir=ROOT / '.tmp')
        cls.launcher = Path(cls.temp.name) / 'start.sh'
        cls.launcher.write_bytes(b'#!/bin/bash\nset -e\nexec docker-entrypoint.sh postgres\n')
        cls.execution = 'a' * 32
        cls.plan = 'b' * 64
        cls.labels = dict(inspect('image', IMAGE)['Config'].get('Labels') or {})
        cls.labels.update({'io.ido.designer-maintenance': cls.execution,
                           'io.ido.designer-maintenance.plan': cls.plan,
                           'io.ido.designer-maintenance.role': 'app-db'})
        try:
            docker(['volume', 'create', '--label', 'io.ido.designer-test=' + cls.name, cls.volume])
            args = ['run', '-d', '--name', cls.name, '--network', 'none', '--restart', 'no', '--log-driver', 'none',
                    '--memory', '512m', '--pids-limit', '128', '--security-opt', 'no-new-privileges',
                    '-e', 'POSTGRES_USER=synthetic_test', '-e', 'POSTGRES_DB=synthetic_test', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
                    '--mount', f'type=volume,source={cls.volume},target=/var/lib/postgresql/data',
                    '--mount', f'type=bind,source={cls.launcher.as_posix()},target=/candidate-start.sh,readonly']
            for key, value in cls.labels.items():
                args += ['--label', key + '=' + value]
            cls.container = docker([*args, '--entrypoint', '/bin/bash', IMAGE, '/candidate-start.sh', 'app-db']).decode().strip()
            for attempt in range(30):
                ready = subprocess.run(['docker', 'exec', cls.container, 'pg_isready', '-U', 'synthetic_test'], capture_output=True, timeout=5)
                if ready.returncode == 0:
                    break
                time.sleep(0.2)
            else:
                raise AssertionError('isolated PostgreSQL did not become ready')
            # Test-only Docker Desktop bind-path mapping, never a production pin-adoption API.
            value = inspect('container', cls.container)
            cls.mapped = next(m['Source'] for m in value['Mounts'] if m['Destination'] == '/candidate-start.sh')
            cls.binding = dict(executionId=cls.execution, planSha256=cls.plan, containerId=cls.container,
                               image=inspect('image', IMAGE)['Id'], name=cls.name, volume=cls.volume,
                               volumeLabels={'io.ido.designer-test': cls.name}, containerLabels=cls.labels,
                               launcher=cls.mapped, launcherSha256=hashlib.sha256(cls.launcher.read_bytes()).hexdigest(),
                               environment=value['Config']['Env'])
        except BaseException:
            cls.tearDownClass()
            raise

    @classmethod
    def tearDownClass(cls):
        if cls.peer:
            docker(['rm', cls.peer])
        if cls.container:
            docker(['rm', '-f', cls.container])
        docker(['volume', 'rm', cls.volume])
        cls.temp.cleanup()

    def checker(self, altered=None, stopped=lambda: True):
        def observed(kind, name):
            value = inspect(kind, name)
            if kind == 'container' and altered:
                altered(value)
            return value

        def read(path):
            self.assertEqual(str(path).replace('\\', '/'), self.mapped)
            return self.launcher.read_bytes()

        common = types.SimpleNamespace(read=read, inspect=observed, docker=docker)
        journal = types.SimpleNamespace(plan_sha=self.plan, assert_lease=lambda: True)
        return M.DatabaseContainment(common, journal, stopped, self.binding)

    def test_exact_real_container_is_accepted(self):
        self.assertEqual(self.checker().verify()['containerId'], self.container)

    def test_mount_enumeration_order_does_not_change_identity(self):
        calls = 0

        def reordered(value):
            nonlocal calls
            calls += 1
            value['Mounts'].sort(key=lambda mount: mount['Destination'], reverse=calls % 2 == 0)

        self.assertEqual(self.checker(altered=reordered).verify()['containerId'], self.container)
        self.assertEqual(calls, 2)

    def test_stopped_extra_volume_peer_is_rejected(self):
        self.__class__.peer = docker(['create', '--network', 'none', '--mount',
                                     f'type=volume,source={self.volume},target=/var/lib/postgresql/data', IMAGE]).decode().strip()
        try:
            with self.assertRaises(ValueError):
                self.checker().verify()
        finally:
            docker(['rm', self.peer])
            self.__class__.peer = None
        self.assertEqual(self.checker().verify()['volume'], self.volume)

    def test_public_port_host_network_or_paused_state_refused(self):
        for alter in [lambda v: v['HostConfig'].update(PortBindings={'5432/tcp': [{'HostIp': '0.0.0.0', 'HostPort': '5432'}]}),
                      lambda v: v['HostConfig'].update(NetworkMode='host'),
                      lambda v: v['State'].update(Paused=True),
                      lambda v: v['Config']['Env'].append('BASH_ENV=/unexpected.sh'),
                      lambda v: v['Config']['Labels'].update({'io.ido.designer-maintenance.plan': 'f' * 64}),
                      lambda v: v['Mounts'].append(copy.deepcopy(v['Mounts'][0]))]:
            with self.subTest(alter=alter), self.assertRaises(ValueError):
                self.checker(altered=alter).verify()

    def test_resumed_business_writers_refused_on_final_guard(self):
        calls = 0

        def stopped():
            nonlocal calls
            calls += 1
            return calls == 1

        with self.assertRaises(ValueError):
            self.checker(stopped=stopped).verify()
        self.assertEqual(calls, 2)

    def test_changed_launcher_is_refused(self):
        original = self.launcher.read_bytes()
        try:
            self.launcher.write_bytes(original + b'# changed\n')
            with self.assertRaises(ValueError):
                self.checker().verify()
        finally:
            self.launcher.write_bytes(original)


if __name__ == '__main__':
    unittest.main()
