"""Offline tests for install-back-views.py. Run only inside a disposable container (root, no network)."""
import base64
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

HERE = Path(__file__).resolve().parent
JPEG = b'\xff\xd8\xff'
NAMES = ['%s-0%d-back.jpg' % (kind, i) for kind in ('tshirt', 'pants', 'ski') for i in range(1, 6)] + ['necklace-0%d-pendant-back.jpg' % i for i in (1, 2, 5)]


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


sha = lambda raw: hashlib.sha256(raw).hexdigest()
CONF_TEXT = b'location = /mobile-candidate/static/experience-catalog-v1/ski-01.png { alias /x; }\nlocation = /mobile-candidate/static/experience-catalog-v1/ski-01.mobile-v1.jpg { alias /y; }\n'


class BackViewInstallerTests(unittest.TestCase):
    def setUp(self):
        self.m = load(HERE / 'install-back-views.py', 'back_views_installer')
        self.work = Path(tempfile.mkdtemp(dir='/proof'))
        root, conf, state = self.work / 'static', self.work / 'nginx' / 'experience.conf', self.work / 'backups' / 'back-views'
        root.mkdir(); conf.parent.mkdir(); state.parent.mkdir()
        conf.write_bytes(CONF_TEXT); conf.chmod(0o644)
        (root / 'ski-01.mobile-v1.jpg').write_bytes(b'\xff\xd8\xffmobile')
        items, members = [], {}
        for name in NAMES:
            source = re.sub(r'(-pendant)?-back\.jpg$', '.png', name)
            original = ('original-' + source).encode(); (root / source).write_bytes(original)
            data = JPEG + name.encode()
            items.append({'name': name, 'source': source, 'sourceSha256': sha(original), 'bytes': len(data), 'sha256': sha(data), 'provenanceMarked': True})
            members[name] = data
        manifest = {'version': self.m.VERSION, 'basePath': self.m.BASE, 'files': items, 'bytes': sum(i['bytes'] for i in items)}
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w') as archive:
            archive.writestr('back-views-manifest.json', json.dumps(manifest))
            for name, data in members.items(): archive.writestr(name, data)
        self.members, self.conf, self.root = members, conf, root
        self.served_config = None; self.fail_reload = False; self.calls = []
        for name, value in [('ROOT', root), ('CONF', conf), ('STATE', state), ('PAYLOAD_B64', base64.b64encode(buffer.getvalue()).decode())]:
            patcher = patch.object(self.m, name, value); patcher.start(); self.addCleanup(patcher.stop)
        for patcher in (patch.object(self.m.subprocess, 'run', self.fake_run), patch.object(self.m, 'probe', self.probe),
                        patch.object(self.m.socket, 'gethostname', return_value='ido-staging-app-01'), patch.object(self.m.time, 'sleep')):
            patcher.start(); self.addCleanup(patcher.stop)
        self.addCleanup(shutil.rmtree, self.work, True)

    def fake_run(self, argv, **options):
        self.calls.append(argv)
        if argv == ['/usr/sbin/nginx', '-T']:
            return subprocess.CompletedProcess(argv, 0, stdout=('# configuration file ' + str(self.conf) + ':\n').encode() + self.conf.read_bytes(), stderr=b'')
        if argv[:2] == ['/usr/bin/systemctl', 'reload']:
            if self.fail_reload and b'-back.jpg' in self.conf.read_bytes():
                self.fail_reload = False; return subprocess.CompletedProcess(argv, 1, stdout=b'', stderr=b'')
            self.served_config = self.conf.read_bytes()
        return subprocess.CompletedProcess(argv, 0, stdout=b'', stderr=b'')

    def probe(self, path):
        # Simulates nginx: the originals and mobile derivatives are routed; a back view only once its route is reloaded.
        served = self.served_config if self.served_config is not None else self.conf.read_bytes()
        name = path.rsplit('/', 1)[-1]
        if path.startswith(self.m.BASE):
            routed = (name.endswith(('.png', '.mobile-v1.jpg')) and '-back' not in name) or ('location = ' + path + ' ').encode() in served
            if routed and (self.root / name).is_file():
                return {'status': 200, 'type': 'image/png' if name.endswith('.png') else 'image/jpeg', 'sha256': sha((self.root / name).read_bytes())}
            return {'status': 404, 'type': 'text/html', 'sha256': sha(b'')}
        return {'status': 200, 'type': 'text/html', 'sha256': sha(b'page')}

    def test_preflight_is_read_only(self):
        self.assertEqual(len(self.m.preflight()[1]), 18)
        self.assertEqual(self.conf.read_bytes(), CONF_TEXT)
        self.assertFalse(list(self.root.glob('*-back.jpg'))); self.assertFalse(self.m.STATE.exists())
        self.assertNotIn(['/usr/bin/systemctl', 'reload', 'nginx.service'], self.calls)

    def test_install_appends_only_new_routes_and_rollback_unroutes(self):
        self.assertEqual(self.m.install()['status'], 'back-views-verified')
        after = self.conf.read_bytes()
        self.assertTrue(after.startswith(CONF_TEXT)); self.assertEqual(after.count(b'-back.jpg {'), 18)
        self.assertIn(b'default_type image/jpeg;', after)
        self.assertEqual(self.probe(self.m.BASE + 'necklace-05-pendant-back.jpg')['sha256'], sha(self.members['necklace-05-pendant-back.jpg']))
        with self.assertRaisesRegex(ValueError, 'IMAGE_CONFIG_UNEXPECTED'): self.m.preflight()  # Never installed twice.
        self.assertEqual(self.m.rollback()['status'], 'back-views-unrouted')
        self.assertEqual(self.conf.read_bytes(), CONF_TEXT)
        self.assertEqual(self.probe(self.m.BASE + 'ski-01-back.jpg')['status'], 404)
        self.assertTrue((self.root / 'ski-01.png').is_file())

    def test_failed_reload_restores_configuration_and_allows_a_clean_retry(self):
        self.fail_reload = True
        with self.assertRaisesRegex(ValueError, 'INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED'): self.m.install()
        self.assertEqual(self.conf.read_bytes(), CONF_TEXT)
        self.assertEqual(self.m.install()['status'], 'back-views-verified')  # Byte-identical leftovers are reused.

    def test_refuses_changed_original_or_conflicting_file(self):
        (self.root / 'pants-03.png').write_bytes(b'replaced')
        with self.assertRaisesRegex(ValueError, 'ORIGINAL_CHANGED:pants-03.png'): self.m.preflight()
        (self.root / 'pants-03.png').write_bytes(b'original-pants-03.png')
        (self.root / 'pants-03-back.jpg').write_bytes(b'other')
        with self.assertRaisesRegex(ValueError, 'TARGET_EXISTS_DIFFERENT:pants-03-back.jpg'): self.m.preflight()

    def test_concurrent_edit_is_never_overwritten_on_rollback(self):
        self.m.install()
        self.conf.write_bytes(self.conf.read_bytes() + b'# admin edit\n')
        with self.assertRaisesRegex(ValueError, 'ROLLBACK_REFUSED_CONCURRENT_CONFIGURATION_CHANGE'): self.m.rollback()
        self.assertTrue(self.conf.read_bytes().endswith(b'# admin edit\n'))


