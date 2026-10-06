"""Real session/backup-record/worker binding logic with explicit daemon fixtures."""
import copy
import types
import unittest
from unittest.mock import patch

import test_purchase_session as FIX

P = FIX.P


class RetirementTests(unittest.TestCase):
    setUpClass = classmethod(FIX.SessionTests.setUpClass.__func__)
    tearDown = FIX.SessionTests.tearDown
    command = FIX.SessionTests.command
    patch = FIX.SessionTests.patch
    new = FIX.SessionTests.new
    run_session = FIX.SessionTests.run_session

    def setUp(self):
        FIX.SessionTests.setUp(self)
        self.session = self.new()
        self.run_session(self.session)
        self.flow = self.session.flow
        self.plan = self.flow.frozen()['plan']
        self.target_calls = self.db_stops = self.removes = 0
        self.lost_remove = self.worker_running = self.leftover_reader = False
        self.target_ok = True
        self.db = {role:dict(present=True,running=True) for role in ('app-db','identity-db')}
        bindings = {role:dict(role=role,executionId=self.common.ID,scopeSha256='9'*64,
            containerId=str(index)*64,image='sha256:'+'8'*64,
            environment=['POSTGRES_USER=synthetic','POSTGRES_DB='+role.replace('-','_')])
            for index,role in enumerate(self.db,1)}
        owner = self
        def source(role):
            b=bindings[role]
            return dict(containerId=b['containerId'],image=b['image'],user='synthetic',database=role.replace('-','_'))
        def verify(role,allow_exited=False):
            value=self.db[role]
            if not value['present'] or (not value['running'] and not allow_exited):raise ValueError('FIXTURE_DB_UNAVAILABLE')
        def released(role):
            if self.db[role]['present']:raise ValueError('FIXTURE_VOLUME_ATTACHED')
            return True
        self.handoff=types.SimpleNamespace(C=self.common,sources={role:types.SimpleNamespace(binding=bindings[role],
            guard=lambda:None,verify=lambda allow_exited=False,role=role:verify(role,allow_exited)) for role in bindings},
            released_volume=released,verify_released=lambda:all(not value['present'] for value in self.db.values()))
        previous=P.PurchaseDatabaseTakeover
        class Resources(previous):
            def reopen(self):
                super().reopen()
                return owner.handoff
            def source(self,role):
                verify(role)
                return source(role)
        self.patch(P,'PurchaseDatabaseTakeover',Resources)
        def inspect(kind,identifier):
            if kind=='image':return dict(Id=self.plan['image'],Config=dict(Labels={},Env=[]))
            role=next(r for r,b in bindings.items() if b['containerId']==identifier)
            return dict(State=dict(Status='running' if self.db[role]['running'] else 'exited',
                Running=self.db[role]['running'],ExitCode=0))
        self.common.inspect=inspect
        self.common.docker=self.docker
        journal=self.flow.journal(self.flow.frozen())
        worker=P.F.W.PurchaseWorker(self.common,journal,self.plan,source('app-db'),'/verified/purchase',lambda:True,self.flow.boundary)
        self.worker=worker
        worker.binding={**worker.spec,'containerId':'7'*64}
        for suffix,value in [('create',dict(format='ido-purchase-worker-create-v1',spec=worker.spec)),
            ('binding',worker.binding),('dispatch',dict(format='ido-purchase-worker-dispatch-v1',binding=worker.binding))]:
            path=worker.path(suffix)
            if path.exists():path.unlink()  # Replace only the earlier install fixture's dispatch.
            self.common.write_new(path,self.common.canonical(value),0o400)
        self.patch(P.R.W,'container_state',lambda common,binding:dict(Status='running' if self.worker_running else 'exited',
            Running=self.worker_running,Restarting=False,Paused=False))
        class Readback:
            def __init__(self,worker,read_source,credentials):
                self.worker,self.read_source=worker,read_source
            def __call__(self):
                owner.target_calls+=1
                self.worker.check();self.read_source('app-db')
                return dict(state='target' if owner.target_ok else 'source',databaseIdentity=owner.plan['databaseIdentity'],admissionOpened=False)
        self.patch(P.F.R,'PurchaseReadback',Readback)

    def docker(self,args,**kwargs):
        if any('io.ido.mobile-candidate-deployment=' in arg for arg in args):return b''
        if any('schema-readback' in arg for arg in args):return b'reader' if self.leftover_reader else b''
        if args[:2]==['container','ls']:
            identifier=args[-1].split('=',1)[1]
            role='app-db' if identifier=='1'*64 else 'identity-db'
            return identifier.encode() if self.db[role]['present'] else b''
        identifier=args[-1];role='app-db' if identifier=='1'*64 else 'identity-db'
        if args[:2]==['container','stop']:
            self.db_stops+=1;self.db[role]['running']=False;return b''
        if args[:2]==['container','rm']:
            self.removes+=1;self.db[role]['present']=False
            if self.lost_remove:
                self.lost_remove=False;raise OSError('FIXTURE_REMOVE_REPLY_LOST')
            return b''
        raise AssertionError(args)

    def retire(self,session=None):
        return (session or self.session).retire(object(),self.host_key,self.credentials)

    def test_release_then_resume_uses_original_receipt_no_restart_or_query(self):
        result=self.retire()
        self.assertEqual(result['status'],'purchase-databases-released')
        self.assertFalse(result['volumesRemoved']);self.assertFalse(result['releaseReady'])
        self.assertEqual((self.db_stops,self.removes,self.target_calls),(2,2,1))
        self.assertEqual(self.retire(self.new()),result)
        self.assertEqual((self.db_stops,self.removes,self.target_calls,self.dumps,self.installs),(2,2,1,1,1))
        with self.assertRaises(ValueError):self.run_session(self.new())
        self.assertEqual(self.ensure_count,1)

    def test_lost_remove_reply_resumes_without_source_query_or_double_remove(self):
        self.lost_remove=True
        with self.assertRaises(OSError):self.retire()
        self.retire(self.new())
        self.assertEqual((self.db_stops,self.removes,self.target_calls),(2,2,1))

    def test_source_schema_and_worker_residuals_prevent_any_stop(self):
        self.target_ok=False
        with self.assertRaises(ValueError):self.retire()
        self.target_ok=True
        for field in ('worker_running','leftover_reader'):
            setattr(self,field,True)
            with self.assertRaises(ValueError):self.retire()
            setattr(self,field,False)
        self.assertEqual((self.db_stops,self.removes),(0,0))

    def test_changed_worker_claim_refused_before_target_or_stop(self):
        path=self.worker.path('dispatch')
        path.chmod(0o600);path.write_bytes(b'{}');path.chmod(0o400)
        with self.assertRaises(ValueError):self.retire()
        self.assertEqual((self.db_stops,self.removes,self.target_calls),(0,0,0))

    def test_missing_backup_or_expired_window_cannot_release(self):
        self.restore_ok=False
        with self.assertRaises(ValueError):self.retire()
        self.restore_ok=True;self.now.update(uptime=1901,wall=2801)
        with self.assertRaises(ValueError):self.retire()
        self.assertEqual((self.db_stops,self.removes),(0,0))

    def test_receipt_tampering_and_legacy_stage_refused(self):
        self.lost_remove=True
        with self.assertRaises(OSError):self.retire()
        path=self.root/'purchase-database-retirement.json';raw=path.read_bytes()
        path.chmod(0o600);path.write_bytes(b'{}');path.chmod(0o400)
        with self.assertRaises(ValueError):self.retire()
        path.chmod(0o600);path.write_bytes(raw);path.chmod(0o400)
        self.progress.value['purchaseMigration']['events'][-1]['entry']['stage']='migration-complete'
        self.progress.path.write_bytes(self.common.canonical(self.progress.value))
        with self.assertRaises(ValueError):self.retire()
        self.assertEqual((self.db_stops,self.removes),(1,1))


if __name__=='__main__':unittest.main()
