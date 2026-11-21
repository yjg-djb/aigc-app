"""Real private files/flock and local systemd; business commands explicitly stubbed."""
import copy,fcntl,json,os,socket,subprocess,tempfile,types,unittest,uuid
from pathlib import Path
from unittest.mock import Mock,patch
import production_background_tasks as T
import periodic_job_entry as E
import periodic_job_actions as A
import production_runtime_guardian as G

class EntryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir='/run',prefix='ido-periodic-test-');self.root=Path(self.tmp.name)
        self.op=str(uuid.uuid4());self.pins={'template':'a'*64,'manifest':'b'*64}
        self.runtime=self.root/'runtime';self.runtime.mkdir();(self.runtime/'code').write_bytes(b'fixture')
        self.owner=self.root/'owner';self.owner.mkdir();os.chown(self.owner,1000,1000)
        self.ids={'app-db':'c'*64,'identity-db':'d'*64,'api':'e'*64}
        state=self.owner/'state.json';state.write_bytes(E.canonical(dict(runtimeTemplateSha256=self.pins['template'],pending=None,resources={'container':self.ids})));os.chown(state,1000,1000)
        # Process identity is real root here; production factory separately requires UID 1000.
        self.process=dict(E.process(os.getpid(),0),invocationId='f'*32)
        self.lock=self.root/'lock';self.lock.touch(mode=0o600);s=self.lock.stat()
        self.gate=self.root/'admission';self.gate.mkdir();(self.gate/'open.json').write_bytes(b'open')
        self.grant=self.root/'grant';self.grant.write_bytes(E.canonical(dict(format='ido-launch0149-runtime-grant-v1',executionId=E.ID,operationId=self.op,runtimePins=self.pins,process=self.process,scope='same-process-until-stop',coldStartAuthorized=False)))
        self.record=self.root/'guardian';self.record.mkdir()
        (self.record/'runtime-accepted.json').write_bytes(E.canonical(dict(grantSha256=E.sha(self.grant.read_bytes()))))
        (self.record/'lease-released.json').write_bytes(E.canonical(dict(status='released-after-accepted-handoff')))
        self.data=self.root/'runs';self.data.mkdir(mode=0o700);self.hook=self.root/'hook';self.hook.write_bytes(b'hook')
        self.cfg=dict(operationId=self.op,executionId=E.ID,runtimePins=self.pins,ownerProcess=self.process,guardianProcess=self.process,
            ownerUnit='fixture-owner.service',guardianUnit='ido-launch0149-guardian-'+uuid.UUID(self.op).hex+'.service',
            lockPath=str(self.lock),lockIdentity=[s.st_dev,s.st_ino],admissionDirectory=str(self.gate),admissionRecordHex=b'open'.hex(),grantPath=str(self.grant),
            guardianRecord=str(self.record),runtimeDirectory=str(self.runtime),runtimeFiles={'code':E.sha(b'fixture')},ownerDirectory=str(self.owner),containerIds=self.ids,
            renewalHook=str(self.hook),renewalHookSha256=E.sha(b'hook'),dataDirectory=str(self.data))
        self.files={n:b'# explicit fixture\n' for n in set(T.SOURCES)|{'journal-control.mjs'}}
        self.pkgdir=self.root/'package';self.pkgdir.mkdir()
        rendered=T.render(self.cfg,self.files,self.pkgdir)
        for n,b in dict(self.files,**{'capsule.json':rendered['capsule']}).items():(self.pkgdir/n).write_bytes(b)
        self.pkg=E.Package(self.pkgdir/'capsule.json',E.sha(rendered['capsule']))
        self.manager=patch.object(E,'manager',return_value=dict(MainPID=str(os.getpid()),InvocationID='f'*32,ActiveState='active',Restart='no',NRestarts='0',RuntimeMaxUSec='infinity'))
        self.manager.start()
    def tearDown(self):self.manager.stop();self.tmp.cleanup()
    def job(self):return E.Job(self.pkg,'prune')
    def test_real_lock_busy_does_not_create_intent(self):
        fd=os.open(self.lock,os.O_RDWR);fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        try:
            with self.assertRaises(BlockingIOError):self.job().execute()
            self.assertEqual(list(self.data.iterdir()),[])
        finally:os.close(fd)
    def test_valid_files_process_and_lock(self):
        j=self.job();j.acquire()
        try:
            self.assertEqual(fcntl.fcntl(j.lock,fcntl.F_GETFL) & os.O_ACCMODE,os.O_RDONLY)
            self.assertTrue(j.guard())
        finally:os.close(j.lock)
    def test_gate_revocation_prevents_action(self):
        (self.gate/'open.json').unlink()
        with self.assertRaises(FileNotFoundError):self.job().execute()
        self.assertEqual(list(self.data.iterdir()),[])
    def test_source_replacement_refuses(self):
        (self.runtime/'code').write_bytes(b'changed')
        with self.assertRaisesRegex(ValueError,'RUNTIME_CHANGED'):self.job().execute()
    def test_symlink_source_refuses(self):
        p=self.runtime/'code';p.unlink();p.symlink_to(self.hook)
        with self.assertRaises(OSError):self.job().execute()
    def test_lock_inode_replacement_refuses(self):
        old=self.root/'old';self.lock.rename(old);self.lock.touch(mode=0o600)
        with self.assertRaisesRegex(ValueError,'LOCK_CHANGED'):self.job().execute()
    def test_process_restart_refuses(self):
        with patch.object(E,'manager',return_value=dict(MainPID='1',InvocationID='f'*32,ActiveState='active',Restart='no',NRestarts='0')):
            with self.assertRaisesRegex(ValueError,'LIVE_PROCESS'):self.job().execute()
    def test_unaccepted_handoff_refuses(self):
        (self.record/'lease-released.json').unlink()
        with self.assertRaises(FileNotFoundError):self.job().execute()
    def test_complete_writes_durable_receipt(self):
        actions=types.SimpleNamespace(run=Mock(return_value={'status':'fixture-complete'}))
        with patch.object(self.pkg,'load',return_value=actions):self.assertEqual(self.job().execute(),{'status':'fixture-complete'})
        folders=list(self.data.iterdir());self.assertEqual(len(folders),1);self.assertTrue((folders[0]/'complete.json').is_file())
    def test_failure_latches_and_never_replays(self):
        actions=types.SimpleNamespace(run=Mock(side_effect=ValueError('FIXTURE_FAILURE')))
        with patch.object(self.pkg,'load',return_value=actions):
            with self.assertRaisesRegex(ValueError,'FIXTURE_FAILURE'):self.job().execute()
            with self.assertRaisesRegex(ValueError,'PREVIOUS_FAILURE'):self.job().execute()
        self.assertEqual(actions.run.call_count,1)
    def test_killed_intent_never_replays(self):
        prior=self.data/('prune-'+uuid.uuid4().hex);prior.mkdir();(prior/'intent.json').write_bytes(b'{}')
        with self.assertRaisesRegex(ValueError,'INCOMPLETE_PREVIOUS_JOB'):self.job().execute()
    def test_post_action_revocation_cannot_write_success(self):
        def action(_):(self.gate/'open.json').unlink();return {'status':'fixture'}
        with patch.object(self.pkg,'load',return_value=types.SimpleNamespace(run=action)):
            with self.assertRaises(FileNotFoundError):self.job().execute()
        self.assertTrue((self.data/'blocked-prune.json').exists());self.assertFalse(list(self.data.glob('*/complete.json')))

