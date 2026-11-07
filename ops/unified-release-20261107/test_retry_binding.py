"""Synthetic in-container fixtures exercise refusal cases; never export successful server records."""
import copy,hashlib,importlib.util,inspect,json,tempfile,types,unittest
from pathlib import Path
def load(path,name):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def canon(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()
sha=lambda b:hashlib.sha256(b).hexdigest()
class RetryEvidenceTests(unittest.TestCase):
    def make(self,root):
        R=load('/source/retry.py','retry');folder=root/R.ATTEMPT;folder.mkdir()
        (folder/'maintenance.py').write_bytes(Path('/original/test-entry.py').read_bytes())
        scope={'operation':'creation-review33-switch-20261107-v2','synthetic':True};initial=b'test-only-progress'
        intent=dict(scope={**scope,'operation':R.ATTEMPT},progressSha256=sha(initial));clock=dict(bootId='test',uptime=1,wall=1)
        records={'intent':intent,'failure':dict(phase='migrate-closed-database',code='UNIFIED_SCHEMA_HELPER_CHANGED',automaticRetry=False),
            'before-start-claim':dict(unit='ido-mobile-candidate-v1.service',runtime='before'),'recovered-old':{'synthetic':True},
            'incident-ledger-verified':dict(schema='0138_designer_order_intents',fullLedgerVerified=True,readOnly=True),
            'incident-recovery-complete':dict(runtime='before',servicesHealthy=True,admissionOpen=True,schema='0138_designer_order_intents',fullLedgerVerified=True,migrationsExecuted=0,databasesRestored=False),
            'incident-helper-removed':dict(container='a'*64,started=False,volumeRemoved=False),
            'incident-recovery-intent':dict(format='unified-created-helper-recovery-v1',originalIntentSha256=sha(canon(intent)),controllerSha256=R.RECOVERY_SHA,
                started=clock,windowSeconds=900,startLimit=1,onlyRuntime='before',helperId='a'*64,migrationAllowed=False,databaseRestore=False)}
        for n,v in records.items():(folder/(n+'.json')).write_bytes(canon(v))
        C=types.SimpleNamespace(PRIVATE=root,directory=lambda p:None,read=lambda p,**k:p.read_bytes(),docker=lambda *a:b'')
        h=types.SimpleNamespace(C=C,lease=lambda:True,initial_raw=initial,complete_record=lambda k:{'synthetic':True},window=types.SimpleNamespace(validate_clock=lambda c:None))
        return R,h,scope,folder
    def test_exact_recovery_is_accepted_without_mutating_history(self):
        with tempfile.TemporaryDirectory() as d:
            R,h,p,f=self.make(Path(d));before={x.name:x.read_bytes() for x in f.iterdir()}
            self.assertTrue(R.verify(h,p));self.assertEqual(before,{x.name:x.read_bytes() for x in f.iterdir()})
    def test_missing_or_changed_recovery_evidence_is_refused(self):
        for name in ('recovered-old','incident-ledger-verified','incident-recovery-complete','incident-recovery-intent','before-start-claim','failure','intent'):
            with tempfile.TemporaryDirectory() as d:
                R,h,p,f=self.make(Path(d));(f/(name+'.json')).write_bytes(b'{}')
                with self.subTest(record=name),self.assertRaises((ValueError,KeyError)):R.verify(h,p)
    def test_migration_failure_or_retained_helpers_forbid_retry(self):
        for name in ('schema-installed','incident-recovery-failed','complete','after-start-claim'):
            with tempfile.TemporaryDirectory() as d:
                R,h,p,f=self.make(Path(d));(f/(name+'.json')).write_bytes(b'{}')
                with self.assertRaises(ValueError):R.verify(h,p)
        with tempfile.TemporaryDirectory() as d:
            R,h,p,f=self.make(Path(d));h.C.docker=lambda *a:b'container-still-here'
            with self.assertRaisesRegex(ValueError,'HELPER_REMAINS'):R.verify(h,p)
    def test_changed_old_runner_forbids_retry(self):
        with tempfile.TemporaryDirectory() as d:
            R,h,p,f=self.make(Path(d));(f/'maintenance.py').write_bytes(b'wrong')
            with self.assertRaisesRegex(ValueError,'RUNNER_CHANGED'):R.verify(h,p)

class RetentionRetryTests(unittest.TestCase):
    def test_only_verified_inactive_failed_attempt_can_be_replaced(self):
        with tempfile.TemporaryDirectory() as d:
            base=Path(d);R=load('/source/retention.py','retention');R.ROOT=base/'units';R.ROOT.mkdir();R.ENTRY=b'test-new-entry'
            private=base/'private';private.mkdir();old=private/R.EARLIER[0];old.mkdir();new=private/'new-operation';new.mkdir()
            for n in ('failure','recovered-old'):(old/(n+'.json')).write_bytes(b'{}')
            (old/'maintenance.py').write_bytes(b'keep-original')
            C=types.SimpleNamespace(PRIVATE=private,read=lambda p,**k:p.read_bytes())
            h=types.SimpleNamespace(C=C,folder=new,systemctl=lambda *a:b'inactive\n')
            for path,(raw,mode) in R.own(h,old).items():
                if path.parent==R.ROOT:path.write_bytes(raw)
            R.unit_state=lambda *a:(b'disabled',b'inactive')
            R.RECOVERY_VERIFY=lambda h:True
            self.assertEqual(R.leftover(h),R.EARLIER[0])
            R.RECOVERY_VERIFY=lambda h:False
            with self.assertRaisesRegex(ValueError,'RECOVERY_UNCONFIRMED'):R.leftover(h)
            R.RECOVERY_VERIFY=lambda h:True;h.systemctl=lambda *a:b'active\n'
            with self.assertRaisesRegex(ValueError,'STILL_RUNNING'):R.leftover(h)
            self.assertEqual((old/'maintenance.py').read_bytes(),b'keep-original')
if __name__=='__main__':unittest.main()
