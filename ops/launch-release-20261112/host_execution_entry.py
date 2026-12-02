"""Fixed host install/serve/stop and encrypted recovery file transport."""
import hashlib,importlib.util,json,os,re,socket,stat,subprocess,sys,uuid
from pathlib import Path

def need(ok,code):
    if ok is not True:raise ValueError('EXECUTION_ENTRY_'+code)
def raw_file(path,limit):
    path=Path(path);need(path.is_absolute() and '..' not in path.parts,'PATH')
    for parent in reversed(path.parents):
        s=parent.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and not s.st_mode&0o022,'PARENT')
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    try:
        s=os.fstat(fd);need(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==0 and s.st_nlink==1 and not s.st_mode&0o022 and 0<s.st_size<=limit,'FILE')
        with os.fdopen(fd,'rb',closefd=False) as f:raw=f.read(limit+1)
        ident=lambda x:(x.st_dev,x.st_ino,x.st_mode,x.st_uid,x.st_gid,x.st_nlink,x.st_size,x.st_mtime_ns,x.st_ctime_ns)
        need(len(raw)==s.st_size and ident(s)==ident(os.fstat(fd))==ident(path.lstat()),'FILE_CHANGED');return raw
    finally:os.close(fd)
def command(argv):
    r=subprocess.run(argv,stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=30,env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LC_ALL':'C'})
    need(r.returncode==0 and len(r.stdout)<=131072,'COMMAND_UNCONFIRMED');return r.stdout
def unit_name(operation):return 'ido-launch0149-guardian-'+uuid.UUID(operation).hex+'.service'
def exit_code(action,value):
    if action=='stop':return 0 if value.get('status') in ('preparation-stopped-before-maintenance','prearm-gates-closed-owner-stopped','closed-revoked-owner-unit-stopped') else 1
    return 0
def render_unit(config,entry,capsule,digest):
    args='/usr/bin/python3 -I -B '+str(entry)+' {action} '+str(capsule)+' '+digest
    return ('[Unit]\nDescription=IDO 0149 complete execution and runtime guardian\nAfter=docker.service\nRequires=docker.service\n'
        '[Service]\nType=notify\nUser=root\nGroup=root\nExecStart='+args.format(action='serve')+'\nExecStopPost='+args.format(action='stop')+'\n'
        'Restart=no\nNotifyAccess=main\nWatchdogSec=60\nWatchdogSignal=SIGKILL\nTimeoutStartSec=10800\nTimeoutStopSec=360\nKillMode=control-group\n'
        'UMask=0077\nNoNewPrivileges=yes\nPrivateTmp=yes\nProtectHome=yes\nProtectSystem=strict\nLimitCORE=0\n'
        # PrivateTmp hides the original publisher receipts in /var/tmp. Expose
        # only their three fixed, authenticated directories, always read-only.
        'BindReadOnlyPaths=/var/tmp/ido-unified-images-e6a90734c394-r2 /var/tmp/ido-ai-quota-api-20261110-v1 /var/tmp/ido-creation-display-api-20261111-v1\n'
        'ReadWritePaths=/var/lib /srv/ido-mobile-candidate-v1 /etc/systemd/system /etc/ido-account-deletion /run\n').encode()
class Package:
    def __init__(self,E,path,digest):
        self.E=E;self.path=Path(path);self.raw=raw_file(self.path,16384);self.digest=digest
        need(E.sha(self.raw)==digest,'CAPSULE_DIGEST');self.value=json.loads(self.raw)
        c=self.value;need(E.canonical(c)==self.raw and set(c)=={'format','operationId','actor','bundlePath','bundleSha256','stateDirectory'} and c['format']=='ido-launch0149-host-execution-v1','CAPSULE')
        need(str(uuid.UUID(c['operationId']))==c['operationId'] and str(uuid.UUID(c['actor']))==c['actor'],'IDENTIFIERS')
        need(c['bundlePath']=='/srv/ido-launch0149-execution-'+c['bundleSha256'] and c['stateDirectory']=='/var/lib/ido-launch0149-execution-'+uuid.UUID(c['operationId']).hex and self.path==Path(c['stateDirectory'])/'capsule.json','CAPSULE_PATHS')
        self.root=Path(c['stateDirectory']);self.unit=unit_name(c['operationId']);self.recheck()
    def recheck(self):
        need(raw_file(self.path,16384)==self.raw,'CAPSULE_CHANGED')
        manifest,files=self.E.verify_bundle(Path(self.value['bundlePath']),self.value['bundleSha256'],linux=True)
        need(Path(__file__)==Path(self.value['bundlePath'])/'host_execution_entry.py','ENTRY_PATH')
        self.manifest,self.sources=manifest,files
        self.previous = previous_handoff(files)
        if self.previous is not None:
            claim = dict(operationId=self.value['operationId'],bundleSha256=self.value['bundleSha256'],stateDirectory=str(self.root))
            need(self.E.read(self.previous.claim,16384,owner=0,mode=0o400)==self.E.canonical(claim),'SUCCESSOR_CLAIM')
        return True
    def self_unit(self,role):
        c=self.value;expected=render_unit(c,Path(__file__),self.path,self.digest)
        need(raw_file(Path('/etc/systemd/system')/self.unit,16384)==expected,'UNIT_SOURCE')
        names='Id,MainPID,ControlPID,InvocationID,User,Restart,NRestarts,WatchdogUSec,NotifyAccess,NeedDaemonReload,DropInPaths,FragmentPath'
        values=dict(x.split('=',1) for x in command(['/usr/bin/systemctl','show','--property='+names,'--',self.unit]).decode().splitlines())
        need(values['Id']==self.unit and values['MainPID' if role=='serve' else 'ControlPID']==str(os.getpid()) and values['InvocationID']==os.environ.get('INVOCATION_ID')
            and values['User']=='root' and values['Restart']=='no' and values['NRestarts']=='0' and values['NotifyAccess']=='main' and values['NeedDaemonReload']=='no' and not values['DropInPaths']
            and values['WatchdogUSec']=='1min' and values['FragmentPath']=='/etc/systemd/system/'+self.unit,'UNIT_SCOPE')
        return values
def runtime_dependencies():
    """Require the real crypto backend before any install claim or service write."""
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
        from cryptography.hazmat.primitives.asymmetric import rsa, padding
        from cryptography.hazmat.primitives import hashes, serialization
        cipher=AESGCM(os.urandom(32));nonce=os.urandom(12);message=b'ido-0149-host-dependency-check'
        need(cipher.decrypt(nonce,cipher.encrypt(nonce,message,None),None)==message,'CRYPTO_BACKEND')
    except ImportError:
        raise ValueError('EXECUTION_ENTRY_RUNTIME_DEPENDENCY_MISSING') from None
    except Exception:
        raise ValueError('EXECUTION_ENTRY_RUNTIME_DEPENDENCY_UNAVAILABLE') from None
    return True

def previous_handoff(files):
    raw = files.get('retained-0148-binding.json')
    if raw is None:
        need('stopped-predecessor.json' not in files, 'STOPPED_CHAIN_MISSING')
        return None
    from retained_0148 import Handoff
    if 'stopped-predecessor.json' in files:
        import execution_bundle as E
        import stopped_predecessor as S
        def read_release(digest):
            return E.verify_bundle(Path('/srv')/('ido-launch0149-execution-'+digest), digest, linux=True)[1]
        return S.previous_handoff(files[S.BINDING], raw, read_bundle=read_release)
    return Handoff(raw)

def review(E,root,digest):
    _, files = E.verify_bundle(root,digest,linux=True)
    previous = previous_handoff(files)
    need(previous is not None,'PREDECESSOR_REQUIRED')
    import production_journal_recovery as J
    import cooperative_unit_control as C
    import host_unit_control as H
    from retained_0148 import InheritedFences,TIMERS
    frozen = previous.inspect_directories()
    inherited = InheritedFences(previous,None)
    if previous.parent is None:
        for timer in TIMERS:
            inherited.checked_configuration(H.configuration,timer)
            need(C.drained(C.observe(timer)), 'PREDECESSOR_TIMER_RUNNING')
    else:
        names = sorted(inherited.paths)
        if len(inherited.layers)>=3:
            H.InheritedConfigurationReader(inherited.checked_configuration).read_many(names)
        else:
            for name in names:
                inherited.checked_configuration(H.configuration, name)
        states = C.observe_many(names)
        need(all(C.drained(states[name]) for name in names), 'PREDECESSOR_UNIT_RUNNING')
    need(not os.path.lexists(previous.claim),'SUCCESSOR_ALREADY_CLAIMED')
    need(J.KEY.parent.resolve(strict=True)==J.KEY.parent and J.JOURNAL.resolve(strict=True)==J.JOURNAL,'JOURNAL_PATHS')
    key_parent=os.open(J.KEY.parent,os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW)
    try:
        journal=os.open(J.JOURNAL,os.O_DIRECTORY|os.O_RDONLY|os.O_NOFOLLOW)
        try:
            need(J.retained_metadata(key_parent,journal,J.KEY.name,1000)==previous.verify(),'HANDOFF_CHANGED')
            need(os.path.samestat(os.fstat(journal),J.JOURNAL.lstat())
                 and os.path.samestat(os.fstat(key_parent),J.KEY.parent.lstat()),'JOURNAL_DIRECTORY_CHANGED')
        finally:os.close(journal)
    finally:os.close(key_parent)
    result = dict(status='restored-handoff-reviewed',previousOperationId=previous.operation,
                journalMetadataMatched=True,predecessorDirectories=len(frozen),previousFences=len(inherited.paths),
                pausedTimers=len(TIMERS),credentialFilesOpened=0,servicesChanged=False,databaseWrites=0,deploymentReady=False)
    if previous.parent is not None:
        result.update(predecessorOperations=[item.operation for item in previous.history],
                      inheritedFenceFiles=sum(len(layer.paths) for layer in inherited.layers),
                      stoppedUnitsVerified=len(names))
    if len(inherited.layers)>=3:
        import retention_control_sources as retention
        catalog=retention.catalog(files['control-source-inputs/retention-units.json'])
        observed=retention.inventory(H.command)
        need(observed==sorted(catalog['units']), 'RETENTION_INVENTORY_CHANGED')
        result['retentionUnitsVerified']=len(observed)
    if 'stopped-predecessor.json' in files:
        images = previous.prepared_images(files)
        docker = ['/usr/bin/docker','--host','unix:///var/run/docker.sock']
        need(command(docker+['info','--format','{{.ID}}']).decode().strip() == images['engineId'],'IMAGE_ENGINE')
        for image, _ in images['builds'].values():
            ids = command(docker+['image','inspect','--format','{{.Id}}','--',
                                  image['candidateImage'],image['candidateTag']]).decode().splitlines()
            need(ids == [image['candidateImage']]*2,'PREDECESSOR_IMAGE_MISSING')
        result.update(status='stopped-predecessor-reviewed', stateRevision=previous.facts['stateRevision'],
                      maintenanceRevision=previous.facts['maintenanceRevision'],originalVolumeConsumers=0)
    return result

def install(E,root,digest,actor):
    _, files = E.verify_bundle(root,digest,linux=True);need(root==Path('/srv/ido-launch0149-execution-'+digest),'INSTALL_DIRECTORY')
    previous = previous_handoff(files)
    if previous is not None:
        review(E,root,digest)
    runtime_dependencies()
    need(str(uuid.UUID(actor))==actor,'ACTOR');operation=str(uuid.uuid4());work=Path('/var/lib/ido-launch0149-execution-'+uuid.UUID(operation).hex)
    # This empty root-private parent is required by the unit's exact writable
    # paths. Journal/key initialization still belongs to the locked controller.
    top=Path('/etc/ido-account-deletion')
    if not os.path.lexists(top):top.mkdir(mode=0o700)
    s=top.lstat();need(stat.S_ISDIR(s.st_mode) and s.st_uid==s.st_gid==0 and stat.S_IMODE(s.st_mode)==0o700,'JOURNAL_PARENT')
    # A missing acknowledgement never authorizes a second operation. Retained
    # claim points the operator to the first operation for inspection.
    claim = previous.claim if previous is not None else top/'launch0149-execution-claim.json'
    E.write(claim,E.canonical(dict(operationId=operation,bundleSha256=digest,stateDirectory=str(work))))
    work.mkdir(mode=0o700)
    config=dict(format='ido-launch0149-host-execution-v1',operationId=operation,actor=actor,bundlePath=str(root),bundleSha256=digest,stateDirectory=str(work))
    capsule=E.canonical(config);E.write(work/'capsule.json',capsule);pin=E.sha(capsule);unit=unit_name(operation)
    E.write(work/'install-intent.json',E.canonical(dict(unit=unit,capsuleSha256=pin)))
    E.write(Path('/etc/systemd/system')/unit,render_unit(config,root/'host_execution_entry.py',work/'capsule.json',pin),0o644)
    command(['/usr/bin/systemd-analyze','verify','/etc/systemd/system/'+unit]);command(['/usr/bin/systemctl','daemon-reload'])
    E.write(work/'start-dispatch.json',E.canonical(dict(unit=unit,automaticRetry=False)))
    command(['/usr/bin/systemctl','start','--no-block','--',unit])
    return dict(status='execution-dispatched',operationId=operation,capsule=str(work/'capsule.json'),capsuleSha256=pin,unit=unit,deploymentReady=False)
def transfer(package,action,path=None):
    E=package.E;c=package.value;package.recheck();root=package.root
    if action=='status':
        result=dict(status='execution-observed',operationId=c['operationId'],unit=package.unit,deploymentReady=False)
        for n in ('start-attempt.json','maintenance-scope.json','recovery-ready.json','recovery-imported.json','recovery-accepted.json','failure.json','stop-result.json'):
            result[n]=os.path.lexists(root/n)
        return result
    if action=='export':
        ready=json.loads(raw_file(root/'recovery-ready.json',16384));raw=raw_file(root/'recovery.zip',E.MAX)
        need(E.sha(raw)==ready['sha256'] and ready['operationId']==c['operationId'],'EXPORT_BINDING')
        destination=Path('/home/ecs-user')/('ido-0149-'+uuid.UUID(c['operationId']).hex+'-recovery.zip')
        # Open the known home directory without following a replacement link.
        fd=os.open(destination.parent,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:
            s=os.fstat(fd);need(s.st_uid==s.st_gid==1000 and not s.st_mode&0o022,'TRANSFER_DIRECTORY')
            out=os.open(destination.name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600,dir_fd=fd)
            try:
                with os.fdopen(out,'wb',closefd=False) as f:f.write(raw);f.flush();os.fsync(out)
                os.fchown(out,1000,1000)
            finally:os.close(out)
            os.fsync(fd)
        finally:os.close(fd)
        return dict(status='encrypted-recovery-exported',path=str(destination),sha256=E.sha(raw),privateKeyExported=False)
    need(action=='import' and path is not None,'TRANSFER_ACTION')
    expected=Path('/home/ecs-user')/('ido-0149-'+uuid.UUID(c['operationId']).hex+'-signed.json');need(Path(path)==expected,'IMPORT_PATH')
    ready=json.loads(raw_file(root/'recovery-ready.json',16384));need(ready['operationId']==c['operationId'],'IMPORT_OPERATION')
    raw=E.read(expected,131072,owner=1000,mode=0o600);v=json.loads(raw)
    # The Windows signer and live verifier share this exact byte encoding.
    # Execution-bundle metadata has a trailing newline and uses a different codec.
    from maintenance_backup import canonical as signed_proof_encoding
    need(type(v) is dict and signed_proof_encoding(v)==raw and set(v)=={'backup','journal'}
         and all(type(part) is str for part in v.values()),'IMPORT_FORMAT')
    E.write(root/'recovery-imported.json',E.canonical(dict(sha256=E.sha(raw),signatureVerified=False)))
    E.write(root/'signed-recovery.json',raw)
    return dict(status='signature-delivered-for-live-verification',operationId=c['operationId'],deploymentReady=False)
def main():
    need(sys.platform=='linux' and sys.flags.isolated==1 and os.getuid()==os.geteuid()==os.getgid()==os.getegid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_HOST')
    os.umask(0o077);args=sys.argv[1:];need(len(args) in (2,3,4),'ARGUMENTS');action=args[0]
    read_actions = ('register-isolated-read','resume-isolated-read','review-isolated-r3-attachment','submit-isolated-r3-attachment')
    publisher_actions = ('register-existing-r3-db-publisher','read-existing-r3-db-publisher')
    existing_actions = ('review-existing-r3','install-existing-r3',*publisher_actions)
    cloud_install_actions = {'prepare-r3-install-handoff':'prepare','enroll-r3-install-handoff':'enroll',
                             'read-r3-install-handoff':'read','publish-r3-install-handoff':'install'}
    bundle_actions = ('review','install',*read_actions,*existing_actions,*cloud_install_actions)
    need(action in (*bundle_actions,'serve','stop','status','export','import'),'ACTION')
    need(len(args)==(2 if action in ('review','review-existing-r3','prepare-r3-install-handoff',*read_actions,*publisher_actions) else 4 if action=='import' else 3),'ARGUMENTS')
    root=Path(__file__).absolute().parent
    if action in bundle_actions:digest=args[1]
    else:
        raw=raw_file(Path(args[1]),16384);need(hashlib.sha256(raw).hexdigest()==args[2],'CAPSULE_DIGEST');c=json.loads(raw)
        digest=c['bundleSha256'];need(c['bundlePath']==str(root),'BUNDLE_PATH')
    manifest_raw=raw_file(root/'manifest.json',131072);need(hashlib.sha256(manifest_raw).hexdigest()==digest,'BOOTSTRAP_MANIFEST')
    manifest=json.loads(manifest_raw)
    for n in ('host_execution_entry.py','execution_bundle.py'):
        b=raw_file(root/n,131072);need(manifest['files'][n]==dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest()),'BOOTSTRAP_SOURCE')
    spec=importlib.util.spec_from_file_location('execution_bundle',root/'execution_bundle.py');E=importlib.util.module_from_spec(spec);spec.loader.exec_module(E);sys.modules['execution_bundle']=E
    E.verify_bundle(root,digest,linux=True);sys.path.insert(0,str(root))
    if action in cloud_install_actions:
        need(root==Path('/srv/ido-launch0149-execution-'+digest),'INSTALL_DIRECTORY')
        import isolated_cloud_install as cloud_install
        value=cloud_install.dispatch([cloud_install_actions[action],*args[2:]],digest)
    elif action in existing_actions:
        need(root==Path('/srv/ido-launch0149-execution-'+digest),'INSTALL_DIRECTORY')
        import isolated_existing_install as existing
        value=existing.request(action,digest,args[2] if action=='install-existing-r3' else None)
    elif action in read_actions:
        need(root==Path('/srv/ido-launch0149-execution-'+digest),'INSTALL_DIRECTORY')
        import isolated_read_intake
        if action in ('review-isolated-r3-attachment','submit-isolated-r3-attachment'):
            value=isolated_read_intake.controller_attachment(submit=action=='submit-isolated-r3-attachment')
        else:
            value=isolated_read_intake.register() if action=='register-isolated-read' else isolated_read_intake.resume()
    elif action=='review':value=review(E,root,digest)
    elif action=='install':value=install(E,root,digest,args[2])
    else:
        package=Package(E,Path(args[1]),args[2])
        if action in ('status','export','import'):value=transfer(package,action,args[3] if len(args)==4 else None)
        elif action=='serve':
            package.self_unit('serve');E.write(package.root/'start-attempt.json',E.canonical(dict(operationId=package.value['operationId'],pid=os.getpid(),invocationId=os.environ['INVOCATION_ID'])))
            import host_release_prepare as H
            def finish(prepared):
                import host_execution_controller as C
                return C.run(package,prepared)
            inherited = None
            if package.previous is not None:
                from retained_0148 import InheritedFences
                inherited = InheritedFences(package.previous,package.value['operationId'])
            value=H.prepare(finish,inherited=inherited)
        else:
            package.self_unit('stop')
            import host_execution_controller as C
            value=C.stop(package)
    print(json.dumps(value,sort_keys=True),flush=True);return exit_code(action,value)
if __name__=='__main__':
    try:raise SystemExit(main())
    except Exception as error:
        code=str(error);code=code if re.fullmatch('[A-Z0-9_]{1,120}',code) else type(error).__name__
        print(json.dumps(dict(status='execution-refused',code=code,automaticRetry=False,deploymentReady=False)),flush=True);raise SystemExit(1)