class ContractTests(unittest.TestCase):
    def test_real_maintenance_to_runtime_identity(self):
        p=dict(pid=50,startTicks=90,bootId='boot',uids=[1000]*4,gids=[1000]*4,invocationId='a'*32)
        self.assertEqual(G.K.runtime_identity(p),dict(pid=50,uid=1000,startTicks=90,bootId='boot',invocationId='a'*32))
        p['uids'][1]=0
        with self.assertRaisesRegex(ValueError,'RUNTIME_PROCESS_IDENTITY'):G.K.runtime_identity(p)
    def test_formal_factory_installs_real_task_controller(self):
        c=object();package=object();actor=object();exchange=object();tasks=object()
        with patch.object(T,'BackgroundTasks',return_value=tasks) as factory,patch.object(G,'ProductionGuardian',return_value='fixture') as guardian:
            self.assertEqual(G.from_context(c,package,actor,exchange=exchange),'fixture')
        factory.assert_called_once_with(c);guardian.assert_called_once_with(c,package,actor,tasks=tasks,exchange=exchange)
    def test_retention_database_and_thresholds_are_fixed(self):
        sql=A.prune_sql(T.host_controls.RETENTION_DATABASE_SYSTEM_IDENTIFIER)
        self.assertIn(b"'7683155203019587622'",sql);self.assertIn(b"interval '30 days'",sql);self.assertIn(b"interval '90 days'",sql)
        self.assertIn(b'pg_advisory_xact_lock',sql);self.assertTrue(sql.startswith(b'BEGIN;') and sql.endswith(b'COMMIT;\n'))
        for invalid in ('', '12x', '1\' OR true', None):
            with self.assertRaisesRegex(ValueError,'RETENTION_SYSTEM_IDENTIFIER'):A.prune_sql(invalid)
    def test_retention_uses_authoritative_container_and_bounded_command(self):
        cfg=dict(containerIds={'app-db':'a'*64},databases={'app-db':dict(user='dbuser',database='dbname',retentionSystemIdentifier='37')})
        job=types.SimpleNamespace(cfg=cfg,run_command=Mock(return_value=b'{"pruned":2,"viewingHistoryPruned":3}'))
        with patch.object(A,'inspect_sources',return_value=True):result=A.prune(job)
        self.assertEqual(result['pruned'],2);args,kwargs=job.run_command.call_args
        self.assertEqual(args[1],A.prune_sql('37'));self.assertIn('a'*64,args[0]);self.assertEqual(kwargs['timeout'],60)
    def test_invalid_prune_result_is_failure(self):
        cfg=dict(containerIds={'app-db':'a'*64},databases={'app-db':dict(user='dbuser',database='dbname',retentionSystemIdentifier='37')})
        job=types.SimpleNamespace(cfg=cfg,run_command=Mock(return_value=b'{"pruned":-1,"viewingHistoryPruned":0}'))
        with patch.object(A,'inspect_sources',return_value=True):
            with self.assertRaisesRegex(ValueError,'PRUNE_RESULT'):A.prune(job)
    def test_certbot_command_is_original_and_not_implicitly_successful(self):
        job=types.SimpleNamespace(action='certbot',run_command=Mock(return_value=b''))
        self.assertTrue(A.run(job)['renewalCommandSucceeded']);job.run_command.assert_called_once_with(['/usr/bin/certbot','-q','renew','--no-random-sleep-on-renew'],timeout=1500,limit=65536)
        job.run_command.side_effect=RuntimeError('fixture failure')
        with self.assertRaises(RuntimeError):A.run(job)

