"""Actual executor, host lock, session and completion grant; intercept mutations."""
import types
import unittest

import test_purchase_forward_retirement as F

E=F.F.F.F.load(F.F.F.F.ROOT/'ops/designer-orders/purchase-execution.py')
W=F.F.F.F.load(F.F.F.F.ROOT/'ops/designer-orders/purchase-completion-window.py')


class EntryTests(F.ForwardRetirementTests):
    def setUp(self):
        super().setUp()
        self.C.write_new(self.s.path,self.C.canonical(self.s.record),0o400)
        for name in ('backup-intent','backup-complete'):
            self.C.write_new(self.C.PRIVATE/('purchase-'+name+'.json'),b'{"fixture":"backup-checked-separately"}',0o400)
        self.context.close()
        self.patch(E,'I',F.F.F.M);self.patch(E,'P',F.F.F.P)
        self.patch(W,'I',E.I);self.patch(W,'P',E.P)
        algorithm=E.I.R.algorithm
        def configured(name):
            value=algorithm(name)
            if name=='proof-window':
                sample=value.clock
                def future():
                    now=sample();return {**now,'uptime':now['uptime']+2000,'wall':now['wall']+2000}
                value.clock=future
            return value
        self.patch(E.I.R,'algorithm',configured)
        runtime,_=self.fixture.runtime.public_files();services=runtime['template']['compose']['services']
        self.backup=types.SimpleNamespace(SOURCES={short:(role,services[role]['environment']['POSTGRES_USER'],
            services[role]['environment']['POSTGRES_DB'],services[role]['image'])
            for role,short in (('app-db','app'),('identity-db','identity'))})
        self.calls=[];self.closed=False
        loader=E.load
        def retire(session,*args):
            self.assertIsNotNone(session.completion_window)
            self.assertTrue(session.stop.guard());self.calls.append('retire')
        self.patch(E,'load',lambda name:W if name=='purchase-completion-window' else
            types.SimpleNamespace(retire=retire) if name=='purchase-forward-retirement' else loader(name))
        owner=self
        class Completion:
            def __init__(self,session,*args,**kwargs):
                owner.assertIsNotNone(session.completion_window)
                owner.assertIs(kwargs['host_inputs'].session,session)
                owner.calls.append('completion');self.session=session;self.switch=object()
            def finish(self):owner.calls.append('finish');return dict(status='purchase-ready-closed')
        class Admission:
            def __init__(self,session,context,switch):owner.assertIs(context.session,session)
            def open(self,completion):
                owner.calls.append('open');return dict(status='fixture-opening-intercepted')
        self.patch(E.F,'PurchaseCompletion',Completion);self.patch(E.A,'Admission',Admission)
        self.patch(E.F,'complete',lambda *a,**k:self.fail('must not enter install composition'))
        self.patch(E.P.PurchaseSession,'run',lambda *a,**k:self.fail('must not install'))
        self.patch(E.P.PurchaseSession,'prepare',lambda *a,**k:self.fail('must not stop/backup'))

    def test_completion_mode_retains_original_session_and_lock(self):
        before=self.fixture.path.read_bytes();session=(self.C.PRIVATE/'purchase-session.json').read_bytes()
        result=E.execute(self.C,lambda:self.verified,self.s.directory,self.backup,
            mode='complete-installed',completion_controller_sha='d'*64)
        self.assertEqual(result['status'],'fixture-opening-intercepted')
        self.assertEqual(self.calls,['retire','completion','finish','open'])
        self.assertEqual(self.fixture.path.read_bytes(),before)
        self.assertEqual((self.C.PRIVATE/'purchase-session.json').read_bytes(),session)
        context=E.I.HostInputs(self.C,lambda:self.verified,plan_sha256=self.worker.journal.plan_sha)
        self.assertTrue(context.lease());context.close()

    def test_completion_mode_requires_explicit_controller_binding(self):
        with self.assertRaises(ValueError):
            E.execute(self.C,lambda:self.verified,self.s.directory,self.backup,mode='complete-installed')
        self.assertEqual(self.calls,[])


for name in list(F.ForwardRetirementTests.__dict__):
    if name.startswith('test_') and name not in EntryTests.__dict__:setattr(EntryTests,name,None)


if __name__=='__main__':unittest.main()
