import copy
import importlib.util
import os
import sys
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('backup', Path(__file__).resolve().parents[2] / 'ops/management/backup-rehearsal.py')
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class BackupTests(unittest.TestCase):
    def setUp(self):
        self.run = 'a' * 32
        self.key = os.urandom(32)
        self.plain = b'PGDMP' + os.urandom(256)
        self.aad = backup.binding(self.run, 'app')
        self.sealed = backup.encrypt(self.plain, self.key, self.aad)

    def test_random_nonce_and_roundtrip(self):
        self.assertNotEqual(self.sealed, backup.encrypt(self.plain, self.key, self.aad))
        self.assertEqual(backup.decrypt(self.sealed, self.key, self.aad), self.plain)

    def test_tampering_wrong_key_role_run_and_truncation_rejected(self):
        cases = [(self.sealed, os.urandom(32), self.aad),
                 (self.sealed, self.key, backup.binding(self.run, 'identity')),
                 (self.sealed, self.key, backup.binding('b' * 32, 'app')),
                 (self.sealed[:-1], self.key, self.aad)]
        for index in range(len(self.sealed)):
            changed = bytearray(self.sealed)
            changed[index] ^= 1
            cases.append((bytes(changed), self.key, self.aad))
        for sealed, key, aad in cases:
            with self.assertRaises(Exception):
                backup.decrypt(sealed, key, aad)

    def test_invalid_dump_and_scope_rejected(self):
        for plain in [b'', b'PGDMP', b'x' * 100]:
            with self.assertRaises(ValueError):
                backup.encrypt(plain, self.key, self.aad)
        for run, role in [('x' * 32, 'app'), (self.run, 'production')]:
            with self.assertRaises(ValueError):
                backup.binding(run, role)
        for length in (16, 24, 31, 33):
            with self.assertRaises(ValueError):
                backup.encrypt(self.plain, os.urandom(length), self.aad)

    def test_command_limits_output_timeout_and_private_diagnostics(self):
        with patch.object(backup, 'ENV', os.environ.copy()):
            self.assertEqual(backup.command([sys.executable, '-c', 'print("ok")'], limit=16).strip(), b'ok')
            for script, timeout, limit in [('print("x"*10000)', 5, 100),
                ('import time; time.sleep(10)', 0.1, 100),
                ('import sys; sys.stderr.write("private input"); sys.exit(1)', 5, 100)]:
                with self.assertRaisesRegex(ValueError, '^BACKUP_COMMAND_FAILED$'):
                    backup.command([sys.executable, '-c', script], timeout=timeout, limit=limit)

    def fixture(self):
        return {'Name': '/owned', 'Image': 'pinned', 'Config': {'Labels': {backup.LABEL: self.run}},
            'Mounts': [{'Type': 'tmpfs'}], 'HostConfig': {'NetworkMode': 'none', 'PortBindings': {},
            'Binds': None, 'Privileged': False, 'RestartPolicy': {'Name': 'no'},
            'LogConfig': {'Type': 'none'}, 'Memory': 768 * 1024 * 1024, 'PidsLimit': 128,
            'SecurityOpt': ['no-new-privileges'], 'Tmpfs': dict.fromkeys(['/var/lib/postgresql/data', '/var/run/postgresql', '/tmp'])}}

    def test_source_volume_host_network_ports_or_foreign_fixture_cannot_be_removed(self):
        good = self.fixture()
        backup.verify_fixture(good, 'owned', self.run, 'pinned')
        bad = []
        for key, value in [('NetworkMode', 'host'), ('PortBindings', {'5432/tcp': [{}]}),
                           ('Binds', ['/actual/data:/var/lib/postgresql/data']), ('Privileged', True)]:
            changed = copy.deepcopy(good)
            changed['HostConfig'][key] = value
            bad.append(changed)
        for key, value in [('Name', '/production'), ('Image', 'other'), ('Mounts', [{'Type': 'volume'}]),
                           ('Config', {'Labels': {backup.LABEL: 'other'}})]:
            changed = copy.deepcopy(good)
            changed[key] = value
            bad.append(changed)
        for value in bad:
            with self.assertRaises(ValueError):
                backup.verify_fixture(value, 'owned', self.run, 'pinned')

    def test_failed_authentication_never_creates_restore_target(self):
        with patch.object(backup, 'command') as command, patch.object(backup, 'private_file') as write:
            with self.assertRaises(Exception):
                backup.restore(self.sealed, os.urandom(32), self.aad, 'app', self.run, Path('.'))
            command.assert_not_called()
            write.assert_not_called()


if __name__ == '__main__':
    unittest.main()
