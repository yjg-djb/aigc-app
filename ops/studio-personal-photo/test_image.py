import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('materials_builder', HERE / 'build-image.py')
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)


class PhotoCompatImageTests(unittest.TestCase):
    def test_accepts_only_exact_context_bytes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); raw = b'FROM pinned\n'; (root / 'Dockerfile').write_bytes(raw)
            inputs = dict(format='ido-photo-compat-image-inputs-v1', parentImage=B.PARENT, files={'Dockerfile': B.pin(raw)})
            manifest = json.dumps(inputs).encode(); (root / 'inputs.json').write_bytes(manifest)
            self.assertEqual(B.context(root, B.sha(manifest)), inputs)
            (root / 'Dockerfile').write_bytes(b'FROM changed\n')
            with self.assertRaisesRegex(ValueError, 'PHOTO_COMPAT_CONTEXT_CHANGED'): B.context(root, B.sha(manifest))

    def test_rejects_extra_or_missing_context(self):
        for mode in ('extra', 'missing', 'wrong-pin'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as temp:
                root = Path(temp); (root / 'file').write_bytes(b'a')
                inputs = dict(format='ido-photo-compat-image-inputs-v1', parentImage=B.PARENT, files={'file': B.pin(b'a')})
                raw = json.dumps(inputs).encode(); (root / 'inputs.json').write_bytes(raw)
                if mode == 'extra': (root / 'extra').write_bytes(b'b')
                if mode == 'missing': (root / 'file').unlink()
                with self.assertRaises(ValueError): B.context(root, '0'*64 if mode == 'wrong-pin' else B.sha(raw))

    def test_image_preserves_parent_layers_configuration_and_labels(self):
        parent = dict(Os='linux', Architecture='amd64', RootFS=dict(Layers=['old']), Config=dict(User='1000:1000', Env=['PUBLIC=1'], Labels={'old': 'pin'}))
        successor = copy.deepcopy(parent); successor['RootFS']['Layers'].append('patch'); successor['Config']['Labels']['new'] = 'pin'
        B.verify_successor(parent, successor, {'new': 'pin'})
        for field in B.CONFIG_KEYS:
            changed = copy.deepcopy(successor); changed['Config'][field] = 'changed'
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'PHOTO_COMPAT_IMAGE_CONFIG_CHANGED'):
                B.verify_successor(parent, changed, {'new': 'pin'})
        for layers in (['different', 'patch'], ['old']):
            changed = copy.deepcopy(successor); changed['RootFS']['Layers'] = layers
            with self.assertRaisesRegex(ValueError, 'PHOTO_COMPAT_PARENT_LAYERS'): B.verify_successor(parent, changed, {'new': 'pin'})
        changed = copy.deepcopy(successor); changed['Config']['Labels']['foreign'] = 'pin'
        with self.assertRaisesRegex(ValueError, 'PHOTO_COMPAT_IMAGE_LABELS_CHANGED'): B.verify_successor(parent, changed, {'new': 'pin'})

    def test_offline_verification_cannot_access_network_or_live_storage(self):
        with patch.object(B, 'docker', return_value=b'{}') as call:
            B.offline('sha256:' + '0'*64, '/app/verify-checkout-image.mjs', '0'*64)
            args = call.call_args.args
            self.assertIn('--network=none', args); self.assertIn('--read-only', args)
            self.assertNotIn('--mount', args); self.assertNotIn('-v', args); self.assertNotIn('-e', args)

    def test_runtime_inventory_binds_all_public_assets_before_docker_build(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); (root/'runtime').mkdir()
            template = json.dumps({'compose': {'services': {'api': {'image': B.PARENT}}}}).encode()
            (root/'runtime/linux-runtime-template.json').write_bytes(template)
            manifest = dict(destination=str(root), executionId=B.DEPLOYMENT, newTemplateSha256=B.sha(template), files={'runtime/linux-runtime-template.json': B.pin(template)})
            (root/'ai-deployment-manifest.json').write_text(json.dumps(manifest))
            with patch.object(B, 'BEFORE', root), patch.object(B, 'RUNTIME_MANIFEST', B.sha((root/'ai-deployment-manifest.json').read_bytes())):
                self.assertEqual(B.public_runtime()['verifiedFiles'], 1)
                (root/'runtime/linux-runtime-template.json').write_bytes(b'{}')
                with self.assertRaisesRegex(ValueError, 'PHOTO_COMPAT_RUNTIME_CHANGED'): B.public_runtime()

    def test_wrong_host_stops_before_any_docker_or_runtime_access(self):
        with patch.object(B.socket, 'gethostname', return_value='not-the-server'), patch.object(B, 'docker') as docker:
            with self.assertRaisesRegex(ValueError, 'PHOTO_COMPAT_WRONG_HOST'): B.build('x', '0'*64, 'receipt')
            docker.assert_not_called()


class PhotoCompatOverlayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec=importlib.util.spec_from_file_location('photo_preparer',HERE/'prepare-image.py')
        cls.P=importlib.util.module_from_spec(spec);spec.loader.exec_module(cls.P)
        cls.parent,_=cls.P.parent_source()
        cls.updated=cls.P.patched_source(cls.parent)

    def test_exactly_one_line_changes_all_other_server_bytes_preserved(self):
        changed={n for n,b in self.updated.items() if self.parent.get(n)!=b}
        self.assertEqual(changed,self.P.EXPECTED_PATHS)
        self.assertEqual(sum(n.startswith('server/') for n in self.updated),545)
        for n,b in self.parent.items():
            if n not in changed:self.assertEqual(self.updated[n],b,n)
        old=self.parent[self.P.PATCH].splitlines()
        new=self.updated[self.P.PATCH].splitlines()
        self.assertEqual(len(old),len(new))
        self.assertEqual(sum(a!=b for a,b in zip(old,new)),1)
        self.assertIn(b'tryOn!.media.resolveModel(userId, modelId)',self.updated[self.P.PATCH])

    def test_patch_refuses_drift_duplicate_and_reapplication(self):
        for bad in [b'changed',self.parent[self.P.PATCH]*2,self.updated[self.P.PATCH]]:
            with self.assertRaisesRegex(ValueError,'PHOTO_COMPAT_PATCH_CONTEXT_CHANGED'):
                self.P.patched_source({**self.parent,self.P.PATCH:bad})

    def test_parent_matches_the_delivered_archive_not_current_worktree(self):
        import tarfile
        path=self.P.ROOT/'deliverables/publication-materials-20261008-v1/publication-materials-server-20261008-v1.tar.gz'
        with tarfile.open(path) as archive:
            for member in archive.getmembers():
                if member.name.startswith('context/payload/'):
                    self.assertEqual(self.parent[member.name[len('context/payload/'):]],archive.extractfile(member).read(),member.name)
        self.assertEqual(self.P.sha(self.parent['materials-source.json']),self.P.PARENT_MANIFEST)


if __name__=='__main__':unittest.main()
