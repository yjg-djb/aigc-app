import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('checkout_builder', HERE / 'build-image.py')
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)


class CheckoutImageTests(unittest.TestCase):
    def test_accepts_only_exact_context_bytes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp); raw = b'FROM pinned\n'; (root / 'Dockerfile').write_bytes(raw)
            inputs = dict(format='ido-checkout-image-inputs-v1', parentImage=B.PARENT, files={'Dockerfile': B.pin(raw)})
            manifest = json.dumps(inputs).encode(); (root / 'inputs.json').write_bytes(manifest)
            self.assertEqual(B.context(root, B.sha(manifest)), inputs)
            (root / 'Dockerfile').write_bytes(b'FROM changed\n')
            with self.assertRaisesRegex(ValueError, 'CHECKOUT_CONTEXT_CHANGED'): B.context(root, B.sha(manifest))

    def test_rejects_extra_or_missing_context(self):
        for mode in ('extra', 'missing', 'wrong-pin'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as temp:
                root = Path(temp); (root / 'file').write_bytes(b'a')
                inputs = dict(format='ido-checkout-image-inputs-v1', parentImage=B.PARENT, files={'file': B.pin(b'a')})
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
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, 'CHECKOUT_IMAGE_CONFIG_CHANGED'):
                B.verify_successor(parent, changed, {'new': 'pin'})
        for layers in (['different', 'patch'], ['old']):
            changed = copy.deepcopy(successor); changed['RootFS']['Layers'] = layers
            with self.assertRaisesRegex(ValueError, 'CHECKOUT_PARENT_LAYERS'): B.verify_successor(parent, changed, {'new': 'pin'})
        changed = copy.deepcopy(successor); changed['Config']['Labels']['foreign'] = 'pin'
        with self.assertRaisesRegex(ValueError, 'CHECKOUT_IMAGE_LABELS_CHANGED'): B.verify_successor(parent, changed, {'new': 'pin'})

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
            with patch.object(B, 'BEFORE', root):
                self.assertEqual(B.public_runtime()['verifiedFiles'], 1)
                (root/'runtime/linux-runtime-template.json').write_bytes(b'{}')
                with self.assertRaisesRegex(ValueError, 'CHECKOUT_RUNTIME_CHANGED'): B.public_runtime()

    def test_wrong_host_stops_before_any_docker_or_runtime_access(self):
        with patch.object(B.socket, 'gethostname', return_value='not-the-server'), patch.object(B, 'docker') as docker:
            with self.assertRaisesRegex(ValueError, 'CHECKOUT_WRONG_HOST'): B.build('x', '0'*64, 'receipt')
            docker.assert_not_called()


class CheckoutOverlayRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec = importlib.util.spec_from_file_location('checkout_preparer', HERE / 'prepare-image.py')
        cls.P = importlib.util.module_from_spec(spec); spec.loader.exec_module(cls.P)
        cls.previous, _ = cls.P.base_source()

    def test_scoped_overlay_preserves_deployed_refund_and_fulfillment_behavior(self):
        patches = self.P.scoped_patches(self.previous)
        bootstrap = patches['server/bootstrap.mjs'].decode()
        self.assertNotIn('refund-item-allocation', bootstrap)
        self.assertNotIn('alipayRuntime?.refundActions', bootstrap)
        self.assertIn('COMMERCE_CHECKOUT_CAPABILITIES', bootstrap)
        repository = patches['server/storage/postgres/commerce-repository.ts'].decode()
        old = self.previous['payload/server/storage/postgres/commerce-repository.ts'].decode()
        for name in ('transitionAdmin', 'transitionMerchant'):
            # The original compressed method remains byte-identical; unrelated
            # newer refund/fulfillment work must not enter this deployment.
            start = old.index('  ' + name + '(')
            end = old.index('\n  ', start + 1)
            self.assertIn(old[start:end], repository)
        self.assertIn('if(isDirectCheckout(input))return;', repository)
        self.assertNotIn('rollupOrderFulfillments', patches['server/context/commerce.ts'].decode())

    def test_ambiguous_or_changed_parent_context_is_rejected(self):
        for value in (b'import changed from "elsewhere";\n', self.previous['payload/server/bootstrap.mjs'] * 2):
            changed = {**self.previous, 'payload/server/bootstrap.mjs': value}
            with self.assertRaisesRegex(ValueError, 'CHECKOUT_PATCH_CONTEXT_CHANGED'):
                self.P.scoped_patches(changed)

    def test_import_failure_regression_is_present_in_failed_delivery(self):
        failed = self.P.blob('b2bd23b63d8a61b353dfb7c90852cec405f25181', 'server/bootstrap.mjs')
        self.assertIn(b'./api/routes/refund-item-allocation-routes.ts', failed)
        self.assertNotIn('payload/server/api/routes/refund-item-allocation-routes.ts', self.previous)


if __name__ == '__main__': unittest.main()
