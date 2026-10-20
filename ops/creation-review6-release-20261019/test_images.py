"""Offline tests for the creation-review-6 release image build (API + engine). Never run on the deployment host."""
import copy
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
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


B = load('review6_builder', 'build-images.py')
P = load('review6_prepare', 'prepare-images.py')
# The last commit that changed anything the archive seals (a builder-only fix also re-exports the package).
SEALED = [f'ops/creation-review6-release-20261019/{name}' for name in
          ('prepare-images.py', 'build-images.py', 'launch-template.py', 'verify-agent-overlay.py', 'verify-api-image.mjs')]
COMMIT = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', *SEALED], cwd=ROOT).decode().strip()
API_NEW, AGENT_NEW = 'sha256:' + 'a' * 64, 'sha256:' + 'b' * 64
DELIVERABLE = ROOT / 'deliverables/creation-review6-release-20261019-images-v3'


class FakeDocker:
    """Answers only the exact calls build() makes; any other call fails the test."""
    def __init__(self, inputs, api_parent_proof=None, agent_parent_proof=None, live=None):
        self.inputs, self.calls, self.built = inputs, [], []
        def base(identifier):
            return dict(Id=identifier, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
        self.parents = {B.API_PARENT: base(B.API_PARENT), B.AGENT_PARENT: base(B.AGENT_PARENT)}
        self.successors = {}
        for identifier, parent, role in ((API_NEW, B.API_PARENT, 'api'), (AGENT_NEW, B.AGENT_PARENT, 'agent')):
            successor = copy.deepcopy(self.parents[parent]); successor['Id'] = identifier; successor['RootFS']['Layers'].append('l2')
            successor['Config']['Labels'] = {**successor['Config']['Labels'], **inputs[role]['labels']}; self.successors[identifier] = successor
        self.api_parent_proof = api_parent_proof or B.API_PARENT_PROOF
        self.agent_parent_proof = agent_parent_proof or B.AGENT_PARENT_PROOF
        self.live = live or {'api': B.API_PARENT, 'agent': B.AGENT_PARENT}

    def __call__(self, *args, timeout=60):
        self.calls.append(args)
        if args[:3] == ('inspect', '--type', 'container'):
            role = args[-1].rsplit('-', 1)[1]
            return json.dumps(dict(image=self.live[role], running=True, deployment=B.DEPLOYMENT, role=role)).encode()
        if args[:2] == ('image', 'inspect'):
            name = {self.inputs['api']['parentAlias']: B.API_PARENT, self.inputs['agent']['parentAlias']: B.AGENT_PARENT}.get(args[2], args[2])
            return json.dumps([self.parents.get(name) or self.successors[name]]).encode()
        if args[:2] in (('image', 'ls'), ('image', 'tag')): return b''
        if args[0] == 'build':
            role = Path(args[args.index('--file') + 1]).parent.name; self.built.append(role)
            Path(args[args.index('--iidfile') + 1]).write_text(API_NEW if role == 'api' else AGENT_NEW); return b''
        if args[0] == 'run':
            if B.API_PARENT in args and '/app/verify-review5-release-image.mjs' in args: return json.dumps(self.api_parent_proof).encode()
            if B.AGENT_PARENT in args and '/app/verify-creation-review5-agent.py' in args: return json.dumps(self.agent_parent_proof).encode()
            if AGENT_NEW in args and '/app/verify-creation-review6-agent.py' in args:
                return json.dumps(dict(sourceCommit=self.inputs['sourceCommit'], **B.AGENT_PROOF_KEYS)).encode()
            if API_NEW in args and '/app/verify-review6-release-image.mjs' in args:
                api = self.inputs['api']
                return json.dumps(dict(status='review6-api-source-verified', sourceCommit=self.inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
                    serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
                    schemaHead='0138_designer_order_intents', manufacturingBoundary=True, designZones=True, storePhotos=True, artworkStyleByProcess=True,
                    darkMotifOnWhite=True, aiWorkerNotGating=True, passCausesLogged=True, designerPosition=True, designerSizeLimits=True, unlicensedCharactersDeclined=True, modelCards=True, smsAlertsEnabled=False, agentImageValidation='disabled', schemaChanges=0, databaseWrites=0, paymentCalled=False)).encode()
        raise AssertionError(args)


class CreationReview6ImageTests(unittest.TestCase):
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

    def test_scope_is_the_reviewed_overlay(self):
        self.assertEqual((self.api_scope['changed'], self.api_scope['added']),
                         (['server/api/routes/agent-app-media-routes.ts', 'server/candidates/agent-app-resources.ts', 'server/context/agent-app-media.ts',
                           'server/context/manufacturing-constraints.ts', 'server/engines/designer-guide-prompt.ts', 'server/orchestration/agent-app-media-service.ts',
                           'server/storage/postgres/designer-session-repository.ts'], ['server/integrations/creative-agent-image-thumbnailer.ts']))
        self.assertEqual(self.api_scope['serverFiles'], 578)  # 44868401 tree size plus the thumbnail client.
        files = self.agent_scope['files']
        self.assertEqual(sorted(files), sorted(P.REPLACED))
        self.assertTrue(all(len(pins['parent']) == 2 and pins['successor'] not in pins['parent'] for pins in files.values()))
        docker = self.files['agent/Dockerfile'].decode()
        # The parent check runs before any engine file is replaced.
        self.assertLess(docker.index('verify-creation-review6-agent.py parent'), docker.index('COPY --chown=1000:1000 payload/app/'))

    def test_runtime_pins_are_the_live_creation_review5_runtime(self):
        # The live runtime is exactly what the previous switch derived and the user observed live (2026-10-19).
        live = load('review5_derive', '../creation-review5-release-20261019/derive-runtime.py')
        observed = json.loads((ROOT / 'ops/creation-review5-release-20261019/observed-switch-live.json').read_text(encoding='utf-8'))['runtime']
        self.assertEqual(B.BEFORE.as_posix(), live.AFTER)
        self.assertEqual((live.AFTER, B.RUNTIME_MANIFEST, B.RUNTIME_TEMPLATE), (observed['directory'], observed['manifestSha256'], observed['templateSha256']))
        self.assertEqual((B.API_PARENT, B.AGENT_PARENT), (live.IMAGE, live.AGENT_IMAGE))

    def test_builds_engine_then_api_and_writes_a_receipt_without_touching_services(self):
        docker = FakeDocker(self.inputs)
        result = self.run_build(docker)
        self.assertEqual(result['status'], 'creation-review6-images-built-not-deployed')
        self.assertEqual((result['apiImage'], result['agentImage'], result['servicesChanged']), (API_NEW, AGENT_NEW, False))
        self.assertEqual(docker.built, ['agent', 'api'])
        self.assertTrue((self.work / 'receipt.json').is_file())
        self.assertFalse(any(call[0] in ('stop', 'rm', 'start', 'restart', 'compose', 'push') for call in docker.calls))

    def test_refuses_a_changed_live_service_or_parent_proof(self):
        other = 'sha256:' + 'c' * 64
        for docker, code in ((FakeDocker(self.inputs, live={'api': B.API_PARENT, 'agent': other}), 'MAINLINE_AI_LIVE_AGENT_CHANGED'),
                             (FakeDocker(self.inputs, live={'api': other, 'agent': B.AGENT_PARENT}), 'MAINLINE_AI_LIVE_API_CHANGED'),
                             (FakeDocker(self.inputs, api_parent_proof={**B.API_PARENT_PROOF, 'serverFiles': 576}), 'MAINLINE_AI_API_PARENT_PROOF'),
                             (FakeDocker(self.inputs, agent_parent_proof={**B.AGENT_PARENT_PROOF, 'files': 5}), 'MAINLINE_AI_AGENT_PARENT_PROOF')):
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                self.run_build(docker)
            self.assertFalse(docker.built)
        self.assertFalse((self.work / 'receipt.json').exists())

    def test_refuses_changed_context_and_existing_receipt(self):
        target = 'agent/payload/app/image_generation/validation.py'
        (self.context / target).write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_CONTEXT_CHANGED'):
            self.run_build(FakeDocker(self.inputs))
        (self.context / target).write_bytes(self.files[target])
        (self.work / 'receipt.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_RECEIPT_ALREADY_EXISTS'):
            self.run_build(FakeDocker(self.inputs))

    @unittest.skipUnless(DELIVERABLE.is_dir(), 'package not exported yet')
    def test_exported_archive_matches_the_sealed_context(self):
        packed = (DELIVERABLE / P.FILENAME).read_bytes()
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
            members = {m.name: archive.extractfile(m).read() for m in archive.getmembers()}
        self.assertEqual({n.removeprefix('context/'): b for n, b in members.items() if n.startswith('context/')}, self.files)
        self.assertEqual(members['build-images.py'], (HERE / 'build-images.py').read_bytes())


class EngineOverlayVerifierTests(unittest.TestCase):
    """Runs the sealed in-image verifier against the live engine source (44868401) and against the successor tree."""

    def run_verifier(self, tree, mode):
        files, _, _ = P.assemble(COMMIT)
        verifier = files['agent/verify-creation-review6-agent.py']
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp) / 'app'
            for name, raw in tree.items():
                path = root / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
            (root / 'verify.py').write_bytes(verifier.replace(b"ROOT = Path('/app')", ("ROOT = Path(" + repr(str(root)) + ")").encode()))
            return subprocess.run([sys.executable, '-I', '-B', str(root / 'verify.py'), mode], capture_output=True, timeout=300)

    def test_parent_and_successor_modes(self):
        for mode in ('parent', 'successor'):
            with self.subTest(mode=mode):
                result = self.run_verifier(engine_tree(mode), mode)
                if mode == 'successor' and result.returncode and b'No module named' in result.stderr:
                    self.skipTest('engine dependencies are not installed here; run in the engine test image')
                self.assertEqual(result.returncode, 0, result.stderr.decode()[-2000:])
                status = json.loads(result.stdout.decode().strip().splitlines()[-1])['status']
                self.assertEqual(status, 'creation-review6-agent-parent-verified' if mode == 'parent' else 'creation-review6-agent-source-verified')

    def test_a_parent_that_already_differs_is_refused(self):
        tree = {**engine_tree('parent'), 'app/image_generation/validation.py': b'x'}
        self.assertIn(b'CREATION_REVIEW6_AGENT_PARENT_CHANGED', self.run_verifier(tree, 'parent').stderr)


def engine_tree(kind):
    """The live engine source (44868401), or it plus the overlay."""
    commit = P.AGENT_PARENT_COMMIT if kind == 'parent' else COMMIT
    names = [n for n in subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', commit, '--', P.ENGINE + 'app/'], cwd=ROOT).decode().split('\n') if n]
    return {n.removeprefix(P.ENGINE): subprocess.check_output(['git', 'show', commit + ':' + n], cwd=ROOT) for n in names}


if __name__ == '__main__':
    unittest.main(verbosity=2)
