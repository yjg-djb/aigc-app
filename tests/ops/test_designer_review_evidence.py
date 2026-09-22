import copy
import importlib.util
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('review', ROOT / 'ops/designer-orders/maintenance-review.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


class ReviewEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.directory = Path(self.temp.name)
        self.before = dict(scopeHash=M.R.SCOPE, acceptanceId=M.ACCEPTANCE, maxCalls=18, otherCount=13,
            unresolved=2, used=13, newState=None, newAllowed=False, newFresh=False,
            historySha256='a' * 64, budgetsSha256='b' * 64)
        self.after = dict(self.before, used=14, newState='completed', newAllowed=True, newFresh=True)
        self.intent = dict(format='ido-designer-startup-review-v1', sourceSha256=M.R.EXPECTED_NODE_SHA,
            progressSha256=M.R.PROGRESS_SHA, probeId=M.R.NEW_PROBE, before=self.before, maximumAdditionalCalls=1)
        self.receipt = dict(format='ido-designer-startup-review-v1', status='accepted', probeId=M.R.NEW_PROBE,
            before=self.before, after=self.after, sourceSha256=M.R.EXPECTED_NODE_SHA, moderationPostsTotal=1,
            modelCalls=0, serviceSwitches=0, historicalReceiptsPreserved=True, budgetReset=False)
        self.common = SimpleNamespace(read=lambda path, **kw: path.read_bytes())
        for name, value in [('intent', self.intent), ('receipt', self.receipt)]:
            (self.directory / (name + '.json')).write_bytes(M.R.canonical(value))

    def verify(self, guard=lambda: True):
        with patch.object(M.R, 'DIRECTORY', self.directory), patch.object(M.R, 'snapshot', return_value=self.after):
            return M.verify_receipt(self.common, object(), guard)

    def test_confirmed_new_proof_preserves_both_files(self):
        before = {p.name: p.read_bytes() for p in self.directory.iterdir()}
        self.assertTrue(self.verify())
        self.assertEqual(before, {p.name: p.read_bytes() for p in self.directory.iterdir()})

    def test_missing_receipt_or_wrong_intent_refuses(self):
        path = self.directory / 'intent.json'
        path.write_text(json.dumps(dict(self.intent, maximumAdditionalCalls=2)))
        with self.assertRaises(ValueError): self.verify()
        path.write_bytes(M.R.canonical(self.intent))
        (self.directory / 'receipt.json').unlink()
        with self.assertRaises(FileNotFoundError): self.verify()

    def test_history_change_uncertain_stale_and_lost_guard_refuse(self):
        original = copy.deepcopy(self.after)
        for changes in [dict(historySha256='c' * 64), dict(newFresh=False), dict(newState='uncertain'), dict(used=15)]:
            self.after = dict(original, **changes)
            with self.assertRaises(ValueError): self.verify()
        self.after = original
        with self.assertRaises(ValueError): self.verify(lambda: False)

    def test_same_clock_algorithm_rejects_old_proof_and_wrong_candidate(self):
        clock = dict(bootId='11111111-1111-1111-1111-111111111111', uptime=100, wall=10000)
        proof = dict(databaseNow=10000, completedAt=9000, acceptanceId=M.ACCEPTANCE,
            scopeHash=M.W.SCOPE, state='completed', purpose='probe', decision='allow')
        evidence = M.W.build(proof, clock, clock, M.PLAN)
        self.assertTrue(M.W.check(evidence, M.PLAN, 'prepare', clock))
        with self.assertRaises(ValueError): M.W.build(dict(proof, acceptanceId=M.R.OLD_ACCEPTANCE), clock, clock, M.PLAN)
        with self.assertRaises(ValueError): M.W.build(proof, clock, clock, dict(M.PLAN, afterTemplate='f' * 64))
        with self.assertRaises(ValueError): M.W.check(evidence, M.PLAN, 'start', dict(clock, uptime=2000, wall=11900))


if __name__ == '__main__': unittest.main()
