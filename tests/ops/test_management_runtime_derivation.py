"""Opt-in integration checks against the verified restartable public delivery."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
module_spec = importlib.util.spec_from_file_location('derive_management', ROOT / 'ops/management/derive-runtime.py')
derive = importlib.util.module_from_spec(module_spec)
module_spec.loader.exec_module(derive)


@unittest.skipUnless(os.environ.get('MANAGEMENT_RUNTIME_DERIVATION_TEST') == 'local-verified-v3', 'explicit local delivery required')
class RuntimeDerivationTests(unittest.TestCase):
    def setUp(self):
        self.root = ROOT / '.tmp/management-check'
        self.baseline = self.root / 'runtime-restartable-20260913-v1'
        self.read = lambda name: (self.baseline / name).read_bytes()
        web = self.root / 'web-2be0b42c5'
        self.options = {'api_image': json.loads((self.root / 'management-api-archive.json').read_bytes()),
            'source_commit': '18d9f6852b599e57820dc44dcb0836362f8d1442',
            'identity': json.loads((self.root / 'identity-2be0b42c5/review.json').read_bytes()),
            'web_files': {str(p.relative_to(web)).replace('\\', '/'): p.read_bytes() for p in web.rglob('*') if p.is_file()},
            'edge': (self.root / 'edge-2be0b42c5/remote-edge.mjs').read_bytes(),
            'edge_descriptor': json.loads((self.root / 'edge-2be0b42c5/management-edge-manifest.json').read_bytes())}

    def test_preserves_app_identity_payment_agent_and_data_ownership(self):
        result = derive.derive(self.read, **self.options)
        before = json.loads(self.read(derive.TEMPLATE))
        after = json.loads(result[derive.TEMPLATE])
        normalized = json.loads(derive.canonical(after).replace(derive.AFTER.encode(), derive.BEFORE.encode()))
        for key in ['realm', 'credentials', 'volumes', 'networks']:
            self.assertEqual(before[key], normalized[key])
        for role in ['agent', 'app-db', 'identity-db']:
            self.assertEqual(before['compose']['services'][role], normalized['compose']['services'][role])
        old_api, new_api = before['compose']['services']['api'], normalized['compose']['services']['api']
        self.assertEqual(old_api['volumes'], new_api['volumes'])
        for key, value in old_api['environment'].items():
            if key not in ['APP_RELEASE_SHA', 'APP_SCHEMA_VERSION']:
                self.assertEqual(value, new_api['environment'][key])
        self.assertEqual(new_api['environment']['APP_SCHEMA_VERSION'], derive.TARGET_SCHEMA)
        self.assertEqual(len(after['compose']['services']['identity']['volumes']), len(before['compose']['services']['identity']['volumes']) + 2)
        self.assertEqual(len(after['compose']['services']['edge']['volumes']), len(before['compose']['services']['edge']['volumes']) + 1)
        self.assertEqual(len(after['launchers']), len(before['launchers']) + 2)
        self.assertEqual(result[f'release/{derive.ID}/ido-candidate-{derive.ID}-realm.json'], self.read(f'release/{derive.ID}/ido-candidate-{derive.ID}-realm.json'))
        manifest = json.loads(result['ai-deployment-manifest.json'])
        for name, expected in manifest['files'].items():
            self.assertEqual(derive.spec(result[name]), expected)
        self.assertFalse(manifest['managementIntegration']['deploymentReady'])
        self.assertIn(derive.sha(result['ai-deployment-manifest.json']).encode(), result['deploy.py'])

    def test_fails_closed_on_changed_live_source(self):
        for selected in ['ai-deployment-manifest.json', 'deploy.py', derive.TEMPLATE]:
            with self.subTest(selected=selected), self.assertRaises(ValueError):
                derive.derive(lambda name: self.read(name) + (b' ' if name == selected else b''), **self.options)

    def test_rejects_identity_reuse_and_account_import_in_public_package(self):
        for mutation in ['issuer', 'consumer', 'users']:
            options = copy.deepcopy(self.options)
            if mutation == 'issuer':
                options['identity']['apiEnvironment']['PLATFORM_OIDC_ISSUER_URL'] = options['identity']['consumerIssuer']
            elif mutation == 'consumer':
                options['identity']['consumerIssuer'] = 'https://wrong.invalid'
            else:
                options['identity']['realms'][0]['users'] = [{'username': 'unexpected'}]
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                derive.derive(self.read, **options)

    def test_rejects_corrupt_or_unlisted_web_and_edge(self):
        for mutation in ['edge', 'manifest', 'extra']:
            options = copy.deepcopy(self.options)
            if mutation == 'edge':
                options['edge'] += b' '
            elif mutation == 'manifest':
                options['web_files']['management-web-manifest.json'] += b' '
            else:
                options['web_files']['.env'] = b'forbidden'
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                derive.derive(self.read, **options)


if __name__ == '__main__':
    unittest.main()
