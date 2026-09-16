import copy
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('media_derive', ROOT / 'ops/media-repair/derive-runtime.py')
derive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(derive)
FIXTURE = ROOT / '.tmp/management-check/runtime-management-a510a52-v2'
IMAGE = {'image': 'sha256:9437d9101157d461ec8d46d3349d0e6b93b81cb62a08060a91237c797d8e87fa',
         'bytes': 84266854, 'sha256': '47cf25f0c3b87f207065efa8e29bfc48aeea4307ca3fe6d5c1836ec8ebb863d5'}


class MediaRepairInputValidationTests(unittest.TestCase):
    def test_invalid_image_is_rejected_without_fixture(self):
        for image in [None, {}, {**IMAGE, 'extra': 1}, {**IMAGE, 'bytes': True}, {**IMAGE, 'bytes': 0},
                      {**IMAGE, 'bytes': 400 * 1024 * 1024}, {**IMAGE, 'sha256': 'bad'},
                      {**IMAGE, 'image': 'app:latest'}, {**IMAGE, 'image': 1}]:
            with self.subTest(image=image), self.assertRaisesRegex(ValueError, 'IMAGE_INVALID'):
                derive.validate_image(image)

    def test_invalid_source_is_rejected_before_read(self):
        def no_read(_):
            self.fail('invalid source must fail before reading files')
        for source in ['a' * 40, '', '../release', None]:
            with self.assertRaisesRegex(ValueError, 'SOURCE_CHANGED'):
                derive.derive(no_read, api_image=IMAGE, source_commit=source)

    def test_noncanonical_paths_are_rejected_without_fixture(self):
        for name in ['/etc/passwd', '../keys', 'operations/../keys', 'operations//file.py',
                     'operations/./file.py', 'C:/secrets', 'operations\\file.py', 'file\x00.py', '']:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'PATH_INVALID'):
                derive.valid_name(name)


@unittest.skipUnless((FIXTURE / 'ai-deployment-manifest.json').is_file(),
                     'pinned management runtime fixture is not installed locally')
class MediaRepairDerivationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest_bytes = (FIXTURE / 'ai-deployment-manifest.json').read_bytes()
        cls.parent = json.loads(cls.manifest_bytes)
        cls.original = {name: (FIXTURE / name).read_bytes() for name in cls.parent['files']}
        cls.inputs = {**cls.original, 'ai-deployment-manifest.json': cls.manifest_bytes,
                      'deploy.py': (FIXTURE / 'deploy.py').read_bytes()}
        cls.baseline = {name: derive.relocate(raw) if name.endswith(('.py', '.mjs', '.json')) else raw
                        for name, raw in cls.original.items()}
        cls.result = derive.derive(cls.inputs.__getitem__, api_image=IMAGE, source_commit=derive.SOURCE_COMMIT)

    def run_derivation(self, inputs=None, image=None, source=None):
        return derive.derive((inputs or self.inputs).__getitem__, api_image=IMAGE if image is None else image,
                             source_commit=derive.SOURCE_COMMIT if source is None else source)

    def test_real_parent_and_successor_hashes_and_determinism(self):
        self.assertEqual(derive.sha(self.manifest_bytes), derive.PARENT)
        self.assertEqual(derive.sha(self.inputs['deploy.py']), derive.INSTALLER)
        self.assertEqual(self.result, self.run_derivation())
        manifest = json.loads(self.result['ai-deployment-manifest.json'])
        self.assertEqual(manifest['schema'], '0123_management_account_domains')
        self.assertEqual(manifest['apiSourceCommit'], derive.SOURCE_COMMIT)
        self.assertEqual(manifest['images']['api-image.tar.gz'], IMAGE)
        self.assertEqual(len(manifest['files']), 80)
        for name, expected in manifest['files'].items():
            self.assertEqual(derive.spec(self.result[name]), expected)
        self.assertIn(derive.sha(self.result['ai-deployment-manifest.json']).encode(), self.result['deploy.py'])
        self.assertIn(derive.sha(self.result[derive.TEMPLATE]).encode(), self.result[derive.RUNTIME])

    def test_accounts_budgets_web_images_and_historical_provenance_preserved(self):
        manifest = json.loads(self.result['ai-deployment-manifest.json'])
        for field in self.parent:
            if field not in {'destination', 'parentManifestSha256', 'apiSourceCommit', 'oldTemplateSha256',
                             'newTemplateSha256', 'files', 'images'}:
                self.assertEqual(manifest[field], self.parent[field], field)
        for name in self.parent['images']:
            if name != 'api-image.tar.gz':
                self.assertEqual(manifest['images'][name], self.parent['images'][name])
        for name in self.original:
            if name.startswith('management-web/') or name.endswith(('model-allowance.json', '-realm.json', '.png')):
                self.assertEqual(self.result[name], self.original[name], name)
        metadata = manifest['mediaRepair']
        self.assertEqual(metadata['acceptanceId'], derive.ACCEPTANCE)
        self.assertEqual(metadata['probeId'], derive.NEW_PROBE)
        self.assertFalse(metadata['quotaChanges'])
        self.assertFalse(metadata['schemaChanged'])
        self.assertEqual(metadata['moderationCallsByDerivation'], 0)
        self.assertEqual(metadata['modelCallsByDerivation'], 0)

    def test_both_launchers_updated_and_all_runtime_paths_relocated(self):
        template = json.loads(self.result[derive.TEMPLATE])
        env = template['compose']['services']['api']['environment']
        self.assertEqual(json.loads(self.result[derive.ENVIRONMENT]), env)
        self.assertEqual(env['APP_RELEASE_SHA'], derive.SOURCE_COMMIT)
        self.assertEqual(env['AGENT_APP_REVIEW_MAX_CALLS'], '18')
        for name in derive.STARTERS:
            self.assertEqual(self.result[name].count(derive.NEW_PROBE.encode()), 1)
            self.assertNotIn(derive.OLD_PROBE.encode(), self.result[name])
        for launcher in template['launchers']:
            self.assertEqual(launcher, {'name': launcher['name'],
                **derive.spec(self.result[f'release/{derive.ID}/' + launcher['name']])})
        for name, raw in self.result.items():
            if name != 'ai-deployment-manifest.json':
                self.assertNotIn(derive.BEFORE.encode(), raw, name)

    def test_every_parent_file_is_hash_checked(self):
        for name in self.inputs:
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'PARENT.*CHANGED'):
                self.run_derivation({**self.inputs, name: self.inputs[name] + b'\n'})

    def test_noncanonical_paths_refused_before_read(self):
        parent = copy.deepcopy(self.parent)
        parent['files']['../keys'] = parent['files'].pop('operations/api-environment.json')
        raw = derive.canonical(parent)
        reads = []
        def reader(name):
            reads.append(name)
            return raw if name == 'ai-deployment-manifest.json' else self.inputs[name]
        with patch.object(derive, 'PARENT', derive.sha(raw)), self.assertRaisesRegex(ValueError, 'PATH_INVALID'):
            derive.derive(reader, api_image=IMAGE, source_commit=derive.SOURCE_COMMIT)
        self.assertNotIn('../keys', reads)

    def test_reverse_difference_rejects_unrelated_template_changes(self):
        files = {name: self.result[name] for name in self.original}
        for role, field, value in [('agent', 'image', 'sha256:' + 'c' * 64),
                                   ('api', 'read_only', False), ('identity', 'user', '0:0')]:
            altered = dict(files)
            template = json.loads(files[derive.TEMPLATE])
            template['compose']['services'][role][field] = value
            altered[derive.TEMPLATE] = derive.canonical(template)
            with self.subTest(role=role), self.assertRaisesRegex(ValueError, 'UNRELATED_RUNTIME_CHANGE'):
                derive.verify_changes(self.baseline, altered, self.parent, IMAGE, derive.SOURCE_COMMIT)
        altered = dict(files)
        template = json.loads(files[derive.TEMPLATE])
        template['compose']['services']['api']['environment']['AGENT_APP_REVIEW_MAX_CALLS'] = '99'
        altered[derive.TEMPLATE] = derive.canonical(template)
        with self.assertRaisesRegex(ValueError, 'UNRELATED_RUNTIME_CHANGE'):
            derive.verify_changes(self.baseline, altered, self.parent, IMAGE, derive.SOURCE_COMMIT)

    def test_reverse_difference_rejects_other_file_edits_or_additions(self):
        files = {name: self.result[name] for name in self.original}
        for name in ['operations/model-allowance.json', 'management-web/index.html',
                     'runtime/linux-state.py', derive.COMMON, derive.STARTERS[0]]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                derive.verify_changes(self.baseline, {**files, name: files[name] + b'\n'},
                                      self.parent, IMAGE, derive.SOURCE_COMMIT)
        with self.assertRaisesRegex(ValueError, 'FILE_SET_CHANGED'):
            derive.verify_changes(self.baseline, {**files, 'new.py': b''}, self.parent, IMAGE, derive.SOURCE_COMMIT)


if __name__ == '__main__':
    unittest.main()
