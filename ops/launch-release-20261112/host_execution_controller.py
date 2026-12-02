"""One production path from prepared candidates through accepted runtime."""
import copy,fcntl,json,os,signal,socket,time
from pathlib import Path
import execution_bundle as E
import production_release_context as X
import production_owner_start as S
from production_owner_maintenance import RECOVERY_RECEIPT_WAIT_SECONDS
import runtime_guardian as G
import host_unit_control as H
from owner_unit_start import LoadedConfigurationMismatch
import maintenance_owner_channel as K
import deployment_lease as L
import release_activation as A
import root_runtime_control as C

def require(ok,code):E.require(ok,'CONTROLLER_'+code)
def record(package,name,value):E.write(package.root/name,E.canonical(value))
def projection(configuration):
    # Fence drop-ins add conditions/dependencies. They cannot authorize changing
    # any executable, its stop semantics, identity or restart behavior.
    return {n:v for n,v in configuration['service'].items() if n!='WatchdogUSec'}
def notify_ready():
    target=os.environ['NOTIFY_SOCKET'];target='\0'+target[1:] if target.startswith('@') else target
    with socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM) as channel:
        channel.settimeout(1);require(channel.sendto(b'READY=1',target)==7,'READY_NOTIFY')

class RecoveryExchange:
    def __init__(self,context,package):
        require(type(context) is X.ReleaseContext,'EXCHANGE_CONTEXT')
        self.context,self.package=context,package;self.exported=False;self.accepted=False;self.failed=False
        self.pending=None;self.phase=None;self.steps=0;self.signed=None
        self.receipt_expires_at = self.receipt_deadline = None
        self.authenticate()
    def authenticate(self):
        self.package.recheck();self.context.verify()
        require(not self.failed and self.context.journal.plan['operationId']==self.package.value['operationId'],'EXCHANGE_SCOPE')
        return True
    def export_steps(self):
        import production_owner_v2 as V
        request=yield from V.recovery_request_steps(self.context)
        yield 'export-live-rechecked'
        op=self.package.value['operationId'];packet=E.recovery_packet(op,self.package.digest,request)
        E.write(self.package.root/'recovery.zip',packet)
        record(self.package,'recovery-ready.json',dict(operationId=op,sha256=E.sha(packet),bytes=len(packet),encryptedOnly=True))
        self.exported=True
    def imported(self):
        raw=E.read(self.package.root/'signed-recovery.json',131072,owner=0,mode=0o400)
        value=json.loads(E.read(self.package.root/'recovery-imported.json',16384,owner=0,mode=0o400))
        require(value==dict(sha256=E.sha(raw),signatureVerified=False),'EXCHANGE_IMPORT')
        return raw
    def check_receipt_window(self):
        require(time.monotonic() < self.receipt_deadline and time.time() < self.receipt_expires_at,
                'EXCHANGE_RECEIPT_EXPIRED')
    def poll(self):
        try:return self._poll()
        except BaseException:
            self.failed=True
            if self.pending is not None:self.pending.close()
            raise
    def _poll(self):
        import production_owner_v2 as V
        self.authenticate();c=self.context;op=self.package.value['operationId'];root=self.package.root
        if self.accepted:return 'not-ready'
        if not hasattr(c,'owner_start') or not c.owner_start.server.continuation:return 'not-ready'
        if self.pending is None and not self.exported:
            path=c.owner_start.resources.root/('launch0149-backup-'+op)/'recovery-request.json'
            try: request_mtime = path.lstat().st_mtime
            except FileNotFoundError: return 'pending'
            # Pin once, from the request that starts the owner's 40-minute
            # wait. A future mtime, re-import or later clock change cannot
            # extend the original window.
            started = time.monotonic()
            now = time.time()
            self.receipt_expires_at = min(now, request_mtime) + RECOVERY_RECEIPT_WAIT_SECONDS
            self.receipt_deadline = started + (self.receipt_expires_at - now)
            self.pending=self.export_steps();self.phase='export'
        if self.pending is None:
            if not os.path.lexists(root/'signed-recovery.json'):return 'pending'
            self.check_receipt_window()
            self.signed=self.imported()
            record(self.package,'recovery-accept-attempt.json',dict(operationId=op,sha256=E.sha(self.signed)))
            self.pending=V.accept_recovery_steps(c,self.signed);self.phase='accept'
        if self.phase=='accept':
            require(self.imported()==self.signed,'EXCHANGE_SIGNED_CHANGED')
            self.check_receipt_window()
        # One cooperative stage per turn: the caller services the owner socket
        # before the next stage. Never combine export and acceptance in a turn.
        started=time.monotonic();self.steps+=1;done=False;result=None
        try:
            checkpoint=next(self.pending)
        except StopIteration as finished:
            result=finished.value;checkpoint='complete';done=True;self.pending=None
        record(self.package,'recovery-step-%03d.json'%self.steps,dict(phase=self.phase,checkpoint=checkpoint,
            elapsedMs=round((time.monotonic()-started)*1000),complete=done))
        if done and self.phase=='accept':
            require(result['status']=='independent-recovery-accepted','EXCHANGE_ACCEPTANCE')
            self.check_receipt_window()
            record(self.package,'recovery-accepted.json',result);self.accepted=True;return 'accepted'
        return 'pending'

