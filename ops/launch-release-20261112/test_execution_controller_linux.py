"""Explicit orchestration doubles; actual local notify/socket/files/flock/systemd."""
import contextlib,fcntl,json,os,socket,subprocess,tempfile,time,types,unittest,uuid
from pathlib import Path
from unittest.mock import Mock,patch
import execution_bundle as E
import host_execution_controller as C
import host_execution_entry as Entry
import production_owner_v2 as V
import production_runtime_guardian as P

class FlowTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir='/run',prefix='ido-execution-flow-');self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name)
        self.events=[];self.operation=str(uuid.uuid4());self.p=types.SimpleNamespace(root=self.root,digest='a'*64,value=dict(operationId=self.operation,actor=str(uuid.uuid4())),recheck=lambda:True)
        self.context=types.SimpleNamespace(verify=lambda:True,close=lambda:self.events.append('close'),prefix=types.SimpleNamespace(run=lambda:self.event('prefix',dict(status='old-runtime-stopped-and-template-handed-off'))))
        self.guard=types.SimpleNamespace(authenticate_start=lambda c:True,configure=lambda:self.event('configure'),run=lambda:self.event('runtime','fixture-finished'))
        self.prepared=dict(prepared=dict(productionHostVerified=True),verify=lambda **kw:True,baseline=object(),proof=object(),files={},pins={},source={n:b'fixture' for n in C.X.D.MODULES},inputs={'release-prepare-inputs/recipient-public.json':b'fixture'},command=lambda *a,**k:b'{}')
    def event(self,name,value=None):self.events.append(name);return value
    def flow(self,fail=None,idle_pulses=0):
        def assemble(*a,**kw):self.assertEqual(kw['operation'],self.operation);return self.context
        def scope(*a):self.event('scope')
        def prepare(c,*a,**k):
            self.event('owner-prepared');self.assertIs(c,self.context);self.assertIs(k['authenticate_release'],self.guard.authenticate_start)
            def start(**kw):
                for _ in range(idle_pulses):self.assertIs(kw['pulse'](),True)
                return self.event('owner-start',{'fixture':True})
            return types.SimpleNamespace(start=start)
        if fail:self.context.prefix.run=lambda:self.event('prefix',dict(status='unknown'))
        with patch.object(C,'notify_ready'),patch.object(C.X,'assemble',side_effect=assemble),patch.object(C.S,'prepare_package',side_effect=lambda c:self.event('owner-package')),patch.object(C,'maintenance_scope',side_effect=scope),patch.object(C,'RecoveryExchange'),patch.object(P,'from_context',return_value=self.guard),patch.object(V,'prepare_start',side_effect=prepare):return C.run(self.p,self.prepared)
    def test_formal_sequence_installs_stop_scope_before_prefix(self):
        self.assertEqual(self.flow(),'fixture-finished');self.assertEqual(self.events,['owner-package','scope','prefix','owner-prepared','owner-start','configure','runtime','close'])
    def test_idle_startup_pulse_does_not_repeat_authorization_before_accept(self):
        self.context.verify=Mock(side_effect=AssertionError('idle pulse is not an authority action'))
        with patch.object(C.G,'notify') as notify:
            self.assertEqual(self.flow(idle_pulses=3),'fixture-finished')
            notify.assert_called_once()
        self.context.verify.assert_not_called()
    def test_unconfirmed_prefix_cannot_start_new_owner(self):
        with self.assertRaisesRegex(ValueError,'PREFIX_UNCONFIRMED'):self.flow(fail=True)
        self.assertEqual(self.events,['owner-package','scope','prefix','close']);self.assertTrue((self.root/'failure.json').is_file())
    def test_fixture_candidate_cannot_enter_production(self):
        self.prepared['prepared']['productionHostVerified']=False
        with patch.object(C.X,'assemble') as build,self.assertRaisesRegex(ValueError,'PREPARED'):C.run(self.p,self.prepared)
        build.assert_not_called()
    def test_notify_reaches_exact_socket(self):
        path=self.root/'notify'
        with socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM) as channel:
            channel.bind(str(path));channel.settimeout(1)
            with patch.dict(os.environ,{'NOTIFY_SOCKET':str(path)}):C.notify_ready()
            self.assertEqual(channel.recv(100),b'READY=1')

class ExchangeTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(dir='/run',prefix='ido-exchange-');self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name);op=str(uuid.uuid4());self.op=op
        self.c=object.__new__(C.X.ReleaseContext);self.c.verify=lambda:True;self.c.journal=types.SimpleNamespace(plan={'operationId':op})
        self.c.owner_start=types.SimpleNamespace(server=types.SimpleNamespace(continuation=True),resources=types.SimpleNamespace(root=self.root))
        self.p=types.SimpleNamespace(root=self.root,value={'operationId':op},digest='a'*64,recheck=lambda:True)
        folder=self.root/('launch0149-backup-'+op);folder.mkdir();(folder/'recovery-request.json').write_bytes(b'fixture')
        self.request=dict(operationId=op,receipt=b'r',backupEnvelope=b'b',journalEnvelope=b'j',files={n:b'ciphertext' for n in E.MATERIALS-{'receipt.json','backup-envelope.json','journal-envelope.json'}})
    def export(self,*args):
        yield 'source'
        yield 'materials'
        return self.request
    def accept(self,*args):
        yield 'source'
        return {'status':'independent-recovery-accepted'}
    def signed(self,raw=b'signed-fixture'):
        E.write(self.root/'signed-recovery.json',raw)
        E.write(self.root/'recovery-imported.json',E.canonical(dict(sha256=E.sha(raw),signatureVerified=False)))
        return raw
    def exported(self,x):
        for _ in range(4):self.assertEqual(x.poll(),'pending')
        self.assertTrue(x.exported)
    def test_pending_then_exact_live_acceptance_once(self):
        x=C.RecoveryExchange(self.c,self.p)
        with patch.object(V,'recovery_request_steps',side_effect=self.export),patch.object(V,'accept_recovery_steps',side_effect=self.accept) as accept:
            self.exported(x);accept.assert_not_called()
            raw=self.signed()
            self.assertEqual(x.poll(),'pending');self.assertFalse(x.accepted)
            self.assertFalse((self.root/'recovery-accepted.json').exists())
            self.assertEqual(x.poll(),'accepted');self.assertEqual(x.poll(),'not-ready');accept.assert_called_once_with(self.c,raw)
        rows=[json.loads(p.read_bytes()) for p in sorted(self.root.glob('recovery-step-*.json'))]
        self.assertEqual([r['phase'] for r in rows],['export']*4+['accept']*2)
        self.assertTrue(all(set(r)=={'phase','checkpoint','elapsedMs','complete'} for r in rows))
    def test_bad_signature_latches_without_retry(self):
        x=C.RecoveryExchange(self.c,self.p)
        with patch.object(V,'recovery_request_steps',side_effect=self.export),patch.object(V,'accept_recovery_steps',side_effect=ValueError('BAD_SIGNATURE')) as accept:
            self.exported(x);self.signed(b'bad')
            with self.assertRaisesRegex(ValueError,'BAD_SIGNATURE'):x.poll()
            with self.assertRaisesRegex(ValueError,'EXCHANGE_SCOPE'):x.poll()
            self.assertEqual(accept.call_count,1);self.assertFalse((self.root/'recovery-accepted.json').exists())
    def test_changed_signed_material_during_acceptance_latches(self):
        x=C.RecoveryExchange(self.c,self.p)
        with patch.object(V,'recovery_request_steps',side_effect=self.export),patch.object(V,'accept_recovery_steps',side_effect=self.accept):
            self.exported(x);self.signed();self.assertEqual(x.poll(),'pending')
            for name in ('signed-recovery.json','recovery-imported.json'):(self.root/name).unlink()
            self.signed(b'replacement')
            with self.assertRaisesRegex(ValueError,'SIGNED_CHANGED'):x.poll()
            self.assertTrue(x.failed);self.assertFalse(x.accepted)
    def test_export_failure_latches_without_publishing_packet(self):
        def bad(*args):
            yield 'source'
            raise ValueError('MATERIAL_CHANGED')
        x=C.RecoveryExchange(self.c,self.p)
        with patch.object(V,'recovery_request_steps',side_effect=bad):
            x.poll()
            with self.assertRaisesRegex(ValueError,'MATERIAL_CHANGED'):x.poll()
            with self.assertRaisesRegex(ValueError,'EXCHANGE_SCOPE'):x.poll()
        self.assertFalse((self.root/'recovery-ready.json').exists())
    def test_early_import_cannot_combine_export_and_acceptance(self):
        self.signed();x=C.RecoveryExchange(self.c,self.p)
        with patch.object(V,'recovery_request_steps',side_effect=self.export),patch.object(V,'accept_recovery_steps',side_effect=self.accept) as accept:
            self.exported(x);accept.assert_not_called()
            self.assertEqual(x.poll(),'pending');self.assertFalse(x.accepted)

    def test_original_request_deadline_survives_late_import_and_touch(self):
        exchange = C.RecoveryExchange(self.c,self.p)
        request = self.root / ('launch0149-backup-' + self.op) / 'recovery-request.json'
        old = time.time() - C.RECOVERY_RECEIPT_WAIT_SECONDS - 1
        os.utime(request, (old, old))
        with patch.object(V,'recovery_request_steps',side_effect=self.export):
            self.exported(exchange)
        request.touch()
        self.signed()
        with self.assertRaisesRegex(ValueError, 'EXCHANGE_RECEIPT_EXPIRED'):
            exchange.poll()
        self.assertTrue(exchange.failed)
        self.assertFalse((self.root/'recovery-accept-attempt.json').exists())
        self.assertFalse((self.root/'recovery-accepted.json').exists())

    def test_expiry_during_last_step_cannot_publish_acceptance(self):
        exchange = C.RecoveryExchange(self.c,self.p)
        clock = types.SimpleNamespace(monotonic=Mock(return_value=100),time=time.time)
        def accept(*_):
            yield 'checked'
            clock.monotonic.return_value = exchange.receipt_deadline
            return {'status':'independent-recovery-accepted'}
        with patch.object(C,'time',clock), patch.object(V,'recovery_request_steps',side_effect=self.export), \
             patch.object(V,'accept_recovery_steps',side_effect=accept):
            self.exported(exchange)
            self.signed()
            self.assertEqual(exchange.poll(), 'pending')
            with self.assertRaisesRegex(ValueError, 'EXCHANGE_RECEIPT_EXPIRED'):
                exchange.poll()
        self.assertTrue(exchange.failed)
        self.assertFalse((self.root/'recovery-accepted.json').exists())

