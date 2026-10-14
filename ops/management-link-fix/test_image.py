import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('management_link_builder', HERE / 'build-image.py')
B = importlib.util.module_from_spec(spec); spec.loader.exec_module(B)
spec = importlib.util.spec_from_file_location('management_link_prepare', HERE / 'prepare-image.py')
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
NEW = 'sha256:' + 'b' * 64
RUNTIME = dict(directory=str(B.BEFORE), manifestSha256=B.RUNTIME_MANIFEST, templateSha256='39fefd4c8e777a107134e58bbaede4b2cf0b3a6b4dba4c7ac84e93c8234105d4', verifiedFiles=89)


class FakeDocker:
    """Answers only the exact calls build() makes; any other call fails the test."""
    def __init__(self, inputs, parent_proof=None, successor_proof=None, live=None):
        self.inputs, self.calls = inputs, []
        self.parent = dict(Id=B.PARENT, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
        self.successor = copy.deepcopy(self.parent); self.successor['Id'] = NEW; self.successor['RootFS']['Layers'].append('l2')
        self.successor['Config']['Labels'] = {**self.parent['Config']['Labels'], **inputs['labels']}
        self.parent_proof = parent_proof or B.PARENT_PROOF
        self.successor_proof = successor_proof or dict(status='management-link-image-source-verified', sourceCommit=inputs['sourceCommit'],
            fixCommit=inputs['fixCommit'], contract='commerce-checkout-v2', bootstrap=B.BOOTSTRAP, serverFiles=548, patchedServerFiles=4,
            domainRulesVerified=True, recommendationsVersion='rules-v1', schemaChanges=0, databaseWrites=0, paymentCalled=False)
        self.live = live or dict(image=B.PARENT, running=True, deployment=B.DEPLOYMENT, role='api')

    def __call__(self, *args, timeout=60):
        self.calls.append(args)
        if args[:3] == ('inspect', '--type', 'container'):
            return json.dumps(self.live if args[4].startswith('{"image"') else self.live['image']).encode()
        if args[:2] == ('image', 'inspect'):
            return json.dumps([self.parent if args[2] in (B.PARENT, self.inputs['parentAlias']) else self.successor]).encode()
        if args[:2] == ('image', 'ls'): return b''
        if args[:2] == ('image', 'tag'): return b''
        if args[0] == 'build':
            Path(args[args.index('--iidfile') + 1]).write_text(NEW); return b''
        if args[0] == 'run':
            return json.dumps(self.parent_proof if args[-3] == B.PARENT else self.successor_proof).encode()
        raise AssertionError(args)


class ManagementLinkImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.files, _, cls.parent, cls.updated = P.assemble('HEAD')
        cls.inputs = json.loads(cls.files['inputs.json'])

    def context(self, temp):
        root = Path(temp) / 'context'
        for name, raw in self.files.items():
            path = root / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
        return root

    def run_build(self, fake):
        with tempfile.TemporaryDirectory() as temp, patch.object(B.sys, 'platform', 'linux'), patch.object(B.os, 'geteuid', return_value=0, create=True), \
                patch.object(B.socket, 'gethostname', return_value='ido-staging-app-01'), patch.object(B, 'public_runtime', return_value=RUNTIME), \
                patch.object(B, 'docker', fake), patch.object(B.os, 'fchmod', getattr(B.os, 'fchmod', lambda fd, mode: None), create=True):
            root = self.context(temp); receipt = Path(temp) / 'receipt.json'
            result = B.build(root, B.sha(self.files['inputs.json']), receipt)
            return result, json.loads(receipt.read_text())

    def test_overlay_changes_exactly_four_reviewed_server_files(self):
        changed = sorted(n for n in self.updated if self.updated[n] != self.parent.get(n))
        self.assertEqual(changed, sorted([*P.PATCHES, 'verify-management-link-image.mjs']))
        self.assertEqual(sum(n.startswith('server/') for n in self.updated), 548)
        self.assertEqual(self.updated['server/bootstrap.mjs'].count(P.METHOD_CALL), 3)

    def test_builds_once_and_records_not_deployed_receipt(self):
        fake = FakeDocker(self.inputs)
        result, receipt = self.run_build(fake)
        self.assertEqual(result, receipt)
        self.assertEqual(receipt['status'], 'management-link-image-built-not-deployed')
        self.assertEqual((receipt['image'], receipt['parentImage'], receipt['servicesChanged'], receipt['databaseWrites']), (NEW, B.PARENT, False, 0))
        self.assertEqual(sum(1 for call in fake.calls if call[0] == 'build'), 1)
        build = next(call for call in fake.calls if call[0] == 'build')
        self.assertIn('--network=none', build); self.assertIn('--pull=false', build)
        for run in (call for call in fake.calls if call[0] == 'run'):
            self.assertIn('--network=none', run); self.assertIn('--read-only', run); self.assertNotIn('-v', run)

    def test_refuses_when_live_api_is_not_the_feed_image(self):
        fake = FakeDocker(self.inputs, live=dict(image='sha256:' + 'c' * 64, running=True, deployment=B.DEPLOYMENT, role='api'))
        with self.assertRaisesRegex(ValueError, 'MANAGEMENT_LINK_LIVE_IMAGE_CHANGED'): self.run_build(fake)
        self.assertFalse(any(call[0] == 'build' for call in fake.calls))

    def test_refuses_when_parent_or_successor_proof_differs(self):
        with self.assertRaisesRegex(ValueError, 'MANAGEMENT_LINK_PARENT_SOURCE_PROOF'):
            self.run_build(FakeDocker(self.inputs, parent_proof={**B.PARENT_PROOF, 'serverFiles': 545}))
        with self.assertRaisesRegex(ValueError, 'MANAGEMENT_LINK_SOURCE_PROOF'):
            self.run_build(FakeDocker(self.inputs, successor_proof=dict(status='management-link-image-source-verified')))

    def test_refuses_changed_context(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(B.sys, 'platform', 'linux'), patch.object(B.os, 'geteuid', return_value=0, create=True), \
                patch.object(B.socket, 'gethostname', return_value='ido-staging-app-01'):
            root = self.context(temp); (root / 'payload/server/bootstrap.mjs').write_bytes(b'tampered')
            with self.assertRaisesRegex(ValueError, 'MANAGEMENT_LINK_CONTEXT_CHANGED'):
                B.build(root, B.sha(self.files['inputs.json']), Path(temp) / 'receipt.json')


if __name__ == '__main__':
    unittest.main()