class BuiltInstallerTests(unittest.TestCase):
    def test_built_installer_embeds_exactly_the_zone_photos(self):
        installer = HERE.parent.parent / 'deliverables' / 'experience-back-views-20261018' / 'install-experience-back-views-v1.py'
        built = load(installer, 'built_back_views')
        manifest, files, _ = built.payload()
        self.assertEqual(manifest, json.loads((HERE / 'back-views-manifest.json').read_text()))
        self.assertEqual(sorted(files), sorted(NAMES))
        for name, (_item, data) in files.items(): self.assertEqual(data, (HERE / 'back-views' / name).read_bytes())
        # Every back or pendant-back zone points at one of these bytes, flagged as already labelled.
        zones = json.loads((HERE / 'design-zones.json').read_text(encoding='utf-8'))['products']
        digests = {item['sha256'] for item in manifest['files']}
        backs = [zone['photo'] for items in zones.values() for zone in items if zone['photo']['url'].endswith('-back.jpg')]
        self.assertTrue(backs and all(photo['sha256'] in digests and photo['provenance_marked'] is True for photo in backs))
        engine = (HERE / 'install-back-views.py').read_bytes().replace(b'\r\n', b'\n')
        self.assertEqual(installer.read_bytes().split(b'\nPAYLOAD_B64 = ')[0], engine.split(b'\nPAYLOAD_B64 = ')[0])


if __name__ == '__main__':
    unittest.main(verbosity=2)
