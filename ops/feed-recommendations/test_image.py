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


class RecommendationImageTests(unittest.TestCase):
    def test_accepts_only_exact_context_bytes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); raw = b'FROM pinned\n'; (root / 'Dockerfile').write_bytes(raw)
            inputs = dict(format='ido-feed-recommendations-image-inputs-v1', parentImage=B.PARENT, files={'Dockerfile': B.pin(raw)})
            manifest = json.dumps(inputs).encode(); (root / 'inputs.json').write_bytes(manifest)
            self.assertEqual(B.context(root, B.sha(manifest)), inputs)
            (root / 'Dockerfile').write_bytes(b'FROM changed\n')
            with self.assertRaisesRegex(ValueError, 'FEED_RECOMMENDATIONS_CONTEXT_CHANGED'): B.context(root, B.sha(manifest))

    def test_rejects_extra_or_missing_context(self):
        for mode in ('extra', 'missing', 'wrong-pin'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as temp:
                root = Path(temp); (root / 'file').write_bytes(b'a')
                inputs = dict(format='ido-feed-recommendations-image-inputs-v1', parentImage=B.PARENT, files={'file': B.pin(b'a')})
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
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'FEED_RECOMMENDATIONS_IMAGE_CONFIG_CHANGED'):
                B.verify_successor(parent, changed, {'new': 'pin'})
        for layers in (['different', 'patch'], ['old']):
            changed = copy.deepcopy(successor); changed['RootFS']['Layers'] = layers
            with self.assertRaisesRegex(ValueError, 'FEED_RECOMMENDATIONS_PARENT_LAYERS'): B.verify_successor(parent, changed, {'new': 'pin'})
        changed = copy.deepcopy(successor); changed['Config']['Labels']['foreign'] = 'pin'
        with self.assertRaisesRegex(ValueError, 'FEED_RECOMMENDATIONS_IMAGE_LABELS_CHANGED'): B.verify_successor(parent, changed, {'new': 'pin'})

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
                with self.assertRaisesRegex(ValueError, 'FEED_RECOMMENDATIONS_RUNTIME_CHANGED'): B.public_runtime()

    def test_wrong_host_stops_before_any_docker_or_runtime_access(self):
        with patch.object(B.socket, 'gethostname', return_value='not-the-server'), patch.object(B, 'docker') as docker:
            with self.assertRaisesRegex(ValueError, 'FEED_RECOMMENDATIONS_WRONG_HOST'): B.build('x', '0'*64, 'receipt')
            docker.assert_not_called()


class RecommendationOverlayTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec=importlib.util.spec_from_file_location('recommendation_preparer',HERE/'prepare-image.py')
        cls.P=importlib.util.module_from_spec(spec);spec.loader.exec_module(cls.P)
        cls.parent,_=cls.P.parent_source();cls.updated=cls.P.patched_source(cls.parent)

    def test_seven_reviewed_changes_preserve_all_other_live_features(self):
        self.assertEqual({n for n,b in self.updated.items() if self.parent.get(n)!=b},self.P.EXPECTED_PATHS)
        self.assertEqual(sum(n.startswith('server/') for n in self.updated),548)
        for n,b in self.parent.items():
            if n not in self.P.EXPECTED_PATHS:self.assertEqual(self.updated[n],b,n)
        self.assertIn(b'tryOn!.media.resolveModel(userId, modelId)',self.updated['server/candidates/agent-app-resources.ts'])
        self.assertIn(b'CONTENT_RECOMMENDATIONS_ENABLED',self.updated['server/bootstrap.mjs'])

    def test_reapplication_and_changed_context_are_refused(self):
        with self.assertRaises(ValueError):self.P.patched_source(self.updated)
        changed={**self.parent,'server/bootstrap.mjs':b'changed'}
        with self.assertRaises(ValueError):self.P.patched_source(changed)

    def test_parent_matches_the_exact_uploaded_photo_archive(self):
        import tarfile
        with tarfile.open(self.P.ROOT/'deliverables/studio-personal-photo-20261008-v1/studio-personal-photo-server-20261008-v1.tar.gz') as archive:
            for item in archive.getmembers():
                if item.name.startswith('context/payload/'):
                    self.assertEqual(self.parent[item.name[len('context/payload/'):]],archive.extractfile(item).read())
        self.assertEqual(self.P.sha(self.parent['photo-compat-source.json']),self.P.PARENT_MANIFEST)


class UploadLauncherTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec=importlib.util.spec_from_file_location('feed_launcher',HERE/'launch-template.py')
        cls.L=importlib.util.module_from_spec(spec);spec.loader.exec_module(cls.L)

    def archive(self,extra=None):
        import io,tarfile
        output=io.BytesIO()
        with tarfile.open(fileobj=output,mode='w:gz') as tar:
            for name,raw in [('build-image.py',b'pass'),('context/inputs.json',b'{}')]:
                item=tarfile.TarInfo(name);item.size=len(raw);tar.addfile(item,io.BytesIO(raw))
            if extra:tar.addfile(extra)
        return output.getvalue()

    def test_extracts_only_checked_regular_members(self):
        with tempfile.TemporaryDirectory() as temp:
            self.L.unpack(self.archive(),Path(temp));self.assertEqual((Path(temp)/'build-image.py').read_bytes(),b'pass')

    def test_rejects_links_traversal_and_duplicate_entries_before_writing(self):
        import tarfile
        for name,kind in [('../escape',tarfile.REGTYPE),('context/link',tarfile.SYMTYPE),('build-image.py',tarfile.REGTYPE),('/absolute',tarfile.REGTYPE)]:
            item=tarfile.TarInfo(name);item.type=kind;item.linkname='outside'
            with self.subTest(name=name),tempfile.TemporaryDirectory() as temp:
                with self.assertRaises(SystemExit):self.L.unpack(self.archive(item),Path(temp))
                self.assertEqual(list(Path(temp).iterdir()),[])

    def test_launch_template_keeps_background_umask_and_single_attempt(self):
        text=(HERE/'launch-template.py').read_text()
        self.assertIn('--property=UMask=0077',text);self.assertIn('--property=Restart=no',text)
        self.assertIn('folder.mkdir(mode=0o700)',text)
        self.assertIn('os.fchmod(stream.fileno(), 0o600)',(HERE/'build-image.py').read_text())



class ReceiptModeTests(unittest.TestCase):
    def test_real_writer_uses_0600_even_when_systemd_starts_with_022(self):
        import os,stat
        with tempfile.TemporaryDirectory() as temp:
            target=Path(temp)/'receipt.json';previous=os.umask(0o022)
            try:B.write_receipt(target,{'status':'checked'})
            finally:os.umask(previous)
            self.assertEqual(stat.S_IMODE(target.stat().st_mode),0o600)
            self.assertEqual(json.loads(target.read_bytes()),{'status':'checked'})
            with self.assertRaises(FileExistsError):B.write_receipt(target,{'status':'overwritten'})
            self.assertEqual(json.loads(target.read_bytes()),{'status':'checked'})

if __name__=='__main__':unittest.main()
