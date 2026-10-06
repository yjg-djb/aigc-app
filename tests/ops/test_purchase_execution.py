"""Real fixed host inputs/session/lock; completion dispatch is explicitly intercepted."""
import types
import unittest

import test_purchase_host_inputs as F

E=F.F.load(F.F.ROOT/'ops/designer-orders/purchase-execution.py')


class ExecutionTests(unittest.TestCase):
    setUpClass=classmethod(F.HostInputsTests.setUpClass.__func__)
    patch=F.HostInputsTests.patch
    close=F.HostInputsTests.close
    new=F.HostInputsTests.new
    session=F.HostInputsTests.session
    frozen=F.HostInputsTests.frozen

    def setUp(self):
        F.HostInputsTests.setUp(self)
        self.prepared['runtime/linux-admission.py']=("from pathlib import Path\nDIRECTORY=Path("+
            repr(F.M.D.AFTER+'/admission')+")\ndef verify():return False\n").encode()
        self.patch(E,'I',F.M);self.patch(E,'P',F.P)
        self.patch(F.P.S.R,'CurrentRuntime',lambda common:self.fixture.runtime)
        self.fixture.runtime.C=self.C
        runtime,_=self.fixture.runtime.public_files()
        services=runtime['template']['compose']['services']
        self.backup=types.SimpleNamespace(SOURCES={short:(role,services[role]['environment']['POSTGRES_USER'],
            services[role]['environment']['POSTGRES_DB'],services[role]['image'])
            for role,short in (('app-db','app'),('identity-db','identity'))})
        self.calls=[]
        self.patch(E.F,'complete',self.complete)

    def complete(self,session,backup,host_key,attachment,credentials,**options):
        # This test checks the executor's actual bindings; full backup/SQL/start
        # composition is covered separately and is not simulated as success here.
        self.assertIs(backup,self.backup);self.assertIsNotNone(session.writer_boundary)
        self.assertIs(options['host_inputs'].session,session)
        self.assertIsNone(options['environment']);self.assertIsNone(options['other_writers'])
        self.assertTrue(callable(attachment) and callable(credentials) and callable(options['on_ready']))
        self.assertTrue(session.preflight())
        with self.assertRaises(ValueError):session.environment('sha256:'+'0'*64,F.M.D.SOURCE,F.M.CONFIGURATION)
        with self.assertRaises(ValueError):session.authorize({**session.scope,'deliverySha256':'0'*64})
        self.calls.append((session,options))
        return dict(status='synthetic-dispatch-intercepted')

    def run_entry(self,mode='apply'):
        return E.execute(self.C,lambda:self.verified,'/verified/purchase',self.backup,mode=mode)

    def test_apply_binds_real_providers_and_releases_the_lock(self):
        self.assertEqual(self.run_entry()['status'],'synthetic-dispatch-intercepted')
        session,options=self.calls[0]
        self.assertIsNone(options['host_inputs'].progress)
        context=self.new();self.assertTrue(context.lease())
        self.assertEqual(self.fixture.path.read_bytes(),self.initial)

    def test_invalid_mode_resume_without_session_and_changed_backup_refuse(self):
        for mode in ('invalid','resume'):
            with self.subTest(mode=mode),self.assertRaises(ValueError):self.run_entry(mode)
        self.backup.SOURCES={}
        with self.assertRaisesRegex(ValueError,'BACKUP_SOURCE_MISMATCH'):self.run_entry()
        self.assertEqual(self.calls,[])
        self.assertEqual(self.fixture.path.read_bytes(),self.initial)

    def test_existing_original_session_requires_resume_and_keeps_plan(self):
        context=self.new();session=self.session(context);journal=self.frozen(session)
        intent=dict(planSha256=journal.plan_sha,stage='purchase-intent');journal.compare_and_set(None,intent)
        original=self.fixture.path.read_bytes();context.close()
        with self.assertRaisesRegex(ValueError,'APPLY_ALREADY_STARTED'):self.run_entry()
        self.assertEqual(self.run_entry('resume')['status'],'synthetic-dispatch-intercepted')
        self.assertEqual(self.fixture.path.read_bytes(),original)
        self.assertFalse(self.calls[0][1]['recover_install'])


if __name__=='__main__':unittest.main()
