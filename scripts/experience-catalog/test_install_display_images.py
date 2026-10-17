"""Offline tests for install-display-images.py. Run only inside a disposable container (root, no network)."""
import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

HERE = Path(__file__).resolve().parent


def load():
    spec = importlib.util.spec_from_file_location('display_installer', HERE / 'install-display-images.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


sha = lambda raw: hashlib.sha256(raw).hexdigest()
CONF_TEXT = b'location = /mobile-candidate/static/experience-catalog-v1/ski-01.png { alias /x; }\nlocation = /mobile-candidate/static/experience-catalog-v1/ski-01.mobile-v1.jpg { alias /y; }\n'


class DisplayInstallerTests(unittest.TestCase):
    def setUp(self):
        self.m = load()
        self.work = Path(tempfile.mkdtemp(dir='/proof'))
        root, conf, state = self.work / 'static', self.work / 'nginx' / 'experience.conf', self.work / 'backups' / 'display'
        root.mkdir(); conf.parent.mkdir(); state.parent.mkdir()
        conf.write_bytes(CONF_TEXT); conf.chmod(0o644)
        items, members = [], {}
        for kind in ['tshirt', 'pants', 'ski', 'ring', 'necklace', 'bracelet']:
            for index in range(1, 6):
                original = ('original-%s-%d' % (kind, index)).encode()
                (root / ('%s-0%d.png' % (kind, index))).write_bytes(original)
                name = '%s-0%d.display-v1.jpg' % (kind, index); data = b'\xff\xd8\xff' + name.encode()
                (root / ('%s-0%d.mobile-v1.jpg' % (kind, index))).write_bytes(b'\xff\xd8\xffmobile')
                items.append({'name': name, 'source': name.replace('.display-v1.jpg', '.png'), 'sourceSha256': sha(original), 'bytes': len(data), 'sha256': sha(data)})
                members[name] = data
        manifest = {'version': self.m.VERSION, 'basePath': self.m.BASE, 'files': items, 'bytes': sum(i['bytes'] for i in items)}
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.writestr('display-images-manifest.json', json.dumps(manifest))
            for name, data in members.items(): archive.writestr(name, data)
        self.members, self.conf, self.root = members, conf, root
        self.served_config = None; self.fail_reload = False; self.calls = []
        for name, value in [('ROOT', root), ('CONF', conf), ('STATE', state), ('PAYLOAD_B64', base64.b64encode(buffer.getvalue()).decode())]:
            patcher = patch.object(self.m, name, value); patcher.start(); self.addCleanup(patcher.stop)
        for target, value in [('probe', self.probe), ("subprocess.run", self.fake_run)]:
            patcher = patch.object(self.m.subprocess, "run", self.fake_run) if target == 'subprocess.run' else patch.object(self.m, 'probe', self.probe)
            patcher.start(); self.addCleanup(patcher.stop)
        patcher = patch.object(self.m.socket, 'gethostname', return_value='ido-staging-app-01'); patcher.start(); self.addCleanup(patcher.stop)
        patcher = patch.object(self.m.time, 'sleep'); patcher.start(); self.addCleanup(patcher.stop)
        self.addCleanup(shutil.rmtree, self.work, True)

    def fake_run(self, argv, **options):
        self.calls.append(argv)
        if argv == ['/usr/sbin/nginx', '-T']:
            return subprocess.CompletedProcess(argv, 0, stdout=('# configuration file ' + str(self.conf) + ':\n').encode() + self.conf.read_bytes(), stderr=b'')
        if argv[:2] == ['/usr/bin/systemctl', 'reload']:
            if self.fail_reload and b'display-v1' in self.conf.read_bytes():
                self.fail_reload = False; return subprocess.CompletedProcess(argv, 1, stdout=b'', stderr=b'')
            self.served_config = self.conf.read_bytes()
        return subprocess.CompletedProcess(argv, 0, stdout=b'', stderr=b'')

    def probe(self, path):
        # Simulates nginx serving only what the last reloaded configuration routes.
        served = self.served_config if self.served_config is not None else self.conf.read_bytes()
        name = path.rsplit('/', 1)[-1]
        if path.startswith(self.m.BASE):
            routed = name.endswith(('.png', '.mobile-v1.jpg')) or ('location = ' + path + ' ').encode() in served
            if routed and (self.root / name).is_file():
                return {'status': 200, 'type': 'image/png' if name.endswith('.png') else 'image/jpeg', 'sha256': sha((self.root / name).read_bytes())}
            return {'status': 404, 'type': 'text/html', 'sha256': sha(b'')}
        return {'status': 200, 'type': 'text/html', 'sha256': sha(b'page')}

    def test_preflight_is_read_only(self):
        result = self.m.preflight()
        self.assertEqual(len(result[1]), 30)
        self.assertEqual(self.conf.read_bytes(), CONF_TEXT)
        self.assertFalse(list(self.root.glob('*.display-v1.jpg'))); self.assertFalse(self.m.STATE.exists())
        self.assertNotIn(['/usr/bin/systemctl', 'reload', 'nginx.service'], self.calls)

    def test_install_appends_only_new_routes_and_rollback_unroutes(self):
        receipt = self.m.install()
        self.assertEqual(receipt['status'], 'display-images-verified')
        after = self.conf.read_bytes()
        self.assertTrue(after.startswith(CONF_TEXT)); self.assertEqual(after.count(b'.display-v1.jpg {'), 30)
        self.assertEqual(self.probe(self.m.BASE + 'pants-02.display-v1.jpg')['sha256'], sha(self.members['pants-02.display-v1.jpg']))
        with self.assertRaisesRegex(ValueError, 'IMAGE_CONFIG_UNEXPECTED'): self.m.preflight()  # Never installed twice.
        result = self.m.rollback()
        self.assertEqual(result['status'], 'display-images-unrouted')
        self.assertEqual(self.conf.read_bytes(), CONF_TEXT)
        self.assertEqual(self.probe(self.m.BASE + 'ski-01.display-v1.jpg')['status'], 404)
        self.assertTrue((self.root / 'ski-01.png').is_file())

    def test_failed_reload_restores_configuration_and_allows_a_clean_retry(self):
        self.fail_reload = True
        with self.assertRaisesRegex(ValueError, 'INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED'): self.m.install()
        self.assertEqual(self.conf.read_bytes(), CONF_TEXT)
        self.assertEqual(self.probe(self.m.BASE + 'ski-01.display-v1.jpg')['status'], 404)
        self.assertEqual(self.m.install()['status'], 'display-images-verified')  # Byte-identical leftovers are reused.

    def test_refuses_changed_original_or_conflicting_file(self):
        (self.root / 'ring-03.png').write_bytes(b'replaced')
        with self.assertRaisesRegex(ValueError, 'ORIGINAL_CHANGED:ring-03.png'): self.m.preflight()
        (self.root / 'ring-03.png').write_bytes(b'original-ring-3')
        (self.root / 'ring-03.display-v1.jpg').write_bytes(b'other')
        with self.assertRaisesRegex(ValueError, 'TARGET_EXISTS_DIFFERENT:ring-03.display-v1.jpg'): self.m.preflight()

    def test_refuses_inactive_or_unexpected_configuration(self):
        self.conf.write_bytes(b'# unrelated\n')
        with self.assertRaisesRegex(ValueError, 'IMAGE_CONFIG_UNEXPECTED'): self.m.preflight()
        self.conf.write_bytes(CONF_TEXT)
        with patch.object(self.m, 'command', side_effect=lambda argv: b'# configuration file /etc/nginx/other.conf:\n' if argv[1] == '-T' else b''):
            with self.assertRaisesRegex(ValueError, 'IMAGE_CONFIG_NOT_ACTIVE'): self.m.preflight()

    def test_concurrent_edit_is_never_overwritten_on_rollback(self):
        self.m.install()
        self.conf.write_bytes(self.conf.read_bytes() + b'# admin edit\n')
        with self.assertRaisesRegex(ValueError, 'ROLLBACK_REFUSED_CONCURRENT_CONFIGURATION_CHANGE'): self.m.rollback()
        self.assertTrue(self.conf.read_bytes().endswith(b'# admin edit\n'))

    def test_built_installer_embeds_the_reviewed_archive(self):
        installer = HERE.parent.parent / 'deliverables' / 'experience-display-images-20261017' / 'install-experience-display-images-v1.py'
        spec = importlib.util.spec_from_file_location('built_installer', installer)
        built = importlib.util.module_from_spec(spec); spec.loader.exec_module(built)
        manifest, files, archive_sha = built.payload()
        self.assertEqual(archive_sha, sha((HERE / 'display-release' / (built.VERSION + '.zip')).read_bytes()))
        self.assertEqual(len(files), 30)
        self.assertEqual(manifest, json.loads((HERE / 'display-images-manifest.json').read_text()))
        engine = (HERE / 'install-display-images.py').read_bytes().replace(b'\r\n', b'\n')
        self.assertEqual(installer.read_bytes().split(b'\nPAYLOAD_B64 = ')[0], engine.split(b'\nPAYLOAD_B64 = ')[0])


if __name__ == '__main__':
    unittest.main(verbosity=2)
