import importlib.util,json,tempfile,types,unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent

def load(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
T=load('cancel-test-payment');S=load('switch')

class IdleClassificationTests(unittest.TestCase):
    keys={'jobs','pendingPayments','queries'}
    def test_only_unresolved_payments_are_reported_as_reconciliation(self):
        with self.assertRaisesRegex(ValueError,'PAYMENT_RECONCILIATION'):S.require_idle_counts(dict(jobs=0,pendingPayments=1,queries=0),self.keys)
    def test_active_queries_take_priority_and_invalid_counts_refuse(self):
        with self.assertRaisesRegex(ValueError,'ACTIVE_WORK'):S.require_idle_counts(dict(jobs=0,pendingPayments=1,queries=1),self.keys)
        for counts in [dict(jobs=0,pendingPayments=True,queries=0),dict(jobs=0),dict(jobs=0,pendingPayments=-1,queries=0)]:
            with self.assertRaisesRegex(ValueError,'COUNTERS_INVALID'):S.require_idle_counts(counts,self.keys)
        S.require_idle_counts(dict.fromkeys(self.keys,0),self.keys)

class TestVoidHostTests(unittest.TestCase):
    def host(self,**overrides):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);root=Path(tmp.name);calls=[]
        row=dict(reference='a'*64,fingerprint='b'*64,orderStatus='cancelled',orderPaymentStatus='unpaid',noAnomaly=True,expired=True,eligible=True,events=0,refunds=0,unsafeQueries=0)
        def query(sql):
            if sql=='idle':return dict(jobs=0,pendingPayments=1)
            if sql=='pending':return dict(pendingIntents=0)
            if sql==T.SNAPSHOT:return dict(candidates=[row])
            if sql==T.receipt_sql(row['reference']):return dict(status='failed',failureCode='USER_CONFIRMED_TEST_VOID',auditSaved=True,providerOutcome='not_asserted',orderStatus='cancelled',orderPaymentStatus='unpaid',remainingPending=0)
            raise AssertionError('UNEXPECTED_QUERY')
        h=types.SimpleNamespace(lease=lambda:True,selected=lambda:'before',health=types.SimpleNamespace(verify_ready=lambda *a:True),folder=root/'unstarted',live_review=lambda:True,
            db=types.SimpleNamespace(database=query,binding=lambda x:('a'*64,),allowed={},verify_idle=lambda x:True),
            db_module=types.SimpleNamespace(IDLE_SQL='idle',IDLE_KEYS={'jobs','pendingPayments'}),reader=types.SimpleNamespace(read=lambda:{}),
            C=types.SimpleNamespace(PRIVATE=root,fsync_directory=lambda p:None,canonical=lambda v:json.dumps(v).encode(),write_new=lambda p,b,mode:p.write_bytes(b),docker=lambda *a,**kw:calls.append(a)))
        for k,v in overrides.items():setattr(h,k,v)
        return h,calls,types.SimpleNamespace(PENDING_SQL='pending')
    def test_one_mutation_audited_and_repeated_invocation_is_refused(self):
        h,c,s=self.host();r=T.run(h,s,None);self.assertEqual(r['status'],'user-confirmed-test-payment-voided')
        self.assertEqual(len(c),1);self.assertTrue((h.C.PRIVATE/T.OPERATION/'complete.json').exists())
        r=T.run(h,s,None);self.assertEqual(r['code'],'TEST_VOID_ALREADY_CLAIMED_INSPECT_ONLY');self.assertEqual(len(c),1)
    def test_changed_runtime_never_mutates(self):
        h,c,s=self.host(selected=lambda:'after');r=T.run(h,s,None)
        self.assertEqual(r['databaseWrites'],0);self.assertEqual(c,[])
    def test_database_binding_change_before_dispatch_prevents_writes(self):
        h,c,s=self.host();states=iter([{},dict(changed=True)]);h.reader.read=lambda:next(states)
        r=T.run(h,s,None);self.assertEqual(r['code'],'TEST_VOID_BINDING_CHANGED');self.assertEqual(c,[])
        self.assertEqual(r['databaseWrites'],'unconfirmed')
    def test_postcommit_read_failure_never_claims_zero_writes(self):
        h,c,s=self.host();h.db.verify_idle=lambda x:(_ for _ in ()).throw(ValueError('POSTCHECK_FAILED'))
        r=T.run(h,s,None);self.assertEqual(len(c),1);self.assertEqual(r['databaseWrites'],'unconfirmed')
        self.assertFalse((h.C.PRIVATE/T.OPERATION/'complete.json').exists())
if __name__=='__main__':unittest.main(verbosity=2)