class StopTests(unittest.TestCase):
    def test_unconfirmed_stop_is_nonzero_even_when_gates_closed(self):
        self.assertEqual(Entry.exit_code('stop',dict(status='stop-unconfirmed',admissionClosed=True,grantRevoked=True,ownerUnitStopped=False)),1)
        self.assertEqual(Entry.exit_code('stop',dict(status='closed-revoked-owner-unit-stopped')),0)
    def setUp(self):
        self.assertNotEqual(socket.gethostname().split('.')[0],'ido-staging-app-01')
        self.tmp=tempfile.TemporaryDirectory(dir='/run',prefix='ido-execution-stop-');self.addCleanup(self.tmp.cleanup);self.root=Path(self.tmp.name);self.op=str(uuid.uuid4())
        self.p=types.SimpleNamespace(root=self.root,digest='a'*64,value={'operationId':self.op},unit='fixture-guardian.service',recheck=lambda:True,self_unit=lambda role:{'InvocationID':'fixture'})
    def scope(self,old_owner=None):
        gates=[]
        for n in ('old','new'):
            path=self.root/n/'admission';path.mkdir(mode=0o755,parents=True);(path/'open.json').write_bytes(b'open');(path/'open.json').chmod(0o444)
            gates.append(dict(path=str(path),identity=C.G.directory_identity(path,0o755),recordHex=b'open'.hex()))
        lock=self.root/'lock';E.write(lock,b'lock',0o600)
        scope=dict(format='ido-launch0149-maintenance-stop-scope-v1',operationId=self.op,capsuleSha256=self.p.digest,invocationId='fixture',bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),guardianUnitSha256=E.sha(b'unit'),ownerUnit=C.A.MAIN,oldOwner=old_owner,allowedServices=[{'User':'fixture'}],gates=gates,lockPath=str(lock),lockIdentity=list(C.L._metadata(lock.stat())),guardianConfig=str(self.root/('guardian-config-'+self.op+'.json')))
        E.write(self.root/'maintenance-scope.json',E.canonical(scope));return gates
    def scoped(self):
        stack=contextlib.ExitStack();stack.enter_context(patch.object(C.L,'PRIVATE',self.root));stack.enter_context(patch.object(C.X.K,'ROOT',str(self.root/'old')));stack.enter_context(patch.object(C.X.D,'AFTER',str(self.root/'new')))
        stack.enter_context(patch.object(C.H,'configuration',return_value={'service':{'User':'fixture'}}));return stack
    def test_before_maintenance_never_stops_owner(self):
        with patch.object(C.G,'systemctl') as command:self.assertEqual(C.stop(self.p)['status'],'preparation-stopped-before-maintenance')
        command.assert_not_called()
    def test_busy_original_lock_closes_gates_without_stopping_owner(self):
        gates=self.scope();fd=os.open(self.root/'lock',os.O_RDONLY);self.addCleanup(os.close,fd);fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        with self.scoped(),patch.object(C.G,'systemctl',return_value=b'unit') as command,self.assertRaises(BlockingIOError):C.stop(self.p)
        self.assertTrue(all(not (Path(g['path'])/'open.json').exists() for g in gates));self.assertEqual(command.call_count,1)
    def test_real_uid1000_owner_stop(self):
        unit='ido-execution-owner-test-'+uuid.uuid4().hex+'.service';target=Path('/run/systemd/system')/unit
        # WSL has no passwd entry for 1000; setpriv makes the real process
        # identity exact without creating an account or imitating production.
        raw=b'[Service]\nType=exec\nExecStart=/usr/bin/setpriv --reuid=1000 --regid=1000 --clear-groups /usr/bin/sleep infinity\nRestart=no\n';target.write_bytes(raw)
        actual=C.G.systemctl
        try:
            actual('daemon-reload')
            started=subprocess.run(['/usr/bin/systemctl','start','--',unit],capture_output=True,timeout=10)
            if started.returncode:
                details=subprocess.check_output(['/usr/bin/journalctl','--no-pager','-n','8','-u',unit]).decode()
                self.fail(started.stderr.decode()+details)
            with patch.object(C.A,'MAIN',unit):
                manager=C.G.unit(unit);old=C.C.peer_process(int(manager['MainPID']),1000,manager['InvocationID']);gates=self.scope(old)
                def command(*args):return b'unit' if args[0]=='cat' and args[-1]==self.p.unit else actual(*args)
                with self.scoped(),patch.object(C.G,'systemctl',side_effect=command):result=C.stop(self.p)
            self.assertEqual(result['status'],'prearm-gates-closed-owner-stopped');self.assertTrue(result['ownerStopDispatched'])
            self.assertEqual(C.G.unit(unit)['MainPID'],'0');self.assertTrue(all(not (Path(g['path'])/'open.json').exists() for g in gates))
        finally:
            actual('stop','--',unit);self.assertEqual(target.read_bytes(),raw);target.unlink();actual('daemon-reload')
    def test_restarted_old_owner_is_not_stopped(self):
        gates=self.scope({'pid':123})
        with self.scoped(),patch.object(C.G,'systemctl',return_value=b'unit') as command,patch.object(C.G,'unit',return_value={'MainPID':'456','InvocationID':'replacement'}),patch.object(C.C,'peer_process',return_value={'pid':456}),self.assertRaisesRegex(ValueError,'OLD_OWNER_CHANGED'):C.stop(self.p)
        self.assertEqual(command.call_count,1);self.assertTrue(all(not (Path(g['path'])/'open.json').exists() for g in gates))