def maintenance_scope(package,context):
    """Durable stop scope BEFORE the first admission/service mutation."""
    package.recheck();context.verify();context.prefix.source_guard()
    gates=[]
    for inputs in (context.older,context.newer):
        module=inputs.modules['linux-admission'];path=inputs.root/'admission'
        gates.append(dict(path=str(path),identity=G.directory_identity(path,0o755),recordHex=module.RECORD.hex()))
    before=H.configuration(A.MAIN);after=context.owner_package['unitSelection']['configurations'][A.MAIN]
    old_state=G.unit(A.MAIN)
    if context.journal.plan['format'] == X.M.COLD_PLAN:
        import cooperative_unit_control as U
        from stopped_predecessor import StoppedHandoff
        predecessor=context.retained_handoff
        require(type(predecessor) is StoppedHandoff and predecessor.operation==context.journal.plan['predecessorOperationId'],
                'STOPPED_PREDECESSOR')
        predecessor.verify(package.value['operationId'])
        require(all(U.drained(s) for s in U.observe_many([A.MAIN,X.K.RECOVERY]).values())
                and old_state['MainPID']=='0','STOPPED_OWNER_REACTIVATED')
        old_process=None
    else:
        require(old_state['MainPID']!='0','OLD_OWNER_NOT_RUNNING')
        old_process=C.peer_process(int(old_state['MainPID']),1000,old_state['InvocationID'])
    own=package.self_unit('serve');scope=dict(format='ido-launch0149-maintenance-stop-scope-v1',operationId=package.value['operationId'],capsuleSha256=package.digest,
        invocationId=own['InvocationID'],bootId=Path('/proc/sys/kernel/random/boot_id').read_text().strip(),guardianUnitSha256=E.sha(G.systemctl('cat','--',package.unit)),
        ownerUnit=A.MAIN,oldOwner=old_process,allowedServices=[projection(before),projection(after)],gates=gates,lockPath=str(context.lease.private/'lock'),
        lockIdentity=list(context.lease.lock_identity),guardianConfig=str(context.lease.private/('guardian-config-'+package.value['operationId']+'.json')))
    record(package,'maintenance-scope.json',scope)
    require(context.prefix.gate.used is False and context.prefix.used is False,'SCOPE_TOO_LATE')
    return scope

def run(package,prepared):
    import production_owner_v2 as V
    import production_runtime_guardian as P
    package.recheck();require(prepared['prepared']['productionHostVerified'] is True and prepared['verify']() is True,'PREPARED')
    operation=package.value['operationId'];context=None;original_command=H.command;last=[0.0]
    notify_ready()
    def pulse():
        if time.monotonic()-last[0]>.5:G.notify();last[0]=time.monotonic()
        return True
    def command(argv):
        pulse();result=original_command(argv);pulse();return result
    def cancelled(*_):raise ValueError('CONTROLLER_STOP_REQUESTED')
    handlers={sig:signal.getsignal(sig) for sig in (signal.SIGTERM,signal.SIGINT)}
    for sig in handlers:signal.signal(sig,cancelled)
    H.command=command
    try:
        modules={n:prepared['source'][n] for n in X.D.MODULES}
        def verify():package.recheck();require(prepared['verify'](pulse=pulse) is True,'CANDIDATE_CHANGED');pulse();return True
        context=X.assemble(prepared['baseline'],prepared['proof'],prepared['files'],prepared['pins'],modules,{n:E.pin(b) for n,b in modules.items()},verify,operation=operation,retained=getattr(package,'previous',None))
        S.prepare_package(context);maintenance_scope(package,context)
        exchange=RecoveryExchange(context,package);guardian=P.from_context(context,package,package.value['actor'],exchange=exchange)
        prefix=context.prefix.run();record(package,'prefix-result.json',prefix)
        require(prefix['status']=='old-runtime-stopped-and-template-handed-off','PREFIX_UNCONFIRMED')
        public=prepared['inputs']['release-prepare-inputs/recipient-public.json']
        def recipient(raw):package.recheck();require(raw==public,'RECIPIENT_CHANGED');return True
        def docker(*args,**kwargs):pulse();result=prepared['command'](*args,**kwargs);pulse();return result
        owner=V.prepare_start(context,public,recipient,docker,authenticate_release=guardian.authenticate_start)
        # An idle startup pulse must not delay accepting a queued owner frame.
        # Every dispatch and request keeps its own fresh authority guards; the
        # heartbeat grants no permission and does not extend either deadline.
        started=owner.start(pulse=pulse);record(package,'owner-started.json',started)
        guardian.configure();record(package,'guardian-selected.json',dict(operationId=operation))
        # G.serve owns both channels, final acceptance, lock release and runtime.
        import isolated_read_intake
        if operation == isolated_read_intake.JOB:
            import isolated_existing_install
            return isolated_existing_install.serve(guardian)
        return guardian.run()
    except BaseException as error:
        code=str(error);code=code if isinstance(error,ValueError) and code.isascii() and code.replace('_','').isalnum() else type(error).__name__
        failure=dict(status='execution-failed',code=code,automaticRetry=False,deploymentReady=False)
        if isinstance(error, LoadedConfigurationMismatch):
            failure['unitConfigurationMismatch'] = error.detail
        server=getattr(getattr(context,'owner_start',None),'server',None)
        detail=getattr(server,'last_failure',None)
        if detail is not None:failure['ownerChannelFailure']=detail
        timing=getattr(server,'last_timing',None)
        if timing is not None:failure['ownerChannelTiming']=timing
        record(package,'failure.json',failure);raise
    finally:
        H.command=original_command
        for sig,handler in handlers.items():signal.signal(sig,handler)
        if context is not None:context.close()

