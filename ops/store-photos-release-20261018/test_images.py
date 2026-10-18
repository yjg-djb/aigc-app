"""Offline tests for the store-photos release image build (API only). Never run on the deployment host."""
import copy
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, HERE / file)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


B = load('photos_builder', 'build-images.py')
P = load('photos_prepare', 'prepare-images.py')
COMMIT = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', 'ops/store-photos-release-20261018/prepare-images.py'], cwd=ROOT).decode().strip()
API_NEW = 'sha256:' + 'a' * 64


class FakeDocker:
    """Answers only the exact calls build() makes; any other call fails the test."""
    def __init__(self, inputs, api_parent_proof=None, live=None):
        self.inputs, self.calls, self.built = inputs, [], []
        base = dict(Id=B.API_PARENT, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
        self.parents = {B.API_PARENT: base, B.AGENT_PARENT: {**base, 'Id': B.AGENT_PARENT}}
        successor = copy.deepcopy(base); successor['Id'] = API_NEW; successor['RootFS']['Layers'].append('l2')
        successor['Config']['Labels'] = {**successor['Config']['Labels'], **inputs['api']['labels']}
        self.successors = {API_NEW: successor}
        self.api_parent_proof = api_parent_proof or B.API_PARENT_PROOF
        self.live = live or {'api': B.API_PARENT, 'agent': B.AGENT_PARENT}

    def __call__(self, *args, timeout=60):
        self.calls.append(args)
        if args[:3] == ('inspect', '--type', 'container'):
            role = args[-1].rsplit('-', 1)[1]
            return json.dumps(dict(image=self.live[role], running=True, deployment=B.DEPLOYMENT, role=role)).encode()
        if args[:2] == ('image', 'inspect'):
            name = B.API_PARENT if args[2] == self.inputs['api']['parentAlias'] else args[2]
            return json.dumps([self.parents.get(name) or self.successors[name]]).encode()
        if args[:2] in (('image', 'ls'), ('image', 'tag')): return b''
        if args[0] == 'build':
            self.built.append(Path(args[args.index('--file') + 1]).parent.name)
            Path(args[args.index('--iidfile') + 1]).write_text(API_NEW); return b''
        if args[0] == 'run':
            if B.API_PARENT in args: return json.dumps(self.api_parent_proof).encode()
            if API_NEW in args:
                api = self.inputs['api']
                return json.dumps(dict(status='photos-api-source-verified', sourceCommit=self.inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
                    serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
                    schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, smsAlertsEnabled=False,
                    agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)).encode()
        raise AssertionError(args)


class StorePhotosImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.api_scope, cls.agent_scope = P.assemble(COMMIT)
        cls.inputs = json.loads(cls.files['inputs.json'])

    def setUp(self):
        self.work = Path(tempfile.mkdtemp()); self.context = self.work / 'context'
        for name, raw in self.files.items():
            path = self.context / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
        self.expected = P.sha(self.files['inputs.json'])
        runtime = dict(directory=str(B.BEFORE), manifestSha256=B.RUNTIME_MANIFEST, templateSha256=B.RUNTIME_TEMPLATE, verifiedFiles=100)
        for patcher in (patch.object(B, 'public_runtime', return_value=runtime), patch.object(B.sys, 'platform', 'linux'),
                        patch.object(B.os, 'geteuid', lambda: 0, create=True), patch.object(B.socket, 'gethostname', return_value='ido-staging-app-01'),
                        patch.object(B.os, 'fchmod', getattr(B.os, 'fchmod', lambda fd, mode: None), create=True)):
            patcher.start(); self.addCleanup(patcher.stop)

    def run_build(self, docker):
        with patch.object(B, 'docker', docker):
            return B.build(self.context, self.expected, self.work / 'receipt.json')

    def test_scope_is_the_photos_overlay_and_no_engine_change(self):
        self.assertIn('server/engines/product-photo-oss-storage.ts', self.api_scope['added'])
        self.assertIn('server/orchestration/product-asset-service.ts', self.api_scope['changed'])
        self.assertEqual(self.api_scope['serverFiles'], 576 + len(self.api_scope['added']))
        self.assertFalse(any('wechat' in name for name in self.api_scope['changed'] + self.api_scope['added']))
        self.assertEqual(self.agent_scope, dict(parentImage=B.AGENT_PARENT, unchanged=True))
        self.assertFalse(any(name.startswith('agent/') for name in self.files))

    def test_builds_only_the_api_and_keeps_the_engine(self):
        docker = FakeDocker(self.inputs)
        result = self.run_build(docker)
        self.assertEqual((result['status'], result['apiImage'], result['agentImage'], result['imagesBuilt']),
                         ('store-photos-images-built-not-deployed', API_NEW, B.AGENT_PARENT, 1))
        self.assertEqual(docker.built, ['api'])
        self.assertFalse(any(call[0] in ('stop', 'rm', 'start', 'restart', 'compose', 'push') for call in docker.calls))

    def test_refuses_a_changed_live_service_or_parent_proof(self):
        for docker, code in ((FakeDocker(self.inputs, live={'api': B.API_PARENT, 'agent': 'sha256:' + 'c' * 64}), 'MAINLINE_AI_LIVE_AGENT_CHANGED'),
                             (FakeDocker(self.inputs, api_parent_proof={**B.API_PARENT_PROOF, 'serverFiles': 575}), 'MAINLINE_AI_API_PARENT_PROOF')):
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                self.run_build(docker)
            self.assertFalse(docker.built)
        self.assertFalse((self.work / 'receipt.json').exists())

    def test_exported_archive_matches_the_sealed_context(self):
        packed = (ROOT / 'deliverables/store-photos-release-20261018-images-v1' / P.FILENAME).read_bytes()
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
            members = {m.name: archive.extractfile(m).read() for m in archive.getmembers()}
        self.assertEqual({n.removeprefix('context/'): b for n, b in members.items() if n.startswith('context/')}, self.files)
        self.assertEqual(members['build-images.py'], (HERE / 'build-images.py').read_bytes())


if __name__ == '__main__':
    unittest.main(verbosity=2)
