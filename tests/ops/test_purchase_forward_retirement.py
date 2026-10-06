"""Real stopped-writer/ownership/retirement with explicit daemon/SQL/backup fixtures."""
import copy
import types
import unittest

import test_purchase_stopped_writers as F

R=F.F.F.load(F.F.F.ROOT/'ops/designer-orders/purchase-forward-retirement.py')


class ForwardRetirementTests(unittest.TestCase):
    setUpClass=classmethod(F.WritersTests.setUpClass.__func__)
    patch=F.WritersTests.patch
    close=F.WritersTests.close
    new=F.WritersTests.new
    session=F.WritersTests.session
    database=F.WritersTests.database
    freeze=F.WritersTests.freeze
    helper=F.WritersTests.helper
    state=staticmethod(F.WritersTests.state)
    docker=F.WritersTests.docker

    def setUp(self):
        F.WritersTests.setUp(self)
        self.patch(R,'P',F.F.P)
        self.database('app-db');self.database('identity-db');self.freeze()
        self.worker_id=self.helper();self.containers[self.worker_id]['State']=self.state('exited')
        worker,_=self.boundary.worker(self.resources,self.scope)
        worker.binding=self.s.read(worker.path('binding'));self.worker=worker
        intent=dict(planSha256=worker.journal.plan_sha,stage='purchase-intent')
        worker.journal.compare_and_set(None,intent)
        worker.journal.compare_and_set(intent,dict(planSha256=worker.journal.plan_sha,stage='purchase-complete'))
        self.plan=worker.plan
        bindings={role:self.s.read(self.resources.path(role,'binding')) for role in self.resources.ROLES}
        record=dict(format='ido-purchase-database-retirement-v1',planSha256=worker.journal.plan_sha,
            bindingsSha256=R.P.F.B.digest(bindings),workerBindingSha256=R.P.F.B.digest(worker.binding))
        self.retirement_path=self.C.PRIVATE/'purchase-database-retirement.json'
        self.C.write_new(self.retirement_path,self.C.canonical(record),0o400)
        self.window_ok=self.backup_ok=self.target_ok=True
        self.counts=dict(stop=0,remove=0,target=0,backup=0,boundary=0)
        self.mutate_after_backup=None;self.lost_remove=False
        self.s.completion_window=types.SimpleNamespace(check=lambda *args:self.window_ok)
        self.s.stop.completion_window=self.s.completion_window
        full=self.s.flow.boundary
        def boundary():
            self.counts['boundary']+=1
            return full()
        self.s.flow.boundary=boundary
        def docker(args,*a,**k):
            if args[:2] in (['container','stop'],['container','rm']):
                cid=args[-1];self.assertIn(cid,('7'*64,'8'*64));self.assertTrue(self.window_ok)
                if args[1]=='stop':
                    self.assertEqual(args,['container','stop','--time','30',cid])
                    self.counts['stop']+=1;self.containers[cid]['State']=self.state('exited')
                else:
                    self.assertEqual(args,['container','rm',cid])
                    self.counts['remove']+=1;del self.containers[cid]
                    if self.lost_remove:self.lost_remove=False;raise OSError('LOST_REMOVE_REPLY')
                return b''
            return self.docker(args,**k)
        self.C.docker=docker
        owner=self
        class Engine:
            def __init__(self,*args):pass
            def verify_restore(self,*args):raise AssertionError('fixture uses explicit evidence below')
        def evidence(common,scope,guard,create,verify):
            def check(sha):
                owner.counts['backup']+=1;guard(scope)
                if not owner.backup_ok:raise ValueError('FIXTURE_BACKUP_CHANGED')
                if owner.mutate_after_backup:owner.mutate_after_backup()
                guard(scope)
                return dict(backupSha256=sha,backupAfterStop=True,backupRestoreVerified=True)
            return types.SimpleNamespace(verify=check)
        class Readback:
            def __init__(self,worker,source,credentials):self.worker,self.source=worker,source
            def __call__(self):
                owner.counts['target']+=1;self.worker.check();self.source('app-db')
                return dict(state='target' if owner.target_ok else 'source',databaseIdentity=owner.plan['databaseIdentity'],admissionOpened=False)
        self.patch(R.P.F.E,'BackupEngine',Engine);self.patch(R.P.F.H,'backup_evidence',evidence)
        self.patch(R.P.F.R,'PurchaseReadback',Readback)

    def run_forward(self):return R.retire(self.s,object(),object(),lambda:self.fail('no fixture secrets'))

    def test_releases_exact_owners_with_linear_full_boundaries(self):
        before=self.fixture.path.read_bytes();record=self.retirement_path.read_bytes()
        result=self.run_forward()
        self.assertEqual(result['status'],'purchase-databases-released')
        self.assertFalse(result['volumesRemoved']);self.assertEqual(self.counts['target'],1)
        self.assertEqual((self.counts['stop'],self.counts['remove']),(2,2))
        self.assertLess(self.counts['boundary'],80)
        self.assertEqual(self.fixture.path.read_bytes(),before);self.assertEqual(self.retirement_path.read_bytes(),record)
        self.assertIn(self.worker_id,self.containers)

    def test_changed_backup_target_worker_or_deadline_refuses_release(self):
        for flag in ('backup_ok','target_ok','window_ok'):
            setattr(self,flag,False)
            with self.subTest(flag=flag),self.assertRaises(ValueError):self.run_forward()
            setattr(self,flag,True)
        self.containers[self.worker_id]['State']=self.state('running')
        with self.assertRaises(ValueError):self.run_forward()
        self.assertEqual((self.counts['stop'],self.counts['remove']),(0,0))

    def test_post_backup_foreign_writer_is_rechecked_before_stop(self):
        def foreign():
            value=copy.deepcopy(self.containers['7'*64]);value['Id']='e'*64
            self.containers['e'*64]=value
        self.mutate_after_backup=foreign
        with self.assertRaises(ValueError):self.run_forward()
        self.assertEqual((self.counts['stop'],self.counts['remove']),(0,0))

    def test_missing_retirement_is_not_created(self):
        self.retirement_path.unlink()
        with self.assertRaises(FileNotFoundError):self.run_forward()
        self.assertFalse(self.retirement_path.exists());self.assertEqual(self.counts['stop'],0)

    def test_lost_remove_resumes_without_restarting_or_reinstalling(self):
        self.lost_remove=True
        with self.assertRaisesRegex(OSError,'LOST_REMOVE_REPLY'):self.run_forward()
        self.assertEqual(self.run_forward()['status'],'purchase-databases-released')
        self.assertEqual((self.counts['stop'],self.counts['remove'],self.counts['target']),(2,2,1))


if __name__=='__main__':unittest.main()
