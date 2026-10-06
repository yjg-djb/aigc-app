"""Completed unstarted-return archival uses actual recovery/lease validators."""
import types
import unittest
from unittest.mock import patch
import test_purchase_return_unstarted as F

A=F.T.A.load('purchase-archive-returned')
U=F.T.A.load('purchase-archive-unstarted')


class UnstartedArchiveTests(F.UnstartedTests):
    def setUp(self):
        super().setUp()
        self.returning().run()
        self.context.close();self.context=self.new()
        self.names=U.archive_class(A).names
        self.saved={n:(self.C.PRIVATE/n).read_bytes() for n in self.names}
        self.mutations_before=list(self.mutations)
        self.progress=self.fixture.path.read_bytes()

    def archiver(self):
        owner=self
        class HealthyRecovery(F.R.recovery_class(F.T.A)):
            def __init__(self,*args):
                super().__init__(*args)
                def health(which,opened):
                    owner.assertEqual((which,opened),('before',True))
                    owner.assertTrue(owner.fixture.running and owner.fixture.runtime.gate.verify())
                    if not owner.health_ok:raise ValueError('FIXTURE_UNHEALTHY')
                    return True
                self.health=types.SimpleNamespace(verify_ready=health)
        return U.archive_class(A)(self.context,HealthyRecovery,self.s.directory,self.messages.append)

    def preserved(self,archive):
        self.assertEqual(self.fixture.path.read_bytes(),self.progress)
        self.assertEqual(self.mutations,self.mutations_before)
        self.assertEqual({n:(archive.folder/n).read_bytes() for n in self.names},self.saved)
        self.assertFalse(any(p.name.startswith('purchase-') for p in self.C.PRIVATE.iterdir()))

    def test_all_21_records_preserved_and_repeated_observation_is_readonly(self):
        archive=self.archiver();result=archive.run()
        self.assertEqual(result['records'],21)
        self.preserved(archive)
        self.assertEqual(self.archiver().run(),result);self.preserved(archive)

    def test_partial_rename_rechecks_original_recovery_and_completes(self):
        archive=self.archiver();rename=A.os.rename;count=[]
        def interrupted(source,target):
            rename(source,target);count.append(source.name)
            if len(count)==17:raise TimeoutError('FIXTURE_RENAME_LOST')
        with patch.object(A.os,'rename',side_effect=interrupted):
            with self.assertRaises(TimeoutError):archive.run()
        self.archiver().run();self.preserved(archive)

    def test_dispatch_or_unknown_record_refuses(self):
        for name in ('worker-dispatch','unknown'):
            path=self.C.PRIVATE/('purchase-'+name+'.json');self.C.write_new(path,b'{}',0o400)
            with self.assertRaisesRegex(ValueError,'UNKNOWN_RECORD'):self.archiver().run()
            path.unlink()
        self.assertEqual(self.mutations,self.mutations_before)

    def test_missing_recovery_complete_blocks_before_archive(self):
        (self.C.PRIVATE/'purchase-preinstall-return-complete.json').unlink()
        archive=self.archiver()
        with self.assertRaises(ValueError):archive.run()
        self.assertFalse(archive.manifest.exists())

    def test_unhealthy_original_service_blocks_before_archive(self):
        self.health_ok=False;archive=self.archiver()
        with self.assertRaisesRegex(ValueError,'FIXTURE_UNHEALTHY'):archive.run()
        self.assertFalse(archive.manifest.exists())
        self.assertEqual({n:(self.C.PRIVATE/n).read_bytes() for n in self.names},self.saved)

    def test_modified_archived_plan_and_duplicate_refuse(self):
        archive=self.archiver();archive.run()
        name='purchase-plan.json';target=archive.folder/name
        self.C.write_new(self.C.PRIVATE/name,self.saved[name],0o400)
        with self.assertRaisesRegex(ValueError,'MISSING_OR_DUPLICATED'):self.archiver().run()
        (self.C.PRIVATE/name).unlink()
        target.chmod(0o600);target.write_bytes(self.saved[name]+b' ');target.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'RECORD_CHANGED'):self.archiver().run()

    def test_new_executor_accepts_archived_namespace_without_changing_progress(self):
        archive=self.archiver();archive.run();self.context.close()
        executor=F.T.A.load('purchase-execution')
        self.patch(executor,'I',F.T.A.I);self.patch(executor,'P',F.T.A.P)
        runtime,_=self.fixture.runtime.public_files()
        services=runtime['template']['compose']['services']
        backup=types.SimpleNamespace(SOURCES={short:(role,services[role]['environment']['POSTGRES_USER'],
            services[role]['environment']['POSTGRES_DB'],services[role]['image'])
            for role,short in (('app-db','app'),('identity-db','identity'))})
        called=[]
        def before_stop(session,*args,**kwargs):
            self.assertEqual(session.directory,'/verified/next-purchase')
            self.assertTrue(session.preflight());self.assertFalse(session.path.exists())
            called.append(True)
            return dict(status='fixture-before-new-stop')
        self.patch(executor.F,'complete',before_stop)
        result=executor.execute(self.C,lambda:True,'/verified/next-purchase',backup,mode='apply')
        self.assertEqual(result['status'],'fixture-before-new-stop');self.assertEqual(called,[True])
        self.preserved(archive)


for name in dir(F.UnstartedTests):
    if name.startswith('test_') and name not in UnstartedArchiveTests.__dict__:setattr(UnstartedArchiveTests,name,None)

if __name__=='__main__':unittest.main()
