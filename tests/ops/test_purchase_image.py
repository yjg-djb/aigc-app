"""Real offline Node verifier; synthetic Docker metadata/failure boundaries."""
import copy
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/designer-workspace' / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


P, B = load('prepare-purchase-image'), load('build-purchase-image')


class ImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory(dir=ROOT / '.tmp')
        cls.context = Path(cls.folder.name) / 'context'
        cls.receipt = P.prepare(cls.context)
        cls.manifest = P.verify(cls.context)
        cls.sha = cls.receipt['inputsSha256']

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def test_offline_verifier_loads_real_purchase_modules(self):
        result = self.node(self.context / 'payload')
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        proof = json.loads(result.stdout)
        self.assertEqual((proof['serverFiles'], proof['maintenanceFiles']), (536, 12))
        self.assertEqual(proof['databaseWrites'], 0)

    def node(self, payload):
        return subprocess.run(['node', str(payload / 'verify-purchase-image.mjs'), self.manifest['imageManifestSha256']],
                              cwd=ROOT, capture_output=True, timeout=45)

    def test_verifier_refuses_tampering_missing_and_extra_sources(self):
        for fault in ('changed', 'missing', 'extra', 'manifest'):
            with self.subTest(fault=fault), tempfile.TemporaryDirectory(dir=ROOT / '.tmp') as temporary:
                payload = Path(temporary) / 'payload'
                shutil.copytree(self.context / 'payload', payload)
                target = payload / 'server/candidates/designer-purchase-service.ts'
                if fault == 'changed':
                    target.write_bytes(target.read_bytes() + b'\n')
                elif fault == 'missing':
                    target.unlink()
                elif fault == 'extra':
                    (payload / 'server/unreviewed.ts').write_bytes(b'export {};')
                else:
                    target = payload / 'purchase-image-source.json'
                    target.write_bytes(target.read_bytes() + b'\n')
                result = self.node(payload)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(b'PURCHASE_', result.stderr)

    def test_missing_parent_stops_before_mutation(self):
        calls = []
        def absent(args, timeout=60):
            calls.append(args)
            raise ValueError('DOCKER_COMMAND_FAILED')
        with patch.object(B, 'docker', side_effect=absent), self.assertRaisesRegex(ValueError, 'EXACT_PARENT_IMAGE_UNAVAILABLE'):
            B.build(self.context, self.sha, Path(self.folder.name) / 'receipt.json')
        self.assertEqual(calls, [['image', 'inspect', B.PARENT]])

    def test_context_extra_env_stops_before_docker(self):
        path = self.context / '.env'
        path.write_bytes(b'not-for-delivery')
        try:
            with patch.object(B, 'docker', side_effect=AssertionError('must not call Docker')), self.assertRaisesRegex(ValueError, 'IMAGE_CONTEXT_EXTRA'):
                B.check(self.context, self.sha)
        finally:
            path.unlink()

    def test_parent_and_config_drift_refused(self):
        parent = dict(Id=B.PARENT, Os='linux', Architecture='amd64', RootFS={'Layers': ['base']},
                      Config={'User': '1000:1000', 'Entrypoint': ['original'], 'Labels': {}})
        image = copy.deepcopy(parent)
        image['RootFS']['Layers'].append('new')
        image['Config']['Labels'] = {'io.ido.purchase.source-manifest': B.SOURCE,
                                     'io.ido.purchase.image-manifest': self.manifest['imageManifestSha256']}
        B.verify_successor(parent, image, self.manifest)
        for field, value in [('Entrypoint', ['different']), ('Env', ['SECRET=bad']), ('User', 'root')]:
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'IMAGE_CONFIG_CHANGED'):
                changed = copy.deepcopy(image)
                changed['Config'][field] = value
                B.verify_successor(parent, changed, self.manifest)
        image['RootFS']['Layers'][0] = 'wrong-parent'
        with self.assertRaisesRegex(ValueError, 'IMAGE_PARENT_LAYERS'):
            B.verify_successor(parent, image, self.manifest)

    def test_recipe_preserves_startup_and_never_installs_dependencies(self):
        recipe = (self.context / 'Dockerfile').read_text()
        self.assertTrue(recipe.startswith('FROM ' + B.ALIAS + '\n'))
        for forbidden in ('npm ', 'pnpm ', 'apt ', 'ENTRYPOINT ', 'CMD ', 'ENV '):
            self.assertNotIn(forbidden, recipe)
        self.assertIn('RUN node /app/verify-purchase-image.mjs ' + self.manifest['imageManifestSha256'], recipe)

    def test_synthetic_build_receipt_requires_exact_proof_types(self):
        parent = dict(Id=B.PARENT, Os='linux', Architecture='amd64', RootFS={'Layers': ['base']},
                      Config={'User': '1000:1000', 'Labels': {}})
        image = copy.deepcopy(parent)
        image['Id'] = 'sha256:' + 'a' * 64
        image['RootFS']['Layers'].append('new')
        image['Config']['Labels'] = {'io.ido.purchase.source-manifest': B.SOURCE,
            'io.ido.purchase.image-manifest': self.manifest['imageManifestSha256']}
        def fake_docker(args, timeout=60):
            if args[:2] == ['image', 'inspect']:
                return json.dumps([image if args[2] == image['Id'] else parent]).encode()
            if args[:2] == ['image', 'ls'] or args[:2] == ['image', 'tag']:
                return b''
            if args[0] == 'build':
                self.assertTrue({'--pull=false', '--network=none', '--no-cache'} <= set(args))
                Path(args[args.index('--iidfile') + 1]).write_text(image['Id'])
                return b''
            self.fail(args)
        for numeric in (0, False):
            proof = dict(status='purchase-image-source-verified', roles=['api', 'purchase-maintenance'],
                serverFiles=536, maintenanceFiles=12, manifestSha256=self.manifest['imageManifestSha256'],
                sourceManifestSha256=B.SOURCE, databaseWrites=numeric, servicesStarted=0, imagesBuilt=0, mobileBuilds=0)
            with self.subTest(numeric=repr(numeric)), tempfile.TemporaryDirectory(dir=ROOT / '.tmp') as temporary:
                receipt = Path(temporary) / 'receipt.json'
                with patch.object(B, 'docker', side_effect=fake_docker), patch.object(B, 'offline', side_effect=[
                    dict(status='offline-image-verified', role='api', sourceCommit='277bd84b02adfa2719cbadf9a448665c9f24b8bd', files=529, runtimeStarted=False), proof]):
                    if type(numeric) is int:
                        result = B.build(self.context, self.sha, receipt)
                        self.assertEqual(result['image'], image['Id'])
                        self.assertFalse(result['deploymentReady'])
                    else:
                        with self.assertRaisesRegex(ValueError, 'IMAGE_SOURCE_PROOF'):
                            B.build(self.context, self.sha, receipt)
                        self.assertFalse(receipt.exists())


if __name__ == '__main__':
    unittest.main()
