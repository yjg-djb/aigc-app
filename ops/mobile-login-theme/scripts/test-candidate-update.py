"""Exercise sealed public derivation, migration refusal and private limits locally."""
import copy
from contextlib import ExitStack, redirect_stdout
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import tarfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / '.tmp/mobile-device-candidate-v3-34bcd68236c945dcaa6c181b1d505867'
PACKAGE = ROOT / '.tmp/login-theme-20260909/candidate-update/package'
ID = '34bcd68236c945dcaa6c181b1d505867'
PIN = '0' * 64


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


class UpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads((PACKAGE / 'update-manifest.json').read_bytes())
        cls.old = load(SOURCE / 'runtime/linux-state.py', 'old_state')
        cls.new = load(PACKAGE / 'runtime/linux-state.py', 'new_state')
        cls.update = load(PACKAGE / 'install-login-theme.py', 'installer')
        cls.start = load(PACKAGE / 'runtime/linux-start.py', 'start')

    def value(self):
        return {'format': 'ido-linux-supervisor-state-v1', 'executionId': ID, 'authoritySha256': PIN,
            'runtimeTemplateSha256': self.manifest['oldTemplateSha256'], 'revision': 99, 'status': 'stopped',
            'resources': {'container': {}, 'network': {}, 'volume': {role: 'ido-mobile-candidate-v1-' + ID + '-' + role
                for role in ('app-db', 'identity-db')}}, 'pending': None}

    def test_all_public_payload_hashes(self):
        for name, expected in self.manifest['files'].items():
            raw = (PACKAGE / name).read_bytes()
            self.assertEqual({'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}, expected, name)
        self.assertEqual(hashlib.sha256((PACKAGE / 'update-manifest.json').read_bytes()).hexdigest(), self.update.MANIFEST_SHA256)

    def test_only_five_expected_runtime_files_changed(self):
        self.assertEqual(self.manifest['changedRuntimeFiles'], ['runtime/linux-docker.py', 'runtime/linux-release.py',
            'runtime/linux-runtime-template.json', 'runtime/linux-runtime.py', 'runtime/linux-start.py'])

    def test_private_providers_and_business_release_unchanged(self):
        names = ('linux-credentials.py', 'linux-seal.py', 'linux-tls.py', 'linux-runner.py', 'linux-supervisor.py', 'linux-state.py')
        for name in names:
            self.assertEqual((SOURCE / 'runtime' / name).read_bytes(), (PACKAGE / 'runtime' / name).read_bytes())
        for file in (SOURCE / 'release' / ID).iterdir():
            self.assertEqual(file.read_bytes(), (PACKAGE / 'release' / ID / file.name).read_bytes())

    def test_template_keeps_realm_accounts_networks_volumes_images(self):
        original = self.old.RUNTIME.load_template()
        changed = self.new.RUNTIME.load_template()
        for key in ('realm', 'credentials', 'volumes', 'networks', 'target', 'lifecycle'):
            self.assertEqual(original[key], changed[key], key)
        for role, service in original['compose']['services'].items():
            current = copy.deepcopy(changed['compose']['services'][role])
            for mount in current['volumes']:
                if mount['type'] == 'bind':
                    mount['source'] = mount['source'].replace('/login-theme-20260909-v1', '')
            if role == 'identity':
                self.assertEqual(current['environment'].pop('KC_SPI_THEME__DEFAULT'), 'ido-consumer')
                current['volumes'] = current['volumes'][:2]
            self.assertEqual(service, current, role)

    def test_six_single_readonly_mounts_are_in_manifest(self):
        plan = self.new.RUNTIME.build_runtime_plan(ID, '172.20.0.2', PIN)
        mounts = plan['compose']['services']['identity']['volumes'][2:]
        self.assertEqual(len(mounts), 6)
        release = {row['name']: row for row in plan['releaseFiles']}
        for mount in mounts:
            self.assertEqual(mount['type'], 'bind'); self.assertIs(mount['read_only'], True)
            self.assertIs(mount['bind']['create_host_path'], False)
            self.assertIn(Path(mount['source']).name, release)
            self.assertTrue(mount['target'].startswith('/opt/keycloak/themes/ido-consumer/login/'))

    def test_forward_and_reverse_migration_preserve_volumes(self):
        before = self.value()
        after = self.update.migrated_state(before, self.old, self.new, self.manifest, PIN, True)
        back = self.update.migrated_state(after, self.new, self.old, self.manifest, PIN, False)
        expected = copy.deepcopy(before); expected['revision'] += 2
        self.assertEqual(back, expected)
        self.assertEqual(before, self.value())

    def test_original_validator_still_rejects_new_pin(self):
        value = self.value(); value['runtimeTemplateSha256'] = self.manifest['newTemplateSha256']
        with self.assertRaises(self.old.StateError): self.old.validate(value, ID, PIN)

    def test_migration_rejects_pending_or_retained_containers(self):
        for state in ('starting', 'ready', 'recovery-required'):
            value = self.value(); value['status'] = state
            with self.assertRaises(Exception): self.update.migrated_state(value, self.old, self.new, self.manifest, PIN, True)
        value = self.value(); value['resources']['container']['identity'] = 'f' * 64
        with self.assertRaises(Exception): self.update.migrated_state(value, self.old, self.new, self.manifest, PIN, True)

    def test_migration_rejects_missing_database_volume(self):
        value = self.value(); del value['resources']['volume']['identity-db']
        with self.assertRaises(self.update.UpdateError): self.update.migrated_state(value, self.old, self.new, self.manifest, PIN, True)

    def test_migration_rejects_foreign_execution(self):
        value = self.value(); value['executionId'] = 'f' * 32
        with self.assertRaises(Exception): self.update.migrated_state(value, self.old, self.new, self.manifest, PIN, True)

    def test_private_frame_limit_has_not_grown(self):
        self.assertEqual(self.start.FRAME_LIMIT, 32768)
        with self.assertRaises(self.start.StartError): self.start.validate_frame(bytearray(b'a' * 32769), 'identity', ID)
        credentials = load(PACKAGE / 'runtime/linux-credentials.py', 'credentials')
        self.assertEqual(credentials.FILE_LIMITS, {'runtime': 4096, 'tls': 32768})

    def tar(self, raw, name='login-reference.png'):
        value = io.BytesIO()
        with tarfile.open(fileobj=value, mode='w') as archive:
            member = tarfile.TarInfo(name); member.size = len(raw)
            archive.addfile(member, io.BytesIO(raw))
        return value.getvalue()

    def test_exact_public_png_archive_is_verified(self):
        raw = (PACKAGE / f'release/{ID}/ido-login-reference.png').read_bytes()
        expected = self.manifest['files'][f'release/{ID}/ido-login-reference.png']
        result = self.start.verify_copied_file(self.tar(raw), '/opt/keycloak/themes/ido-consumer/login/resources/img/login-reference.png', expected)
        self.assertEqual(result['bytes'], len(raw))
        with self.assertRaises(self.start.StartError):
            self.start.verify_copied_file(self.tar(raw + b'!'), '/opt/keycloak/themes/ido-consumer/login/resources/img/login-reference.png', expected)

    def test_package_targets_before_any_file_or_service_access(self):
        with patch.object(self.update.socket, 'gethostname', return_value='wrong-host'), patch.object(self.update, 'read_public') as read, patch.object(self.update, 'systemctl') as command:
            with self.assertRaises(self.update.UpdateError): self.update.target()
            read.assert_not_called(); command.assert_not_called()

    def test_dropins_preserve_credential_provider_in_base_unit(self):
        units = self.update.dropins(PIN)
        self.assertEqual(set(units), {self.update.MAIN, self.update.RECOVERY})
        for unit in units.values():
            self.assertNotIn(b'LoadCredential', unit)
            self.assertNotIn(b'Environment', unit)
            self.assertIn(b'/login-theme-20260909-v1/runtime/linux-runner.py', unit)
        main = load(SOURCE / 'runtime/linux-service.py', 'units').render(ID, PIN)[self.update.MAIN]
        self.assertIn('LoadCredentialEncrypted=runtime:', main)


class InstallerLifecycleTests(unittest.TestCase):
    """Current source only: do not regenerate or modify the sealed v1 package."""
    @classmethod
    def setUpClass(cls):
        cls.update = load(ROOT / 'ops/mobile-login-theme/scripts/install-candidate-update.py', 'installer_current_source')

    def stopped(self, template='old'):
        return {'runtimeTemplateSha256': template, 'status': 'stopped', 'pending': None,
                'resources': {'container': {}, 'network': {}, 'volume': {'app-db': 'app-db', 'identity-db': 'identity-db'}}}

    def unit_state(self, active='inactive', result='success'):
        return ('LoadState=loaded\nActiveState=' + active + '\nResult=' + result + '\n').encode()

    def rollback_boundaries(self, stack, *, snapshot=None):
        update = self.update
        for name in ('verify_units', 'stop_owned', 'remove_dropins'):
            stack.enter_context(patch.object(update, name))
        return stack.enter_context(patch.object(update, 'state_snapshot', return_value=snapshot or self.stopped()))

    def test_daemon_reload_gc_of_normal_stopped_units_does_not_block_original_restart(self):
        calls = []
        def systemctl(*args, **kwargs):
            calls.append(args)
            if args[0] == 'show': return self.unit_state()
            if args[0] == 'is-active': return b'active\n'
            if args[0] == 'reset-failed': raise AssertionError('A garbage-collected healthy unit must not be reset')
            return b''
        with ExitStack() as stack:
            self.rollback_boundaries(stack)
            stack.enter_context(patch.object(self.update, 'systemctl', side_effect=systemctl))
            result = self.update.rollback({'oldTemplateSha256': 'old', 'newTemplateSha256': 'new'}, PIN)
        self.assertEqual(result['status'], 'login-theme-rolled-back')
        self.assertEqual(calls[0], ('daemon-reload',))
        self.assertEqual([args[1] for args in calls if args[0] == 'show'], [self.update.MAIN, self.update.RECOVERY])
        self.assertIn(('start', self.update.MAIN), calls)

    def test_failed_unit_and_inactive_start_limit_are_reset_individually_then_rechecked(self):
        for active, result in (('failed', 'exit-code'), ('inactive', 'start-limit-hit')):
            with self.subTest(active=active, result=result):
                rows = iter((self.unit_state(active, result), self.unit_state(), self.unit_state()))
                calls = []
                def systemctl(*args, **kwargs):
                    calls.append(args)
                    return next(rows) if args[0] == 'show' else b''
                with patch.object(self.update, 'systemctl', side_effect=systemctl):
                    self.update.reset_failed_owned()
                self.assertEqual([args for args in calls if args[0] == 'reset-failed'], [('reset-failed', self.update.MAIN)])
                self.assertEqual([args[1] for args in calls if args[0] == 'show'], [self.update.MAIN, self.update.MAIN, self.update.RECOVERY])

    def test_unknown_reset_error_is_reported_and_never_reaches_start(self):
        calls = []
        def systemctl(*args, **kwargs):
            calls.append(args)
            if args[0] == 'show': return self.unit_state('failed', 'exit-code')
            if args[0] == 'reset-failed': raise self.update.UpdateError('UPDATE_COMMAND_FAILED', exit_code=1)
            return b''
        with ExitStack() as stack:
            self.rollback_boundaries(stack)
            stack.enter_context(patch.object(self.update, 'systemctl', side_effect=systemctl))
            with self.assertRaises(self.update.UpdateError) as caught:
                self.update.rollback({'oldTemplateSha256': 'old', 'newTemplateSha256': 'new'}, PIN)
        self.assertEqual(self.update.failure_report(caught.exception),
                         {'code': 'UPDATE_COMMAND_FAILED', 'stage': 'reset-main-failed', 'exitCode': 1, 'errorType': 'UpdateError'})
        self.assertFalse(any(args[0] == 'start' for args in calls))

    def test_reset_must_actually_clear_failure_before_restart(self):
        with patch.object(self.update, 'systemctl', return_value=self.unit_state('failed', 'exit-code')):
            with self.assertRaises(self.update.UpdateError) as caught:
                self.update.reset_failed_owned()
        self.assertEqual(str(caught.exception), 'UPDATE_RESET_NOT_CONFIRMED')
        self.assertEqual(caught.exception.stage, 'verify-main-reset-state')

    def test_reset_refuses_unexpected_active_unit_or_ambiguous_property_output(self):
        rows = [self.unit_state('active'), b'LoadState=loaded\nActiveState=inactive\n',
                b'LoadState=loaded\nActiveState=inactive\nResult=success\nResult=success\n']
        for row in rows:
            with self.subTest(row=row):
                with patch.object(self.update, 'systemctl', return_value=row) as command:
                    with self.assertRaises(self.update.UpdateError): self.update.reset_failed_owned()
                self.assertEqual(len(command.call_args_list), 1)

    def test_child_exit_is_preserved_without_child_stdout_stderr_or_exception_text(self):
        marker = 'PRIVATE-CHILD-DETAIL-DO-NOT-REPORT'
        def child(args, **kwargs):
            kwargs['stdout'].write(marker.encode())
            self.assertEqual(kwargs['stderr'], subprocess.DEVNULL)
            return subprocess.CompletedProcess(args, 17)
        with patch.object(self.update.subprocess, 'run', side_effect=child):
            with self.assertRaises(self.update.UpdateError) as caught:
                self.update.in_stage('activation-template-migration', self.update.as_service, '--migrate-forward')
        report = self.update.failure_report(caught.exception)
        self.assertEqual(report['exitCode'], 17)
        self.assertEqual(report['stage'], 'activation-template-migration')
        self.assertNotIn(marker, json.dumps(report))
        try:
            self.update.in_stage('rollback-start', lambda: (_ for _ in ()).throw(RuntimeError(marker)))
        except self.update.UpdateError as error:
            report = self.update.failure_report(error)
        self.assertEqual(report['errorType'], 'RuntimeError')
        self.assertNotIn(marker, json.dumps(report))

    def test_activation_and_automatic_rollback_keep_both_distinct_failure_stages(self):
        output = io.StringIO()
        fixed_installer = str(PACKAGE / 'install-login-theme-r2.py')
        with ExitStack() as stack:
            for name in ('stop_owned', 'as_service', 'write_dropins'):
                stack.enter_context(patch.object(self.update, name))
            stack.enter_context(patch.object(self.update, 'systemctl', side_effect=self.update.UpdateError('UPDATE_COMMAND_FAILED', exit_code=1)))
            stack.enter_context(patch.object(self.update, 'rollback', side_effect=self.update.UpdateError(
                'UPDATE_COMMAND_FAILED', stage='rollback-template-migration', exit_code=2)))
            stack.enter_context(patch.object(self.update, '__file__', fixed_installer))
            stack.enter_context(redirect_stdout(output))
            with self.assertRaises(self.update.UpdateError) as caught:
                self.update.activate({}, PIN)
        report = json.loads(output.getvalue())
        self.assertEqual(report['activationStage'], 'activation-daemon-reload')
        self.assertEqual(report['rollbackStage'], 'rollback-template-migration')
        self.assertEqual(report['activationFailure']['exitCode'], 1)
        self.assertEqual(report['rollbackFailure']['exitCode'], 2)
        self.assertFalse(report['automaticRollbackConfirmed'])
        self.assertEqual(str(caught.exception), 'UPDATE_ACTIVATION_FAILED')
        self.assertEqual(report['nextCommand'], '/usr/bin/python3 -I -B ' + str(Path(fixed_installer).absolute()) + ' --rollback')

    def test_activation_reaches_start_and_login_verification_after_inactive_units_reload(self):
        calls, output = [], io.StringIO()
        def systemctl(*args, **kwargs):
            calls.append(args)
            if args[0] == 'show': return self.unit_state()
            if args[0] == 'is-active': return b'active\n'
            if args[0] == 'reset-failed': raise AssertionError('Healthy inactive units need no reset')
            return b''
        with ExitStack() as stack:
            for name in ('stop_owned', 'as_service', 'write_dropins'):
                stack.enter_context(patch.object(self.update, name))
            stack.enter_context(patch.object(self.update, 'systemctl', side_effect=systemctl))
            login = stack.enter_context(patch.object(self.update, 'verify_login', return_value={'status': 'login-theme-active-loopback-verified'}))
            rollback = stack.enter_context(patch.object(self.update, 'rollback'))
            stack.enter_context(redirect_stdout(output))
            self.update.activate({'fixed': 'manifest'}, PIN)
        self.assertEqual(json.loads(output.getvalue())['status'], 'login-theme-active-loopback-verified')
        self.assertIn(('start', self.update.MAIN), calls)
        login.assert_called_once_with({'fixed': 'manifest'})
        rollback.assert_not_called()

    def test_activation_reports_original_failure_even_when_rollback_succeeds(self):
        output = io.StringIO()
        with patch.object(self.update, 'stop_owned', side_effect=self.update.UpdateError('UPDATE_SERVICE_STILL_RUNNING')), \
             patch.object(self.update, 'rollback', return_value={'status': 'login-theme-rolled-back'}), redirect_stdout(output):
            with self.assertRaises(self.update.UpdateError): self.update.activate({}, PIN)
        report = json.loads(output.getvalue())
        self.assertEqual(report['activationFailure']['code'], 'UPDATE_SERVICE_STILL_RUNNING')
        self.assertEqual(report['activationStage'], 'activation-stop')
        self.assertEqual(report['rollbackStage'], 'complete')
        self.assertEqual(report['status'], 'login-theme-rolled-back')


if __name__ == '__main__': unittest.main(verbosity=2)