def close_gate(row):
    fd,identity=C.directory(row['path'],0,0o755)
    try:
        require(list(identity)==row['identity'],'STOP_GATE_IDENTITY')
        try:raw=C.read_at(fd,'open.json',0,0o444)
        except FileNotFoundError:raw=None
        if raw is not None:
            require(raw==bytes.fromhex(row['recordHex']),'STOP_GATE_RECORD');os.unlink('open.json',dir_fd=fd);os.fsync(fd)
        require('open.json' not in os.listdir(fd),'STOP_GATE_OPEN')
    finally:os.close(fd)

def stop(package):
    """Stop-only even before the runtime guardian has created arm.json."""
    package.recheck();own=package.self_unit('stop');scope_path=package.root/'maintenance-scope.json'
    if not os.path.lexists(scope_path):
        value=dict(status='preparation-stopped-before-maintenance',serviceStopDispatched=False,deploymentReady=False)
        record(package,'stop-result.json',value);return value
    scope=json.loads(E.read(scope_path,65536,owner=0,mode=0o400));op=package.value['operationId']
    require(scope['format']=='ido-launch0149-maintenance-stop-scope-v1' and scope['operationId']==op and scope['capsuleSha256']==package.digest
        and scope['invocationId']==own['InvocationID'] and scope['bootId']==Path('/proc/sys/kernel/random/boot_id').read_text().strip()
        and scope['guardianUnitSha256']==E.sha(G.systemctl('cat','--',package.unit)) and scope['ownerUnit']==A.MAIN,'STOP_SCOPE')
    require([r['path'] for r in scope['gates']]==[X.K.ROOT+'/admission',X.D.AFTER+'/admission']
        and scope['lockPath']==str(L.PRIVATE/'lock') and scope['guardianConfig']==str(L.PRIVATE/('guardian-config-'+op+'.json')),'STOP_PATHS')
    # Close both exact gates before importing/reconstructing any owner state.
    for row in scope['gates']:close_gate(row)
    arm=L.PRIVATE/('guardian-'+op)/'arm.json'
    if os.path.lexists(arm):
        config=json.loads(E.read(Path(scope['guardianConfig']),65536,owner=0,mode=0o400))
        require(config['guardianUnit']==package.unit and config['selection']['operationId']==op,'STOP_GUARDIAN_CONFIG')
        result=G.stop(config,package);record(package,'stop-result.json',result);return result
    fd=os.open(scope['lockPath'],os.O_RDONLY|os.O_NOFOLLOW|os.O_CLOEXEC)
    try:
        require(list(L._metadata(os.fstat(fd)))==scope['lockIdentity'],'STOP_LOCK_CHANGED');fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        actual=H.configuration(A.MAIN);require(projection(actual) in scope['allowedServices'],'STOP_OWNER_CONFIGURATION')
        before=G.unit(A.MAIN);expected=None
        if before['MainPID']!='0':
            expected=C.peer_process(int(before['MainPID']),1000,before['InvocationID'])
            if projection(actual)==scope['allowedServices'][0]:require(expected==scope['oldOwner'],'STOP_OLD_OWNER_CHANGED')
            record(package,'prearm-stop-attempt.json',dict(unit=A.MAIN,process=expected))
            G.systemctl('stop','--no-block','--',A.MAIN)
        deadline=time.monotonic()+300
        while True:
            value=G.unit(A.MAIN)
            if value['MainPID']==value['ControlPID']=='0' and not value['Job'] and value['ActiveState'] in ('inactive','failed'):break
            require(value['InvocationID']==before['InvocationID'],'STOP_OWNER_REPLACED')
            require(time.monotonic()<deadline,'STOP_TIMEOUT');time.sleep(.2)
        result=dict(status='prearm-gates-closed-owner-stopped',admissionClosed=True,ownerStopDispatched=expected is not None,ownerUnitStopped=True,applicationResourcesVerified=False,automaticReplay=False,deploymentReady=False)
        record(package,'stop-result.json',result);return result
    finally:os.close(fd)
