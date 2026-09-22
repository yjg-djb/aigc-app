"""Real durable files with an explicitly synthetic container/lease/provider.
Does not establish Linux ownership, a live backup or supplier acceptance.
"""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('review_dispatch', ROOT/'ops/management/ai-operations-review-dispatch.py')
dispatch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dispatch)


class Common:
    ID = 'synthetic-maintenance'
    def __init__(self): self.calls = 0; self.failure = None; self.after = lambda: None
    def directory(self, path): assert path.is_dir()
    def read(self, path, mode): return path.read_bytes()
    def canonical(self, value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
    def write_new(self, path, raw, mode):
        with path.open('xb') as handle: handle.write(raw)
    def inspect(self, kind, image): return {'Id': image}
    def transient(self, args, image, secret, **options):
        self.calls += 1
        assert args[args.index('--network')+1] == 'bridge'
        assert '--env' not in args and '--volume' not in args
        assert len([a for a in args if 'type=bind' in a]) == 2
        assert b'"secretAccessKey"' in secret
        self.after()
        if self.failure: raise self.failure
        return self.canonical(dict(dataId=dispatch.DATA_ID, scopeHash=dispatch.SCOPE, sha256=dispatch.PNG_SHA,
            policyVersion=dispatch.POLICY, decision='allow', reviewId='synthetic-provider', moderationPosts=1))


class DispatchTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name); self.common = Common()
        self.worker = self.folder/'worker.mjs'; self.worker.write_bytes(b'// synthetic worker')
        self.png = ROOT/'.tmp/phone-login-runtime-20260922-v1/operations/ai-digital-model-v1.png'
        if not self.png.exists(): self.skipTest('pinned local delivery image not available')
        self.secret = bytearray(b'{"accessKeyId":"LTAIsynthetic","secretAccessKey":"synthetic_only_123"}')
        self.live = True; self.held = True; self.reservation = True
        self.intent = dict(dataId=dispatch.DATA_ID, scopeHash=dispatch.SCOPE, maintenanceId='synthetic-intent')
    def lease(self):
        if not self.held: raise RuntimeError('synthetic lost lock')
    def run_dispatch(self):
        return dispatch.dispatch(self.common,self.folder,self.worker,dispatch.sha(self.worker.read_bytes()),self.png,self.intent,
            guard=lambda:self.live,assert_lease=self.lease,reserved=lambda _:self.reservation,credentials=lambda:self.secret)
    def test_success_and_replay_use_one_container_and_zero_secret(self):
        first = self.run_dispatch(); self.assertEqual(first['decision'], 'allow')
        self.assertEqual(set(self.secret), {0})
        self.assertEqual(self.run_dispatch(), first); self.assertEqual(self.common.calls, 1)
    def test_unknown_reply_never_relaunches(self):
        self.common.failure = RuntimeError('synthetic reply lost')
        with self.assertRaises(RuntimeError): self.run_dispatch()
        with self.assertRaises(FileNotFoundError): self.run_dispatch()
        self.assertEqual(self.common.calls, 1); self.assertEqual(set(self.secret), {0})
    def test_expiry_retains_reply_but_cannot_activate(self):
        self.common.after = lambda:setattr(self,'live',False)
        with self.assertRaises(ValueError): self.run_dispatch()
        self.assertTrue((self.folder/'activation-review-provider-result.json').exists())
        with self.assertRaises(ValueError): self.run_dispatch()
        self.assertEqual(self.common.calls, 1)
    def test_lost_lock_does_not_write_receipt(self):
        self.common.after = lambda:setattr(self,'held',False)
        with self.assertRaises(RuntimeError): self.run_dispatch()
        self.assertFalse((self.folder/'activation-review-provider-result.json').exists())
        self.assertTrue((self.folder/'activation-review-dispatch.json').exists())
    def test_unreserved_probe_does_not_claim_or_send_credentials(self):
        self.reservation = False
        with self.assertRaises(ValueError): self.run_dispatch()
        self.assertFalse((self.folder/'activation-review-dispatch.json').exists()); self.assertEqual(self.common.calls, 0)
    def test_bad_secret_still_zeroed_and_claim_not_reused(self):
        self.secret = bytearray(b'x'*2049)
        with self.assertRaises(ValueError): self.run_dispatch()
        self.assertEqual(set(self.secret), {0}); self.assertEqual(self.common.calls, 0)
        with self.assertRaises(FileNotFoundError): self.run_dispatch()


if __name__ == '__main__': unittest.main()
