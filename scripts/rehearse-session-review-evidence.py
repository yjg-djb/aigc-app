"""Real review receipt files and composed flow; database/services synthetic."""
import copy
import importlib.util
import json
from pathlib import Path
import unittest

SRC = Path('/work/src')


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, SRC / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


I = load('operator_rehearsal', 'rehearse-session-switch-operator.py')
R = load('renewal', 'renew-session-review.py')
E = load('evidence', 'session-review-evidence.py')


class EvidenceTests(I.OperatorTests):
    def setUp(self):
        super().setUp()
        R.DIRECTORY = I.H.C.PRIVATE / 'review'
        R.DIRECTORY.mkdir(mode=0o700)
        before = {'maxCalls': 18, 'otherCount': 12, 'unresolved': 2, 'used': 12,
                  'newState': None, 'newAllowed': False, 'newFresh': False,
                  'scopeHash': R.SCOPE, 'acceptanceId': I.H.F.PLAN['acceptanceId'],
                  'historySha256': 'a' * 64, 'budgetsSha256': 'b' * 64}
        self.current = {**before, 'used': 13, 'newState': 'completed', 'newAllowed': True, 'newFresh': True}
        self.row_sha = 'c' * 64
        self.review_queries = 0
        self.intent = {'format': 'ido-session-startup-review-v1', 'sourceSha256': R.EXPECTED_NODE_SHA,
                       'progressSha256': R.PROGRESS_SHA, 'probeId': R.NEW_PROBE, 'before': before,
                       'maximumAdditionalCalls': 1}
        self.receipt = {'format': 'ido-session-startup-review-v1', 'status': 'accepted', 'probeId': R.NEW_PROBE,
                        'before': before, 'after': copy.deepcopy(self.current), 'sourceSha256': R.EXPECTED_NODE_SHA,
                        'moderationPostsTotal': 1, 'modelCalls': 0, 'serviceSwitches': 0,
                        'historicalReceiptsPreserved': True, 'budgetReset': False}
        for name, value in [('intent.json', self.intent), ('receipt.json', self.receipt)]:
            I.H.C.write_new(R.DIRECTORY / name, I.H.C.canonical(value), 0o400)
        self.evidence = E.ReviewEvidence(I.H.C, self.operator.journal, R, self.database)
        self.host.verify_review_and_budget = self.verify

    def verify(self, source):
        # Rebind to the new journal when the composition test resumes.
        self.evidence.journal = self.operator.journal
        return self.evidence.verify(source)

    def database(self, sql):
        assert self.host.running, 'live DB access while stopped'
        self.review_queries += 1
        if "json_build_object('scope',scope_hash)" in sql:
            return {'scope': R.SCOPE}
        if "FROM ai_agent_safety_reviews r WHERE data_id=" in sql:
            return self.row_sha
        if "'maxCalls'" in sql:
            return {**copy.deepcopy(self.current), 'newAllowed': self.host.review}
        raise AssertionError('unexpected query')

    def test_missing_receipt_prevents_closing(self):
        (R.DIRECTORY / 'receipt.json').unlink()
        self.rejected()
        self.assertTrue(self.host.running and self.host.opened)

    def test_changed_budget_prevents_closing(self):
        self.current['maxCalls'] = 19
        self.rejected()
        self.assertTrue(self.host.running and self.host.opened)

    def test_changed_old_history_refused(self):
        self.current['historySha256'] = 'd' * 64
        self.rejected()
        self.assertTrue(self.host.opened)

    def test_wrong_receipt_source_refused(self):
        self.receipt['sourceSha256'] = '0' * 64
        path = R.DIRECTORY / 'receipt.json'
        path.chmod(0o600)
        path.write_bytes(I.H.C.canonical(self.receipt))
        path.chmod(0o400)
        self.rejected()
        self.assertTrue(self.host.opened)

    def test_preserved_mode_never_queries(self):
        self.verify('live')
        queries = self.review_queries
        self.host.running = False
        self.assertTrue(self.verify('preserved'))
        self.assertEqual(queries, self.review_queries)

    def test_no_baseline_for_preserved_refused(self):
        with self.assertRaises(ValueError):
            self.verify('preserved')
        self.assertEqual(self.review_queries, 0)

    def test_receipt_changed_offline_refused(self):
        self.verify('live')
        # Even whitespace changes are detected by the exact file hash.
        path = R.DIRECTORY / 'receipt.json'
        path.chmod(0o600)
        path.write_bytes(path.read_bytes() + b'\n')
        path.chmod(0o400)
        with self.assertRaises(ValueError):
            self.verify('preserved')

    def test_row_change_after_restart_keeps_gate_closed(self):
        original = self.host.fake.command
        def command(args, **kwargs):
            result = original(args, **kwargs)
            if args[1] == 'start':
                self.row_sha = 'd' * 64
            return result
        self.host.fake.command = command
        self.rejected()
        self.assertTrue(self.host.running)
        self.assertFalse(self.host.opened)
        self.assertEqual(self.operator.read_entry()['stage'], 'started')

    def test_quota_change_after_restart_keeps_gate_closed(self):
        original = self.host.fake.command
        def command(args, **kwargs):
            result = original(args, **kwargs)
            if args[1] == 'start':
                self.current['used'] = 14
            return result
        self.host.fake.command = command
        self.rejected()
        self.assertFalse(self.host.opened)

    def test_evidence_symlink_refused(self):
        self.evidence.path.symlink_to(R.DIRECTORY / 'receipt.json')
        self.rejected()
        self.assertTrue(self.host.opened)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(EvidenceTests))
    print(json.dumps({'suite': 'session-review-evidence-linux', 'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realReceiptFilesAndOperator': True, 'databaseAndHostSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
