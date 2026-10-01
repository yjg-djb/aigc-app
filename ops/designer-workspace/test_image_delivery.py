"""Offline delivery boundary tests; no Docker daemon, DB, network or providers."""
import contextlib
import copy
import importlib.util
import io
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('-', '_'), HERE / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


P = load('prepare-delivery')
B = load('offline-build')
TOOLS = {'ops/designer-workspace/' + name for name in
         ('offline-build.py', 'verify-api-extra.mjs', 'build-launcher.py')}


def fixture():
    original = P.blob
    with patch.object(P, 'blob', side_effect=lambda commit, name:
                      (ROOT / name).read_bytes() if name in TOOLS else original(commit, name)):
        return P.package('f' * 40)


def write(root, files):
    for name, raw in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)


def proof(role='api', new=True):
    return {'status': 'offline-image-verified', 'role': role, 'sourceCommit': B.PARENTS[role][2 if new else 1],
        'files': (522 if new else 511) if role == 'api' else 143, 'schemaChecksum': B.GENERATION,
        'workspaceSchemaChecksum': B.WORKSPACE, 'workspaceOperatorVerified': True,
        'runtimeStarted': False, 'paidCalls': 0, 'databaseWrites': 0}


class DeliveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files = fixture()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='workspace-delivery-test-', dir=ROOT / '.tmp')
        self.path = Path(self.temp.name)
        self.assertEqual(self.path.resolve().parent, (ROOT / '.tmp').resolve())
        self.addCleanup(self.temp.cleanup)
        self.source = self.path / 'source'
        write(self.source, self.files)
        self.digest = P.pin(self.files['delivery.json'])['sha256']
        self.delivery = B.verify_delivery(self.source, self.digest)

    def test_exact_two_sources_and_schema_operator(self):
        self.assertEqual(self.delivery['roles']['api']['productionChanges'], 27)
        self.assertEqual(self.delivery['roles']['agent']['productionChanges'], 1)
        self.assertIn('api/ops/designer-workspace/schema-operation.mjs', self.files)
        for role in B.PARENTS:
            self.assertNotIn(b'install', self.files[role + '/Dockerfile'])
            self.assertIn(b'RUN ', self.files[role + '/Dockerfile'])
        self.assertEqual(P.archive(self.files), P.archive(dict(reversed(list(self.files.items())))))

    def test_payload_tamper_rejected_before_docker(self):
        (self.source / 'api/server/bootstrap.mjs').write_bytes(b'changed')
        with patch.object(B, 'docker', side_effect=AssertionError('must not call Docker')), \
                self.assertRaisesRegex(ValueError, 'DELIVERY_FILE_DIGEST'):
            B.verify_delivery(self.source, self.digest)

    def test_extra_file_rejected(self):
        (self.source / 'unexpected.txt').write_text('unexpected')
        with self.assertRaisesRegex(ValueError, 'DELIVERY_FILES'):
            B.verify_delivery(self.source, self.digest)

    def test_wrong_manifest_digest_rejected(self):
        with self.assertRaisesRegex(ValueError, 'DELIVERY_DIGEST'):
            B.verify_delivery(self.source, '0' * 64)

    def test_original_parent_patches_preserved(self):
        for role, spec in P.SPECS.items():
            old = json.loads((ROOT / spec[3] / 'designer-flow-source.json').read_bytes())
            new = json.loads(self.files[role + '/designer-flow-source.json'])
            self.assertEqual(new['baseImage'], old['baseImage'])
            for name, digest in old['patches'].items():
                if role + '/' + name not in self.files:
                    self.assertEqual(new['patches'][name], digest)

    def test_agent_verifier_preserved(self):
        self.assertEqual(P.pin(self.files['agent/verify-agent.py'])['sha256'],
                         '98ba6ac1e47cdf7a5dbb8d2c6e21d8a401d46f8ac4c78d777dee603662784dba')

    def test_workspace_proof_missing_rejected(self):
        value = proof()
        value['workspaceOperatorVerified'] = False
        with patch.object(B, 'docker', return_value=subprocess.CompletedProcess([], 0, json.dumps(value))), \
                self.assertRaisesRegex(ValueError, 'WORKSPACE_SCHEMA'):
            B.proof('api', 'test', B.PARENTS['api'][2], True)

    def test_wrong_source_proof_rejected(self):
        with patch.object(B, 'docker', return_value=subprocess.CompletedProcess([], 0, json.dumps(proof()))), \
                self.assertRaisesRegex(ValueError, 'IMAGE_PROOF'):
            B.proof('api', 'test', '0' * 40, True)

    def test_previous_attempt_refused(self):
        (self.path / 'api-build.iid').write_text('preserve me')
        with patch.object(B, 'inspect', side_effect=AssertionError('no image read before refusal')), \
                self.assertRaisesRegex(ValueError, 'BUILD_ALREADY_ATTEMPTED'):
            B.build(self.source, self.delivery, 'api')

    def run_build(self, mutation=None):
        parent_id = B.PARENTS['api'][0]
        new_id = 'sha256:' + 'a' * 64
        parent = {'Id': parent_id, 'RootFS': {'Layers': ['old']}, 'Config': {'User': '1000:1000', 'Env': []}}
        child = copy.deepcopy(parent)
        child['Id'] = new_id
        child['RootFS']['Layers'].append('new')
        if mutation == 'layers':
            child['RootFS']['Layers'] = ['wrong']
        if mutation == 'config':
            child['Config']['Env'] = ['CHANGED=yes']
        def command(args, **kwargs):
            if args[:2] == ['image', 'inspect']:
                return subprocess.CompletedProcess(args, 1, '')
            self.assertEqual(args[:2], ['image', 'tag'])
            return subprocess.CompletedProcess(args, 0, '')
        def build_run(args, **kwargs):
            self.assertIn('--network=none', args)
            self.assertIn('--pull=false', args)
            self.assertNotIn('stop', args)
            self.assertNotIn('restart', args)
            Path(args[args.index('--iidfile') + 1]).write_text(new_id)
            return subprocess.CompletedProcess(args, 0)
        with patch.object(B, 'inspect', side_effect=[parent, child]), patch.object(B, 'docker', side_effect=command), \
                patch.object(B, 'proof', side_effect=lambda role, image, source, new: proof(role, new)), \
                patch.object(B.subprocess, 'run', side_effect=build_run), contextlib.redirect_stdout(io.StringIO()):
            return B.build(self.source, self.delivery, 'api')

    def test_build_receipt_requires_verified_parent_and_child(self):
        result = self.run_build()
        self.assertFalse(result['runtimeSwitched'])
        self.assertEqual(result['mobileBuilds'], 0)
        self.assertTrue((self.path / 'api-build-receipt.json').is_file())

    def test_wrong_layers_rejected_without_success_receipt(self):
        with self.assertRaisesRegex(ValueError, 'IMAGE_PARENT_LAYERS'):
            self.run_build('layers')
        self.assertFalse((self.path / 'api-build-receipt.json').exists())

    def test_changed_runtime_config_rejected_without_success_receipt(self):
        with self.assertRaisesRegex(ValueError, 'IMAGE_RUNTIME_CONFIG'):
            self.run_build('config')
        self.assertFalse((self.path / 'api-build-receipt.json').exists())


if __name__ == '__main__':
    unittest.main()
