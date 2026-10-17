"""Offline tests for the mainline-ai image build. Never run on the deployment host."""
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


B = load('mainline_ai_builder', 'build-images.py')
P = load('mainline_ai_prepare', 'prepare-images.py')
COMMIT = subprocess.check_output(['git', 'log', '-1', '--format=%H', '--', 'ops/mainline-ai-20261017/prepare-images.py'], cwd=ROOT).decode().strip()
API_NEW, AGENT_NEW = 'sha256:' + 'a' * 64, 'sha256:' + 'b' * 64


class FakeDocker:
    """Answers only the exact calls build() makes; any other call fails the test."""
    def __init__(self, inputs, api_parent_proof=None, live=None):
        self.inputs, self.calls, self.built = inputs, [], []
        def base(identifier):
            return dict(Id=identifier, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
        self.parents = {B.API_PARENT: base(B.API_PARENT), B.AGENT_PARENT: base(B.AGENT_PARENT)}
        self.successors = {}
        for identifier, parent, role in ((API_NEW, B.API_PARENT, 'api'), (AGENT_NEW, B.AGENT_PARENT, 'agent')):
            successor = copy.deepcopy(self.parents[parent]); successor['Id'] = identifier; successor['RootFS']['Layers'].append('l2')
            successor['Config']['Labels'] = {**successor['Config']['Labels'], **inputs[role]['labels']}; self.successors[identifier] = successor
        self.api_parent_proof = api_parent_proof or B.API_PARENT_PROOF
        self.live = live or {'api': B.API_PARENT, 'agent': B.AGENT_PARENT}

    def __call__(self, *args, timeout=60):
        self.calls.append(args)
        if args[:3] == ('inspect', '--type', 'container'):
            role = args[-1].rsplit('-', 1)[1]
            return json.dumps(dict(image=self.live[role], running=True, deployment=B.DEPLOYMENT, role=role)).encode()
        if args[:2] == ('image', 'inspect'):
            name = args[2]
            if name == self.inputs['api']['parentAlias']: name = B.API_PARENT
            if name == self.inputs['agent']['parentAlias']: name = B.AGENT_PARENT
            return json.dumps([self.parents.get(name) or self.successors[name]]).encode()
        if args[:2] in (('image', 'ls'), ('image', 'tag')): return b''
        if args[0] == 'build':
            role = Path(args[args.index('--file') + 1]).parent.name; self.built.append(role)
            Path(args[args.index('--iidfile') + 1]).write_text(API_NEW if role == 'api' else AGENT_NEW); return b''
        if args[0] == 'run':
            if B.API_PARENT in args: return json.dumps(self.api_parent_proof).encode()
            if AGENT_NEW in args:
                return json.dumps(dict(status='mainline-ai-agent-source-verified', sourceCommit=self.inputs['sourceCommit'], files=3, modulesLoaded=True,
                    failedChecksRecorded=True, insufficientPhotoStopsRepair=True, paidCalls=0, databaseWrites=0)).encode()
            if API_NEW in args:
                api = self.inputs['api']
                return json.dumps(dict(status='mainline-ai-api-source-verified', sourceCommit=self.inputs['sourceCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP,
                    serverFiles=api['serverFiles'], changedServerFiles=api['changedServerFiles'], addedServerFiles=api['addedServerFiles'],
                    schemaHead='0138_designer_order_intents', manufacturingBoundary=True, smsAlertsEnabled=False, agentImageValidation='disabled',
                    schemaChanges=0, databaseWrites=0, paymentCalled=False)).encode()
        raise AssertionError(args)


class MainlineAiImageTests(unittest.TestCase):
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
        runtime = dict(directory=str(B.BEFORE), manifestSha256=B.RUNTIME_MANIFEST, templateSha256=B.RUNTIME_TEMPLATE, verifiedFiles=101)
        for patcher in (patch.object(B, 'public_runtime', return_value=runtime), patch.object(B.sys, 'platform', 'linux'),
                        patch.object(B.os, 'geteuid', lambda: 0, create=True), patch.object(B.socket, 'gethostname', return_value='ido-staging-app-01'),
                        # Linux-only on the host; the receipt mode is not under test here.
                        patch.object(B.os, 'fchmod', getattr(B.os, 'fchmod', lambda fd, mode: None), create=True)):
            patcher.start(); self.addCleanup(patcher.stop)

    def run_build(self, docker):
        with patch.object(B, 'docker', docker):
            return B.build(self.context, self.expected, self.work / 'receipt.json')

    def test_scope_is_the_reviewed_overlay(self):
        self.assertEqual(self.api_scope['serverFiles'], 575)
        self.assertEqual((len(self.api_scope['changed']), len(self.api_scope['added'])), (8, 3))
        self.assertIn('server/context/manufacturing-constraints.ts', self.api_scope['added'])
        self.assertEqual(sorted(self.agent_scope['files']), sorted(P.AGENT_FILES))
        # Exact live bytes from the host diagnostic: the schema file is CRLF in the live engine image.
        self.assertEqual({n: pins['parent'][:12] for n, pins in self.agent_scope['files'].items()},
                         {'app/agents/presentation.py': '568c310aeac9', 'app/presentation/diagnostics.py': '7990f015abea', 'app/schemas/presentation.py': '28b127a2a70d'})
        agent_docker = self.files['agent/Dockerfile'].decode()
        # The parent check runs before any engine file is replaced.
        self.assertLess(agent_docker.index('verify-mainline-ai-agent.py parent'), agent_docker.index('COPY --chown=1000:1000 payload/app/'))

    def test_builds_engine_then_api_and_writes_a_receipt_without_touching_services(self):
        docker = FakeDocker(self.inputs)
        result = self.run_build(docker)
        self.assertEqual(result['status'], 'mainline-ai-images-built-not-deployed')
        self.assertEqual((result['apiImage'], result['agentImage'], result['servicesChanged']), (API_NEW, AGENT_NEW, False))
        self.assertEqual(docker.built, ['agent', 'api'])
        self.assertTrue((self.work / 'receipt.json').is_file())
        self.assertFalse(any(call[0] in ('stop', 'rm', 'start', 'restart', 'compose', 'push') for call in docker.calls))

    def test_refuses_a_changed_live_service_or_parent_proof(self):
        for docker, code in ((FakeDocker(self.inputs, live={'api': B.API_PARENT, 'agent': 'sha256:' + 'c' * 64}), 'MAINLINE_AI_LIVE_AGENT_CHANGED'),
                             (FakeDocker(self.inputs, api_parent_proof={**B.API_PARENT_PROOF, 'serverFiles': 571}), 'MAINLINE_AI_API_PARENT_PROOF')):
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code):
                self.run_build(docker)
            self.assertFalse(docker.built)
        self.assertFalse((self.work / 'receipt.json').exists())

    def test_refuses_changed_context_and_existing_receipt(self):
        (self.context / 'agent/payload/app/agents/presentation.py').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_CONTEXT_CHANGED'):
            self.run_build(FakeDocker(self.inputs))
        (self.context / 'agent/payload/app/agents/presentation.py').write_bytes(self.files['agent/payload/app/agents/presentation.py'])
        (self.work / 'receipt.json').write_text('{}')
        with self.assertRaisesRegex(ValueError, 'MAINLINE_AI_RECEIPT_ALREADY_EXISTS'):
            self.run_build(FakeDocker(self.inputs))

    def test_exported_archive_matches_the_sealed_context(self):
        packed = (ROOT / 'deliverables/mainline-ai-20261017-v2' / P.FILENAME).read_bytes()
        with tarfile.open(fileobj=io.BytesIO(packed), mode='r:gz') as archive:
            members = {m.name: archive.extractfile(m).read() for m in archive.getmembers()}
        self.assertEqual({n.removeprefix('context/'): b for n, b in members.items() if n.startswith('context/')}, self.files)
        self.assertEqual(members['build-images.py'], (HERE / 'build-images.py').read_bytes())


if __name__ == '__main__':
    unittest.main(verbosity=2)
