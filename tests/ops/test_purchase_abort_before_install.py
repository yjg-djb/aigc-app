"""Original locks, claims and containment; explicit daemon and health fixtures."""
import copy
import types
import unittest
import test_purchase_stopped_writers as F

A=F.F.F.load(F.F.F.ROOT/'ops/designer-orders/purchase-abort-before-install.py')


class ReturnTests(F.WritersTests):
    def setUp(self):
        super().setUp()
        self.patch(A,'I',F.F.M);self.patch(A,'P',F.F.P)
        self.C.write_new(self.s.path,self.C.canonical(self.s.record),0o400)
        self.database('app-db');self.database('identity-db')
        self.C.write_new(self.C.PRIVATE/'purchase-backup-intent.json',self.C.canonical(dict(
            format='ido-designer-backup-intent-v1',scope=self.scope,
            scopeSha256=A.P.F.B.digest(dict(format='ido-designer-backup-scope-v1',**self.scope)))),0o400)
        self.mutations=[];self.messages=[];self.fail_after_remove=False;self.health_ok=True
        self.C.docker=self.daemon
        self.C.fsync_directory=lambda path:None
        original=self.C.command
        def command(args,**kwargs):
            if args[:2]==['/usr/bin/systemctl','start']:
                self.assertEqual(args[2:], [self.fixture.runtime.U.MAIN]);self.mutations.append('start')
                self.fixture.running=True
                return b''
            return original(args,**kwargs)
        self.C.command=command
        gate=self.fixture.runtime.gate
        gate.DIRECTORY=self.C.PRIVATE/'fixture-admission';gate.DIRECTORY.mkdir()
        gate.RECORD=b'{"fixture":"owned-gate"}'
        def opened():
            path=gate.DIRECTORY/'open.json'
            if not path.exists():return False
            self.assertEqual(self.C.read(path,mode=0o444),gate.RECORD);return True
        gate.verify=opened
        self.original_records={p.name:p.read_bytes() for p in self.C.PRIVATE.glob('*.json')}

    def daemon(self,args,**kwargs):
        if args[:2]==['container','stop']:
            self.assertEqual(args[2:4],['--time','30']);self.mutations.append(('stop',args[-1]))
            self.containers[args[-1]]['State']=self.state('exited');return b''
        if args[:2]==['container','rm']:
            self.assertEqual(len(args),3);self.mutations.append(('rm',args[-1]));del self.containers[args[-1]]
            if self.fail_after_remove:self.fail_after_remove=False;raise TimeoutError('lost remove response')
            return b''
        return F.WritersTests.docker(self,args,**kwargs)

    def returning(self):
        value=A.ReturnBeforeInstall(self.context,self.s.directory,self.messages.append)
        def ready(which,opened):
            self.assertEqual(which,'before');self.assertTrue(self.fixture.running)
            self.assertEqual(self.fixture.runtime.gate.verify(),opened)
            if not self.health_ok:raise ValueError('fixture-unhealthy')
            return True
        value.health=types.SimpleNamespace(verify_ready=ready)
        return value

    def test_return_after_expiry_preserves_original_records_and_never_installs(self):
        self.fixture.now.update(uptime=3000,wall=3900)
        result=self.returning().run()
        self.assertEqual(result['status'],'purchase-update-aborted-original-service-restored')
        self.assertFalse(result['purchaseInstalled']);self.assertEqual(self.mutations.count('start'),1)
        self.assertEqual(len([m for m in self.mutations if isinstance(m,tuple)]),4)
        self.assertTrue(all((self.C.PRIVATE/name).read_bytes()==raw for name,raw in self.original_records.items()))
        self.assertEqual(self.returning().run(),result);self.assertEqual(self.mutations.count('start'),1)

    def test_install_claim_or_worker_blocks_before_database_stop(self):
        path=self.C.PRIVATE/'purchase-worker-dispatch.json';self.C.write_new(path,b'{}',0o400)
        with self.assertRaisesRegex(ValueError,'INSTALLATION_MAY_HAVE_STARTED'):self.returning()
        path.unlink()
        self.containers['c'*64]=dict(Config={'Labels':{'io.ido.purchase-migration.plan':'a'*64}},State=self.state(),Mounts=[])
        with self.assertRaisesRegex(ValueError,'WORKER_PRESENT'):self.returning()
        self.assertEqual(self.mutations,[])

    def test_extra_owner_refuses_and_lost_remove_recovers_without_force(self):
        extra=copy.deepcopy(self.containers['7'*64]);extra['Id']='c'*64;self.containers['c'*64]=extra
        with self.assertRaises(ValueError):self.returning().run()
        self.assertEqual(self.mutations,[]);del self.containers['c'*64]
        self.fail_after_remove=True
        with self.assertRaises(TimeoutError):self.returning().run()
        self.assertEqual(self.returning().run()['status'],'purchase-update-aborted-original-service-restored')
        self.assertEqual(len([m for m in self.mutations if isinstance(m,tuple) and m[0]=='rm']),2)

    def test_failed_health_leaves_gate_closed_without_repeated_start(self):
        self.health_ok=False
        with self.assertRaises(ValueError):self.returning().run()
        self.assertFalse(self.fixture.runtime.gate.verify());self.assertEqual(self.mutations.count('start'),1)
        self.health_ok=True
        self.assertEqual(self.returning().run()['status'],'purchase-update-aborted-original-service-restored')
        self.assertEqual(self.mutations.count('start'),1)

    def test_failed_open_health_recloses_original_gate(self):
        value=self.returning()
        def ready(which,opened):
            if opened:raise ValueError('post-open-health-failed')
            return True
        value.health=types.SimpleNamespace(verify_ready=ready)
        with self.assertRaisesRegex(ValueError,'post-open-health-failed'):value.run()
        self.assertFalse(self.fixture.runtime.gate.verify())
        self.assertTrue(value.exists('preinstall-return-open-intent'))
        self.assertFalse(value.exists('preinstall-return-complete'))
        self.assertEqual(self.returning().run()['status'],'purchase-update-aborted-original-service-restored')
        self.assertEqual(self.mutations.count('start'),1)

    def test_second_database_mismatch_blocks_before_either_stop(self):
        self.containers['8'*64]['Config']['Cmd']=['foreign']
        with self.assertRaises(ValueError):self.returning().run()
        self.assertEqual(self.mutations,[])


# Inherit fixture helpers only; the writer suite itself is run independently.
for name in list(F.WritersTests.__dict__):
    if name.startswith('test_') and name not in ReturnTests.__dict__:setattr(ReturnTests,name,None)

if __name__=='__main__':unittest.main()
