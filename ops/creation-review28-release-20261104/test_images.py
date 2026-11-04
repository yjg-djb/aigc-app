"""Offline tests for the creation-review-28 release image build (API only; engine unchanged). Never run on the deployment host."""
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


B = load('review28_builder', 'build-images.py')
P = load('review28_prepare', 'prepare-images.py')
# The last commit that changed anything the archive seals (a builder-only fix also re-exports the package).
SEALED = [f'ops/creation-review28-release-20261104/{name}' for name in ('prepare-images.py', 'build-images.py', 'launch-template.py', 'verify-api-image.mjs', 'verify-auth-hardening.mjs')]
COMMIT = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', *SEALED], cwd=ROOT).decode().strip()
API_NEW = 'sha256:' + 'a' * 64
DELIVERABLE = ROOT / 'deliverables/creation-review28-release-20261104-images-v1'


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
            if B.API_PARENT in args and '/app/verify-review27-release-image.mjs' in args: return json.dumps(self.api_parent_proof).encode()
            if B.AGENT_PARENT in args and '/app/verify-creation-review12-agent.py' in args: return json.dumps(self.agent_parent_proof).encode()
            if API_NEW in args and '/app/verify-review28-release-image.mjs' in args:
                api = self.inputs['api']
                return json.dumps(dict(status='review28-api-source-verified', sourceCommit=self.inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
                    serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
                    schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,
                    darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True,
                    modelCards=True, accountDeletion=True, cleanupSettles=True, legacyPhoneBinding=True, internalAccountsUrl=True, deletionAvailability=True, recentSignIn=True, historyAndLinks=True, followingAndStoreOrder=True, crowdfunding=True, designStyles=True, deviationDelivery=True, userColoursKept=True, typesetText=True, designDirections=True, viewingHistory=True,
                    multiCategoryProcesses=True, presentationStores=True, orderListBuckets=True, variantNames=True, avatarMaterials=True, merchantOrderVariants=True, storeDashboardTodos=True, merchantProductSearch=True, storeLogoUploads=True, afterSaleReasonFilter=True, platformBackOffice=True, storePasswordSignIn=True, mobileNativeAuth=True, phoneDisplayProtected=True, authRetentionLifecycle=True,
                    smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)).encode()
        raise AssertionError(args)


class CreationReview19ImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, cls.api_scope, cls.agent_scope = P.assemble(COMMIT)
        cls.inputs = json.loads(cls.files['inputs.json'])

    def setUp(self):
        self.work = Path(tempfile.mkdtemp())
        import shutil
        self.addCleanup(shutil.rmtree, self.work)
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

    def test_reviewed_scope_and_parent_pins(self):
        receipt = json.loads((ROOT / 'ops/creation-review27-release-20261104/observed-image-receipt.json').read_text(encoding='utf-8'))
        live = json.loads((ROOT / 'ops/creation-review27-release-20261104/observed-switch-live.json').read_text(encoding='utf-8'))
        self.assertEqual((B.API_PARENT, B.API_PARENT_PROOF, B.AGENT_PARENT_PROOF), (receipt['apiImage'], receipt['apiProof'], receipt['agentProof']))
        self.assertEqual((B.BEFORE.as_posix(), B.RUNTIME_MANIFEST, B.RUNTIME_TEMPLATE), (live['runtime']['directory'], live['runtime']['manifestSha256'], live['runtime']['templateSha256']))
        self.assertEqual((len(self.api_scope['changed']), len(self.api_scope['added']), self.api_scope['serverFiles']), (4, 6, 604))
        self.assertFalse(any('wechatpay' in name.lower() for name in self.api_scope['changed'] + self.api_scope['added']))
        self.assertEqual(self.inputs['agent'], dict(parentImage=B.AGENT_PARENT, unchanged=True))
        self.assertFalse(any(name.startswith('agent/') for name in self.files))

    def test_refuses_unreviewed_server_tree(self):
        original = P.git
        def changed(*args):
            if args[0] == 'rev-parse' and args[-1].endswith(':server'): return b'0' * 40
            return original(*args)
        with patch.object(P, 'git', changed), self.assertRaisesRegex(ValueError, 'REVIEW_UNREVIEWED_SERVER_TREE'):
            P.api_context(COMMIT)

    def test_builds_only_the_api_and_proves_the_live_engine_unchanged(self):
        docker = FakeDocker(self.inputs)
        result = self.run_build(docker)
        self.assertEqual(result['status'], 'creation-review28-images-built-not-deployed')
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

    def test_overlay_is_one_copy_layer(self):
        # The live parent is near overlayfs' mount-option limit: the whole payload is one layer, plus the verifying RUN.
        dockerfile = self.files['api/Dockerfile'].decode()
        self.assertEqual(dockerfile.count('COPY '), 1); self.assertIn('COPY --chown=1000:1000 payload/ /app/\n', dockerfile)
        self.assertEqual(dockerfile.count('RUN '), 1)

    def test_refuses_changed_context_and_existing_receipt(self):
        target = 'api/payload/server/storage/postgres/crowdfunding-repository.ts'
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

    def test_exported_archive_matches_the_sealed_context(self):
        output = self.work / 'export'
        report = P.export(COMMIT, output)
        self.assertEqual(P.export(COMMIT, output), report)
        packed = (output / P.FILENAME).read_bytes()
        self.assertEqual(P.sha(packed), report['archiveSha256'])
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
            members = {m.name: archive.extractfile(m).read() for m in archive.getmembers()}
        self.assertEqual({n.removeprefix('context/'): b for n, b in members.items() if n.startswith('context/')}, self.files)
        self.assertEqual(members['build-images.py'], (HERE / 'build-images.py').read_bytes())

    def test_batch_tree_reads_exact_committed_bytes(self):
        entries = P.tree(COMMIT, 'server/')
        for name in ('server/bootstrap.mjs', 'server/engines/identity-provider.ts', 'server/orchestration/mobile-auth-retention-worker.ts'):
            self.assertEqual(entries[name], P.git('show', COMMIT + ':' + name))

    def test_refuses_service_stopped_during_build(self):
        docker = FakeDocker(self.inputs)
        def stopped(*args, **kwargs):
            raw = docker(*args, **kwargs)
            if docker.built and args[:3] == ('inspect', '--type', 'container'):
                row = json.loads(raw); row['running'] = False; return json.dumps(row).encode()
            return raw
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_LIVE_IMAGE_CHANGED_DURING_BUILD'):
            self.run_build(stopped)
        self.assertFalse((self.work / 'receipt.json').exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