class SystemdTests(unittest.TestCase):
    def exercise(self,lost_ack=False):
        self.assertNotEqual(socket.gethostname().split('.')[0],'ido-staging-app-01')
        operation=str(uuid.uuid4());guardian='ido-launch0149-guardian-'+uuid.UUID(operation).hex+'.service'
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-task-systemd-') as directory:
            root=Path(directory);private=root/'private';data=private/'runs'
            cfg=dict(operationId=operation,guardianUnit=guardian,dataDirectory=str(data))
            sources={n:b'# explicit fixture\n' for n in set(T.SOURCES)|{'journal-control.mjs'}}
            bundle=T.render(cfg,sources,root/('launch0149-tasks-'+uuid.UUID(operation).hex))
            own={guardian:('[Unit]\nDescription=Local periodic task test guardian\n[Service]\nExecStart=/usr/bin/sleep infinity\nRestart=no\n').encode(),**bundle['files']}
            target=Path('/run/systemd/system');fence=root/'old-task-fence';fence.write_bytes(b'old task remains blocked')
            c=object.__new__(T.BackgroundTasks);c.guardian=guardian;c.operation=operation;c.bundle=None;c.started=set();c.created=set()
            c.root=private;c.sources=sources;c.install=c.log=c.receipt=None;c.attempted=c.failed=c.loaded=False
            transition=types.SimpleNamespace(verify=Mock(return_value=True))
            context=types.SimpleNamespace(verify=Mock(return_value=True),newer=types.SimpleNamespace(pins={'template':'a'*64,'manifest':'b'*64},modules={'linux-admission':types.SimpleNamespace(verify=lambda:False)}),owner_start=types.SimpleNamespace(transition=transition))
            c.context=context;c._configuration=Mock(return_value=cfg)
            def authenticate():
                self.assertEqual(fence.read_bytes(),b'old task remains blocked')
                if c.install:c.install.verify()
                if c.log:c.log.check()
                return True
            c.authenticate=authenticate;actual_command=T.H.command
            def command(argv):
                result=actual_command(argv)
                if lost_ack and argv[:3]==['/usr/bin/systemctl','start','--'] and argv[-1].endswith('.timer'):raise TimeoutError('TEST_LOST_ACK')
                return result
            try:
                T.H.new_file(target/guardian,own[guardian],0o644)
                actual_command(['/usr/bin/systemctl','daemon-reload']);actual_command(['/usr/bin/systemctl','start','--',guardian])
                with patch.object(T.H,'SYSTEMD',target),patch.object(T,'PACKAGE_PARENT',root),patch.object(T.G,'notify'),patch.object(T.H,'command',side_effect=command):
                    if lost_ack:
                        with self.assertRaisesRegex(TimeoutError,'TEST_LOST_ACK'):c.restore({'fixture':True})
                        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):c.restore({'fixture':True})
                        self.assertIsNone(c.receipt);self.assertTrue(c.failed)
                    else:
                        result=c.restore({'fixture':True});self.assertTrue(c.verify(result));self.assertEqual(len(c.started),3)
                        self.assertEqual(result['status'],'release-workers-restored');self.assertEqual(len(c.created),6)
                        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):c.restore({'fixture':True})
                        for name in bundle['commands']:self.assertTrue(T.U.drained(T.U.observe(name)),name)
                    actual_command(['/usr/bin/systemctl','stop','--',guardian])
                    for name in c.created:self.assertTrue(T.U.drained(T.U.observe(name)),name)
                    self.assertEqual(fence.read_bytes(),b'old task remains blocked')
            except ValueError as error:
                if 'BACKGROUND_' in str(error):
                    details={n:T.H.configuration(n) for n in c.created}
                    self.fail(str(error)+' '+json.dumps(details,sort_keys=True))
                raise
            finally:
                created=[guardian,*sorted(c.created)]
                actual_command(['/usr/bin/systemctl','stop','--',*created])
                for name in created:
                    path=target/name;self.assertEqual(T.H.read(path),own[name]);path.unlink()
                actual_command(['/usr/bin/systemctl','daemon-reload'])
                if c.log:c.log.close()
                if c.install:c.install.close()
    def test_actual_controller_restore_readback_and_guardian_stop(self):self.exercise()
    def test_partial_timer_start_lost_ack_never_replays(self):self.exercise(lost_ack=True)

if __name__=='__main__':unittest.main(verbosity=2)
