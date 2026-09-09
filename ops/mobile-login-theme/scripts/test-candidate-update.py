"""Exercise sealed public derivation, migration refusal and private limits locally."""
import copy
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


if __name__ == '__main__': unittest.main(verbosity=2)
