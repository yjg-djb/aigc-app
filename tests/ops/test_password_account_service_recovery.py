"""Recovery dispatch boundaries; these doubles are not live health evidence."""
import importlib.util
from pathlib import Path
import unittest
from test_password_account_lifecycle import Host, LifecycleTests

path = Path(__file__).resolve().parents[2] / 'ops/management/password-account-service-recovery.py'
spec = importlib.util.spec_from_file_location('recovery', path)
recovery = importlib.util.module_from_spec(spec)
spec.loader.exec_module(recovery)


class RecoveryTests(unittest.TestCase):
    def host(self):
        h = Host(); h.now = 1790058379.586516
        h.flow = LifecycleTests().make(h)
        h.flow.stop(); h.flow.mark('start-intent',startClaimed=True)
        h.flow.cleanup()
        h.flow.mark('handoff-required',run=recovery.RUN,backupVerified=True,
                    accountAudit={'sha256':recovery.AUDIT},
                    management={'accountsCreated':3,'adminRevoked':True})
        h.value['revision'] = 284
        original = h.command
        def command(args, **kwargs):
            if args[1] == 'show':
                return b'LoadState=loaded\nActiveState=inactive\nResult=success\n'
            return original(args, **kwargs)
        h.command = command
        return h

    def test_success_preserves_claims_deadline_and_does_not_repeat(self):
        h = self.host(); deadline = h.flow.record['deadline']
        recovery.recover(h,lambda _:True)
        recovery.recover(h,lambda _:True)
        self.assertTrue(h.opened)
        self.assertTrue(h.flow.record['cleanupStopClaimed'])
        self.assertEqual(h.flow.record['deadline'],deadline)
        self.assertEqual(sum(e[0]=='start' for e in h.events),1)
        self.assertFalse(any(e[0]=='reset-failed' for e in h.events))

    def test_lost_start_closes_stops_and_cannot_retry(self):
        h=self.host(); h.fail_start=True
        with self.assertRaises(TimeoutError): recovery.recover(h,lambda _:True)
        self.assertFalse(h.opened); self.assertFalse(h.running)
        with self.assertRaises(ValueError): recovery.recover(h,lambda _:True)
        self.assertEqual(sum(e[0]=='start' for e in h.events),1)

    def test_expiry_denial_and_audit_reject_without_start(self):
        for fault in ('expiry','denial','audit'):
            h=self.host()
            if fault=='expiry': h.now += 1200
            if fault=='audit': h.safe=False
            with self.assertRaises(ValueError): recovery.recover(h,lambda _:fault!='denial')
            self.assertFalse(any(e[0]=='start' for e in h.events))


if __name__ == '__main__': unittest.main()
