import copy
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/management' / file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


upgrade = module('restored_upgrade', 'rehearse-restored-upgrade.py')
backup = module('backup', 'backup-rehearsal.py')


class RestoredUpgradeTests(unittest.TestCase):
    def test_helper_rejects_live_network_volume_wrong_owner_and_writeable_root(self):
        good = {'Name': '/fixture', 'Image': 'image', 'Config': {'Labels': {upgrade.LABEL: 'run'}},
            'Mounts': [], 'HostConfig': {'NetworkMode': 'container:isolated-id', 'PortBindings': {},
            'Binds': None, 'Privileged': False, 'ReadonlyRootfs': True, 'RestartPolicy': {'Name': 'no'},
            'LogConfig': {'Type': 'none'}, 'Memory': 384 * 1024 * 1024, 'PidsLimit': 64,
            'CapDrop': ['ALL'], 'SecurityOpt': ['no-new-privileges']}}
        upgrade.verify_helper(good, 'fixture', 'run', 'image', 'container:isolated-id')
        for field, value in [('NetworkMode', 'host'), ('NetworkMode', 'container:live-db'),
                             ('Binds', ['/live:/data']), ('ReadonlyRootfs', False),
                             ('Privileged', True), ('CapDrop', []), ('PortBindings', {'5432': [{}]})]:
            changed = copy.deepcopy(good)
            changed['HostConfig'][field] = value
            with self.assertRaisesRegex(ValueError, 'OWNERSHIP_MISMATCH'):
                upgrade.verify_helper(changed, 'fixture', 'run', 'image', 'container:isolated-id')
        for field, value in [('Image', 'other'), ('Name', '/live'), ('Mounts', [{'Type': 'volume'}])]:
            changed = copy.deepcopy(good)
            changed[field] = value
            with self.assertRaises(ValueError):
                upgrade.verify_helper(changed, 'fixture', 'run', 'image', 'container:isolated-id')

    def test_identity_upgrade_or_invalid_run_rejected_before_any_docker_command(self):
        with patch.object(backup, 'command') as command:
            for role, run, callback in [('identity', 'a' * 32, Mock()), ('app', '../escape', Mock()),
                                        ('app', 'a' * 32, 'not callable')]:
                with self.assertRaises(ValueError):
                    backup.restore(b'', b'', b'', role, run, Path('.'), verify_upgrade=callback)
            command.assert_not_called()

    def test_failed_upgrade_removes_only_verified_owned_restore(self):
        commands = []
        snapshot = Mock()
        snapshot.__enter__ = Mock(return_value=snapshot)
        snapshot.__exit__ = Mock(return_value=False)
        with patch.object(backup, 'decrypt', return_value=b'PGDMP'), \
             patch.object(backup, 'private_file'), \
             patch.object(backup, 'command', side_effect=lambda args, *a, **kw: commands.append(args) or b''), \
             patch.object(backup, 'verify_fixture') as verify, \
             patch.object(backup, 'inspect_container', return_value={}), \
             patch.object(backup.subprocess, 'run', return_value=Mock(returncode=0)), \
             patch.object(backup, 'Snapshot', return_value=snapshot), \
             patch.object(backup, 'fingerprint', return_value={'verified': True}):
            callback = Mock(side_effect=ValueError('UPGRADE_TRANSACTION_FAILED'))
            with self.assertRaisesRegex(ValueError, 'UPGRADE_TRANSACTION_FAILED'):
                backup.restore(b'', b'', b'', 'app', 'a' * 32, Path('.'), verify_upgrade=callback)
            name = 'ido-management-restore-' + 'a' * 32 + '-app'
            self.assertEqual(commands[-1], backup.DOCKER + ['rm', '-f', name])
            self.assertEqual(verify.call_count, 3)
            callback.assert_called_once_with(name, 'postgres', 'ido_mobile_candidate_' + backup.ID, {'verified': True})
            self.assertIn('listen_addresses=127.0.0.1', commands[0])
            self.assertEqual(commands[0][commands[0].index('--network') + 1], 'none')

    def test_original_columns_are_explicitly_projected_and_rows_never_selected_for_output(self):
        snapshot = Mock()
        snapshot.query.return_value = '[{"name":"profiles","n":1,"h":"aggregate"}]'
        result = upgrade.project_fingerprint(backup, snapshot, [{'table_name': 'profiles', 'columns': ['id', 'display_name']}])
        sql = snapshot.query.call_args.args[0]
        self.assertIn('SELECT "id","display_name" FROM public."profiles"', sql)
        self.assertNotIn('account_domain', sql)
        self.assertIn('sha256', sql)
        self.assertEqual(result['rows'], 1)
        self.assertNotIn('aggregate', result.values())


if __name__ == '__main__':
    unittest.main()
