"""Real return records/lock, with explicit daemon and health fixtures."""
import types
import unittest
from unittest.mock import patch

import test_purchase_abort_before_install as F

M=F.F.F.F.load(F.F.F.F.ROOT/'ops/designer-orders/purchase-archive-returned.py')


class ArchiveTests(F.ReturnTests):
    def setUp(self):
        super().setUp()
        self.returning().run()
        # Retry is a new process after the completed return, not a still-bound
        # purchase session. Reacquire the actual existing lock as the entry does.
        self.context.close();self.context=self.new()
        self.saved={name:(self.C.PRIVATE/name).read_bytes() for name in M.NAMES}
        self.prior_mutations=list(self.mutations)
        self.progress=self.fixture.path.read_bytes()

    def archiver(self):
        def factory(inputs,directory,report):
            value=F.A.ReturnBeforeInstall(inputs,directory,report)
            def ready(which,opened):
                self.assertEqual((which,opened),('before',True))
                self.assertTrue(self.fixture.running and self.fixture.runtime.gate.verify())
                if not self.health_ok:raise ValueError('FIXTURE_UNHEALTHY')
                return True
            value.health=types.SimpleNamespace(verify_ready=ready)
            return value
        return M.ArchiveReturned(self.context,factory,self.s.directory,self.messages.append)

    def assert_preserved(self,archive):
        self.assertEqual(self.mutations,self.prior_mutations)
        self.assertEqual(self.fixture.path.read_bytes(),self.progress)
        self.assertTrue(self.fixture.runtime.gate.verify())
        self.assertEqual({name:(archive.folder/name).read_bytes() for name in M.NAMES},self.saved)
        self.assertFalse(any(p.name.startswith('purchase-') for p in self.C.PRIVATE.iterdir()))

    def test_archive_preserves_all_bytes_and_repeat_never_stops_service(self):
        archive=self.archiver();result=archive.run()
        self.assertEqual(result['status'],'purchase-returned-attempt-archived')
        self.assertEqual(result['records'],15)
        self.assert_preserved(archive)
        self.assertEqual(self.archiver().run(),result)
        self.assert_preserved(archive)

    def test_new_executor_accepts_archived_namespace_on_same_progress(self):
        archive=self.archiver();archive.run();self.context.close()
        E=F.F.F.F.load(F.F.F.F.ROOT/'ops/designer-orders/purchase-execution.py')
        self.patch(E,'I',F.A.I);self.patch(E,'P',F.A.P)
        runtime,_=self.fixture.runtime.public_files()
        services=runtime['template']['compose']['services']
        backup=types.SimpleNamespace(SOURCES={short:(role,services[role]['environment']['POSTGRES_USER'],
            services[role]['environment']['POSTGRES_DB'],services[role]['image'])
            for role,short in (('app-db','app'),('identity-db','identity'))})
        called=[]
        def intercept(session,*args,**kwargs):
            self.assertEqual(session.directory,'/verified/new-purchase')
            self.assertTrue(session.preflight())
            self.assertFalse(session.path.exists())
            called.append(True)
            return dict(status='fixture-before-new-stop')
        self.patch(E.F,'complete',intercept)
        result=E.execute(self.C,lambda:True,'/verified/new-purchase',backup,mode='apply')
        self.assertEqual(result['status'],'fixture-before-new-stop');self.assertEqual(called,[True])
        self.assert_preserved(archive)

    def test_lost_rename_reply_resumes_same_archive(self):
        archive=self.archiver();rename=M.os.rename
        moved=[]
        def interrupted(source,target):
            rename(source,target);moved.append(source.name)
            if len(moved)==3:raise TimeoutError('FIXTURE_LOST_RENAME_REPLY')
        with patch.object(M.os,'rename',interrupted):
            with self.assertRaisesRegex(TimeoutError,'LOST_RENAME_REPLY'):archive.run()
        self.assertEqual(len(moved),3)
        self.assertFalse(archive.complete.exists())
        self.assertEqual(self.mutations,self.prior_mutations)
        self.archiver().run()
        self.assert_preserved(archive)

    def test_health_failure_keeps_original_records_before_archive(self):
        self.health_ok=False;archive=self.archiver()
        with self.assertRaisesRegex(ValueError,'FIXTURE_UNHEALTHY'):archive.run()
        self.assertFalse(archive.manifest.exists())
        self.assertEqual({name:(self.C.PRIVATE/name).read_bytes() for name in M.NAMES},self.saved)
        self.assertEqual(self.mutations,self.prior_mutations)

    def test_any_install_or_unknown_record_blocks_before_archive(self):
        for name in ('purchase-plan.json','purchase-worker-dispatch.json','purchase-unknown.json'):
            path=self.C.PRIVATE/name;self.C.write_new(path,b'{}',0o400)
            with self.assertRaisesRegex(ValueError,'UNKNOWN_RECORD'):self.archiver().run()
            path.unlink()
        self.assertEqual({name:(self.C.PRIVATE/name).read_bytes() for name in M.NAMES},self.saved)

    def test_changed_or_duplicate_original_record_never_becomes_new_attempt(self):
        archive=self.archiver();archive.run()
        name=M.NAMES[0];path=self.C.PRIVATE/name
        self.C.write_new(path,self.saved[name],0o400)
        with self.assertRaisesRegex(ValueError,'MISSING_OR_DUPLICATED'):self.archiver().run()
        path.unlink();archived=archive.folder/name
        archived.chmod(0o600);archived.write_bytes(self.saved[name]+b' ');archived.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'RECORD_CHANGED'):self.archiver().run()
        self.assertEqual(self.mutations,self.prior_mutations)

    def test_missing_return_receipt_and_foreign_archive_symlink_refuse(self):
        path=self.C.PRIVATE/'purchase-preinstall-return-complete.json';path.unlink()
        with self.assertRaisesRegex(ValueError,'MISSING_OR_DUPLICATED'):self.archiver().run()
        self.C.write_new(path,self.saved[path.name],0o400)
        archive=self.archiver();archive.folder.parent.symlink_to(self.C.PRIVATE,target_is_directory=True)
        with self.assertRaises((ValueError,OSError)):archive.run()
        self.assertEqual(self.mutations,self.prior_mutations)


for name in dir(F.ReturnTests):
    if name.startswith('test_') and name not in ArchiveTests.__dict__:setattr(ArchiveTests,name,None)

if __name__=='__main__':unittest.main()