class NotifySystemdTests(unittest.TestCase):
    def test_real_notify_start_and_stop_post(self):
        self.assertNotEqual(socket.gethostname().split('.')[0],'ido-staging-app-01')
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-execution-notify-') as d:
            root=Path(d);unit='ido-execution-notify-test-'+uuid.uuid4().hex+'.service';target=Path('/run/systemd/system')/unit
            script=root/'entry.py';script.write_text("import os,socket,time\np=os.environ['NOTIFY_SOCKET'];s=socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM);s.sendto(b'READY=1',p);time.sleep(120)\n")
            # Exact notify/watchdog/timeout behavior of the real unit, with
            # fixture entry/stop and no dependency on a business Docker daemon.
            raw=Entry.render_unit({},script,root/'capsule','a'*64).decode().replace('After=docker.service\nRequires=docker.service\n','')
            raw='\n'.join(line for line in raw.split('\n') if not line.startswith('BindReadOnlyPaths='))
            raw='\n'.join('ExecStart=/usr/bin/python3 -I -B '+str(script) if n.startswith('ExecStart=') else 'ExecStopPost=/usr/bin/touch '+str(root/'stopped') if n.startswith('ExecStopPost=') else 'ReadWritePaths='+str(root) if n.startswith('ReadWritePaths=') else n for n in raw.split('\n'))
            target.write_text(raw)
            try:
                C.G.systemctl('daemon-reload');C.G.systemctl('start','--',unit)
                value=dict(x.split('=',1) for x in C.G.systemctl('show','--property=ActiveState,Type,WatchdogUSec','--',unit).decode().splitlines())
                self.assertEqual(value,dict(ActiveState='active',Type='notify',WatchdogUSec='1min'))
                C.G.systemctl('stop','--',unit);self.assertTrue((root/'stopped').is_file())
            finally:C.G.systemctl('stop','--',unit);self.assertEqual(target.read_text(),raw);target.unlink();C.G.systemctl('daemon-reload')

if __name__=='__main__':unittest.main(verbosity=2)
