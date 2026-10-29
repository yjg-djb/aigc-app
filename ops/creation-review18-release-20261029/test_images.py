"""Offline tests for the creation-review-18 release image build (API only; engine unchanged). Never run on the deployment host."""
import copy
import hashlib
import importlib.util
import io
import json
import os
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


B = load('review18_builder', 'build-images.py')
P = load('review18_prepare', 'prepare-images.py')
# The last commit that changed anything the archive seals (a builder-only fix also re-exports the package).
SEALED = [f'ops/creation-review18-release-20261029/{name}' for name in ('prepare-images.py', 'build-images.py', 'launch-template.py', 'verify-api-image.mjs')]
COMMIT = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', *SEALED], cwd=ROOT).decode().strip()
API_NEW = 'sha256:' + 'a' * 64
DELIVERABLE = ROOT / 'deliverables/creation-review18-release-20261029-images-v1'


class FakeDocker:
    """Answers only the exact calls build() makes; any other call fails the test."""
    def __init__(self, inputs, api_parent_proof=None, agent_parent_proof=None, live=None):
        self.inputs, self.calls, self.built = inputs, [], []
        def base(identifier):
            return dict(Id=identifier, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
        self.parents = {B.API_PARENT: base(B.API_PARENT), B.AGENT_PARENT: base(B.AGENT_PARENT)}
        successor = copy.deepcopy(self.parents[B.API_PARENT]); successor['Id'] = API_NEW; successor['RootFS']['Layers'].append('l2')
        successor['Config']['Labels'] = {**successor['Config']['Labels'], **inputs['api']['labels']}
        self.successors = {API_NEW: successor}
        self.api_parent_proof = api_parent_proof or B.API_PARENT_PROOF
        self.agent_parent_proof = agent_parent_proof or B.AGENT_PARENT_PROOF
        self.live = live or {'api': B.API_PARENT, 'agent': B.AGENT_PARENT}

    def __call__(self, *args, timeout=60):
        self.calls.append(args)
        if args[:3] == ('inspect', '--type', 'container'):
            role = args[-1].rsplit('-', 1)[1]
            return json.dumps(dict(image=self.live[role], running=True, deployment=B.DEPLOYMENT, role=role)).encode()
        if args[:2] == ('image', 'inspect'):
            name = {self.inputs['api']['parentAlias']: B.API_PARENT}.get(args[2], args[2])
            return json.dumps([self.parents.get(name) or self.successors[name]]).encode()
        if args[:2] in (('image', 'ls'), ('image', 'tag')): return b''
        if args[0] == 'build':
            role = Path(args[args.index('--file') + 1]).parent.name; self.built.append(role)
            Path(args[args.index('--iidfile') + 1]).write_text(API_NEW); return b''
        if args[0] == 'run':
            if B.API_PARENT in args and '/app/verify-review17-release-image.mjs' in args: return json.dumps(self.api_parent_proof).encode()
            if B.AGENT_PARENT in args and '/app/verify-creation-review12-agent.py' in args: return json.dumps(self.agent_parent_proof).encode()
            if API_NEW in args and '/app/verify-review18-release-image.mjs' in args:
                api = self.inputs['api']
                return json.dumps(dict(status='review18-api-source-verified', sourceCommit=self.inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
                    serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
                    schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,
                    darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True,
                    modelCards=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True,
                    multiCategoryProcesses=True, presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True, merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, mobileNativeAuth=True,
                    smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)).encode()
        raise AssertionError(args)


class CreationReview13ImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.api_scope, cls.agent_scope = P.assemble(COMMIT)
        cls.inputs = json.loads(cls.files['inputs.json'])

    def setUp(self):
        self.work = Path(tempfile.mkdtemp())
        self.context = self.work / 'context'
        for name, raw in self.files.items():
            path = self.context / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
        self.expected = P.sha(self.files['inputs.json'])
        runtime = dict(directory=str(B.BEFORE), manifestSha256=B.RUNTIME_MANIFEST, templateSha256=B.RUNTIME_TEMPLATE, verifiedFiles=100)
        for patcher in (patch.object(B, 'public_runtime', return_value=runtime), patch.object(B.sys, 'platform', 'linux'),
                        patch.object(B.os, 'geteuid', lambda: 0, create=True), patch.object(B.socket, 'gethostname', return_value='ido-staging-app-01'),
                        # Linux-only on the host; the receipt mode is not under test here.
                        patch.object(B.os, 'fchmod', getattr(B.os, 'fchmod', lambda fd, mode: None), create=True)):
            patcher.start(); self.addCleanup(patcher.stop)

    def run_build(self, docker):
        with patch.object(B, 'docker', docker):
            return B.build(self.context, self.expected, self.work / 'receipt.json')

    def test_scope_is_in_app_sign_in_and_no_engine_file(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']), (['server/auth/mobileNativeGateway.ts', 'server/bootstrap.mjs', 'server/identity/keycloak-native/README.md', 'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeAuthenticationProcessor.java', 'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeFlowPolicy.java', 'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeResource.java', 'server/identity/keycloak-native/src/main/resources/META-INF/services/org.keycloak.authentication.AuthenticatorFactory', 'server/identity/keycloak-native/src/test/java/cn/ido/identity/NativeBoundariesTest.java', 'server/storage/postgres/mobile-sms-challenge-store.ts'], ['server/candidates/mobile-native-auth-runtime.ts', 'server/identity/keycloak-native/src/main/java/cn/ido/identity/NativeSmsFactory.java', 'server/integrations/keycloak-native-accounts.ts']))
        self.assertEqual(self.api_scope['serverFiles'], 591)  # a43d184f3's 588 plus the three added files.
        self.assertEqual(self.inputs['agent'], dict(parentImage=B.AGENT_PARENT, unchanged=True))
        self.assertFalse(any(name.startswith('agent/') for name in self.files))

    def test_runtime_pins_are_the_live_creation_review17_runtime(self):
        # The live runtime is exactly what the previous switch derived and the user observed live (2026-10-20).
        live = load('review17_derive', '../creation-review17-release-20261029/derive-runtime.py')
        observed = json.loads((ROOT / 'ops/creation-review17-release-20261029/observed-switch-live.json').read_text(encoding='utf-8'))
        self.assertEqual(B.BEFORE.as_posix(), live.AFTER)
        self.assertRegex(B.RUNTIME_MANIFEST, '^[a-f0-9]{64}$'); self.assertRegex(B.RUNTIME_TEMPLATE, '^[a-f0-9]{64}$')
        copy = Path(os.environ.get('LIVE_RUNTIME', ROOT / '.claude-tmp/live-runtime-review17'))
        if not (copy / 'ai-deployment-manifest.json').is_file(): self.skipTest('no local copy of the live creation-review-17 runtime')
        self.assertEqual(hashlib.sha256((copy / 'ai-deployment-manifest.json').read_bytes()).hexdigest(), B.RUNTIME_MANIFEST)
        self.assertEqual(hashlib.sha256((copy / 'runtime/linux-runtime-template.json').read_bytes()).hexdigest(), B.RUNTIME_TEMPLATE)
        self.assertEqual((live.AFTER, B.RUNTIME_MANIFEST, B.RUNTIME_TEMPLATE), (observed['runtime']['directory'], observed['runtime']['manifestSha256'], observed['runtime']['templateSha256']))
        self.assertEqual((B.API_PARENT, B.AGENT_PARENT), (live.IMAGE, live.AGENT_IMAGE))
        receipt = json.loads((ROOT / 'ops/creation-review17-release-20261029/observed-image-receipt.json').read_text(encoding='utf-8'))
        self.assertEqual((B.API_PARENT_PROOF, B.AGENT_PARENT_PROOF), (receipt['apiProof'], receipt['agentProof']))
        self.assertEqual((P.API_PARENT_COMMIT, P.API_PARENT_SOURCE), (receipt['sourceCommit'], B.API_PARENT_SOURCE))

    def test_builds_only_the_api_and_proves_the_live_engine_unchanged(self):
        docker = FakeDocker(self.inputs)
        result = self.run_build(docker)
        self.assertEqual(result['status'], 'creation-review18-images-built-not-deployed')
        self.assertEqual((result['apiImage'], result['agentImage'], result['agentUnchanged'], result['imagesBuilt'], result['servicesChanged']),
                         (API_NEW, B.AGENT_PARENT, True, 1, False))
        self.assertEqual(result['agentProof'], B.AGENT_PARENT_PROOF)
        self.assertEqual(docker.built, ['api'])
        self.assertTrue((self.work / 'receipt.json').is_file())
        self.assertFalse(any(call[0] in ('stop', 'rm', 'start', 'restart', 'compose', 'push') for call in docker.calls))

    def test_refuses_a_changed_live_service_or_parent_proof(self):
        other = 'sha256:' + 'c' * 64
        for docker, code in ((FakeDocker(self.inputs, live={'api': B.API_PARENT, 'agent': other}), 'MAINLINE_AI_LIVE_AGENT_CHANGED'),
                             (FakeDocker(self.inputs, live={'api': other, 'agent': B.AGENT_PARENT}), 'MAINLINE_AI_LIVE_API_CHANGED'),
                             (FakeDocker(self.inputs, api_parent_proof={**B.API_PARENT_PROOF, 'multiCategoryProcesses': False}), 'MAINLINE_AI_API_PARENT_PROOF'),
                             (FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'designQualityContext': False}), 'MAINLINE_AI_AGENT_PARENT_PROOF')):
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                self.run_build(docker)
            self.assertFalse(docker.built)
        self.assertFalse((self.work / 'receipt.json').exists())

    def test_refuses_changed_context_and_existing_receipt(self):
        target = 'api/payload/server/candidates/mobile-native-auth-runtime.ts'
        (self.context / target).write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_CONTEXT_CHANGED'):
            self.run_build(FakeDocker(self.inputs))
        (self.context / target).write_bytes(self.files[target])
        (self.work / 'receipt.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_RECEIPT_ALREADY_EXISTS'):
            self.run_build(FakeDocker(self.inputs))

    def test_sealing_refuses_an_engine_change(self):
        real = P.tree
        def changed(commit, prefix):
            value = real(commit, prefix)
            if prefix == P.ENGINE + 'app/' and commit == COMMIT: value = {**value, P.ENGINE + 'app/main.py': b'changed'}
            return value
        with patch.object(P, 'tree', changed), self.assertRaisesRegex(ValueError, 'REVIEW_AGENT_WOULD_CHANGE'):
            P.assemble(COMMIT)

    @unittest.skipUnless(DELIVERABLE.is_dir(), 'package not exported yet')
    def test_exported_archive_matches_the_sealed_context(self):
        packed = (DELIVERABLE / P.FILENAME).read_bytes()
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
            members = {m.name: archive.extractfile(m).read() for m in archive.getmembers()}
        self.assertEqual({n.removeprefix('context/'): b for n, b in members.items() if n.startswith('context/')}, self.files)
        self.assertEqual(members['build-images.py'], (HERE / 'build-images.py').read_bytes())


if __name__ == '__main__':
    unittest.main(verbosity=2)
