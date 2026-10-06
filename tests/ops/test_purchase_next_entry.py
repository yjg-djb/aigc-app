"""One apply after archive, followed by verified recovery only on failure."""
import json
import types
import unittest
from unittest.mock import patch
import test_purchase_return_unstarted as F

T=F.T.A.load('purchase-next-template')


class NextEntryTests(unittest.TestCase):
    def invoke(self, *, install=0, archive_error=None, recovery_error=None, mode='update-after-unstarted-return'):
        events=[];rows=[]
        def close():events.append('close')
        def archive():
            events.append('archive')
            if archive_error:raise archive_error
            return dict(status='purchase-returned-attempt-archived')
        def apply():
            self.assertEqual(events,['archive','close'])
            self.assertEqual(T.sys.argv,['purchase-execute.py','apply'])
            events.append('apply');return install
        current=types.SimpleNamespace(run=apply)
        def recover(value,report):
            self.assertIs(value,current);self.assertEqual(events,['archive','close','apply'])
            events.append('recover')
            if recovery_error:raise recovery_error
            return dict(status='purchase-update-aborted-original-service-restored',admissionOpened=True,
                        purchaseInstalled=False,paymentTested=False)
        with patch.object(T.socket,'gethostname',return_value='ido-staging-app-01'), \
             patch.object(T.sys,'argv',['entry',mode]), \
             patch.object(T,'prepare',return_value=(types.SimpleNamespace(close=close),types.SimpleNamespace(run=archive),current)), \
             patch.object(T,'recover_unstarted',side_effect=recover), \
             patch('builtins.print',side_effect=lambda raw,**_:rows.append(json.loads(raw))):
            code=T.run()
        return code,events,rows

    def test_success_applies_once_without_recovery(self):
        code,events,_=self.invoke();self.assertEqual((code,events),(0,['archive','close','apply']))

    def test_archive_failure_never_applies_or_recovers(self):
        code,events,_=self.invoke(archive_error=ValueError('CHANGED'))
        self.assertEqual((code,events),(1,['archive','close']))

    def test_failed_apply_restores_without_install_retry(self):
        code,events,rows=self.invoke(install=1)
        self.assertEqual((code,events),(1,['archive','close','apply','recover']))
        self.assertEqual(rows[-1]['status'],'purchase-next-failed-original-service-restored')
        self.assertFalse(rows[-1]['automaticRetry']);self.assertFalse(rows[-1]['purchaseInstalled'])

    def test_uncertain_install_never_reports_restoration(self):
        code,events,rows=self.invoke(install=1,recovery_error=ValueError('PURCHASE_RECONCILIATION_REQUIRED'))
        self.assertEqual(code,1);self.assertEqual(events.count('apply'),1)
        self.assertEqual(rows[-1]['status'],'purchase-next-failed-recovery-not-confirmed')
        self.assertFalse(rows[-1]['liveStateVerified'])

    def test_wrong_mode_refuses_before_archive(self):
        code,events,_=self.invoke(mode='resume');self.assertEqual((code,events),(1,[]))


class FreshRecoveryTests(F.UnstartedTests):
    def recover(self):
        owner=self
        class Healthy(F.R.recovery_class(F.T.A)):
            def __init__(self,*args):
                super().__init__(*args)
                def ready(which,opened):
                    owner.assertTrue(owner.fixture.running)
                    owner.assertEqual(owner.fixture.runtime.gate.verify(),opened)
                    return True
                self.health=types.SimpleNamespace(verify_ready=ready)
        self.context.close()
        return T.recover_with_sources(F.T.A,types.SimpleNamespace(recovery_class=lambda base:Healthy),
            self.C,self.s.directory,lambda:self.verified,self.messages.append)

    def test_fresh_lock_restores_actual_never_started_fixture(self):
        result=self.recover();self.assertTrue(result['admissionOpened'])
        self.assertFalse(result['purchaseInstalled']);self.assertEqual(self.mutations.count('start'),1)

    def test_dispatched_worker_blocks_before_any_recovery_mutation(self):
        self.C.write_new(self.C.PRIVATE/'purchase-worker-dispatch.json',b'{}',0o400)
        with self.assertRaisesRegex(ValueError,'RECONCILIATION_REQUIRED'):self.recover()
        self.assertEqual(self.mutations,[])

    def test_changed_source_refuses_fresh_recovery(self):
        self.verified=False
        with self.assertRaises(ValueError):self.recover()
        self.assertEqual(self.mutations,[])


for name in dir(F.UnstartedTests):
    if name.startswith('test_') and name not in FreshRecoveryTests.__dict__:setattr(FreshRecoveryTests,name,None)

if __name__=='__main__':unittest.main()
