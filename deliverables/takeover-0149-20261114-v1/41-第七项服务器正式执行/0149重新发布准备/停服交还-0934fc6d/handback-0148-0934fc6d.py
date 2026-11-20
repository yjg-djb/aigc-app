"""One closed-admission handback for the identified pre-migration failure."""
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import tempfile
import types

OP = '0934fc6d-5831-4ba9-a8a9-7f1d91f39b52'
CAPSULE_PIN = 'f20f8407aa404f14f46d5bb33b8c688f7e638f2fc3e9873aa77c60ecb4be7948'
BUNDLE = '6fa7ac7096a7b411b1aab9256638eb46e2fa2487725649c937037ee7294db47c'
OLD_PIN = 'df4d9b30d3b4ffb855e209452813d18245506a08355cce4d7f112b7b917fae44'
REV = 5966
FROM_REV = 5954
DEP = '34bcd68236c945dcaa6c181b1d505867'
TIMERS = sorted(['certbot.timer', 'ido-creation-review33-retention-'+DEP+'.timer', 'ido-db-backup-'+DEP+'.timer'])
EXPECTED_ACTIVE = []
SCOPE_FILE = 'maintenance-scope.json'
PREFIX_FILE = 'prefix-result.json'
MAIN = 'ido-mobile-candidate-v1.service'
REC = 'ido-mobile-candidate-v1-recovery.service'
GUARDIAN = 'ido-launch0149-guardian-'+OP.replace('-','')+'.service'
VAR = Path('/var/lib')
WORK = VAR/('ido-launch0149-execution-'+OP.replace('-',''))
PRIVATE = VAR/('ido-ai-deployment-'+DEP)
MAINT = PRIVATE/'launch0149-maintenance'
FENCES = VAR/('ido-launch0149-fences-'+OP)
OWNER = VAR/'ido-mobile-candidate-v1'
SOURCE = Path('/srv/ido-launch0149-execution-'+BUNDLE)
SYSTEMD = Path('/etc/systemd/system')
INTENT = WORK/'closed-0148-handoff-intent.json'
DONE = WORK/'closed-0148-handoff-result.json'
PHASE = 'launch0149-phase-'+OP+'.json'
ARCHIVED = PHASE+'.closed-0148'


def check(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'),allow_nan=False).encode('ascii')


def root_dirs(path):
    for part in (*reversed(path.parents), path):
        st = part.lstat()
        check(stat.S_ISDIR(st.st_mode) and st.st_uid == st.st_gid == 0 and not st.st_mode & 0o022, 'ROOT_DIRECTORY')


def fsyncdir(path):
    fd = os.open(path,os.O_DIRECTORY|os.O_NOFOLLOW|os.O_RDONLY)
    try: os.fsync(fd)
    finally: os.close(fd)


def file_bytes(path, limit=2**20):
    root_dirs(path.parent)
    fd=os.open(path, os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as stream:
        before=os.fstat(fd)
        check(stat.S_ISREG(before.st_mode) and before.st_uid==before.st_gid==0 and before.st_nlink==1
              and not before.st_mode & 0o022 and 0<before.st_size<=limit,'ROOT_FILE')
        raw=stream.read(limit+1)
        check(len(raw)==before.st_size and os.path.samestat(before,path.lstat()) and
              os.fstat(fd).st_ctime_ns==before.st_ctime_ns,'ROOT_FILE_CHANGED')
        return raw


def js(path):
    return json.loads(file_bytes(path, 8*1024**2))


def publish(path,raw,mode):
    # All writers of these operation-specific records hold the root deployment lock.
    root_dirs(path.parent)
    if os.path.lexists(path):
        check(file_bytes(path)==raw and stat.S_IMODE(path.lstat().st_mode)==mode,'EXISTING_RECORD_DIFFERS')
    else:
        fd,temp=tempfile.mkstemp(dir=path.parent,prefix='.closed-0148-')
        try:
            with os.fdopen(fd,'wb') as stream:
                stream.write(raw);stream.flush();os.fchmod(stream.fileno(),mode);os.fsync(stream.fileno())
            check(not os.path.lexists(path),'RECORD_CHANGED')
            os.rename(temp,path)
        finally:
            if os.path.exists(temp):os.unlink(temp)
    fsyncdir(path.parent)


def load_bundle():
    raw=file_bytes(SOURCE/'manifest.json')
    check(sha(raw)==BUNDLE,'BUNDLE_PIN')
    manifest=json.loads(raw)
    module=types.ModuleType('execution_bundle')
    code=file_bytes(SOURCE/'execution_bundle.py')
    check(manifest['files']['execution_bundle.py']==dict(bytes=len(code),sha256=sha(code)),'BUNDLE_HELPER_PIN')
    exec(compile(code,str(SOURCE/'execution_bundle.py'),'exec'),module.__dict__)
    module.verify_bundle(SOURCE,BUNDLE,linux=True)
    sys.modules[module.__name__]=module
    sys.path.insert(0,str(SOURCE))


def stopped_history():
    rows={}
    def add(k,row):
        check(k==row['name'] and k not in rows and re.fullmatch(r'[A-Za-z0-9@_.-]{1,150}\.(service|timer)',k),'STOP_RECORD_UNIT')
        check(row['activeState'] in ('active','inactive','failed'),'TRANSITION_AT_STOP')
        rows[k]=row['activeState']
    for kind in ('timers','services'):
        before=js(FENCES/(kind+'-stop-attempt.json'))
        after=js(FENCES/(kind+'-stop-confirmed.json'))
        check(before['units']==after['units'] and sorted(before['units'])==sorted(before['before'])==sorted(after['observations']),'STOP_RECORD_SET')
        for k,v in before['before'].items():add(k,v)
    coop=MAINT/'cooperating-unit-actions'
    for i in range(4):
        path=coop/(f'{i:03}.attempt.json')
        b=js(path);a=js(coop/(f'{i:03}.observation.json'))
        check(b['operationId']==OP and a['unit']==b['unit'] and a['attemptSha256']==sha(file_bytes(path)),'COOPERATING_RECORD')
        add(b['unit'],b['before'])
    check(len(rows)==86 and sorted(k for k,v in rows.items() if v=='active')==EXPECTED_ACTIVE,'PRIOR_TIMER_SET')
    return rows


def docker(*args):
    return subprocess.check_output(['/usr/bin/docker','--host','unix:///var/run/docker.sock',*args],
        env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},stderr=subprocess.DEVNULL,timeout=25)


def storage(names,baseline):
    check(sha(docker('info','--format','{{.ID}}').strip())==baseline['engineIdSha256'],'ENGINE_CHANGED')
    keys=('Name','Driver','Scope','Labels','Options','Mountpoint','CreatedAt')
    rows={x['Name']:x for x in json.loads(docker('volume','inspect',*names.values()))}
    check(set(rows)==set(names.values()),'VOLUME_SET')
    selected={role:{k:rows[name].get(k) for k in keys} for role,name in names.items()}
    check(sha(canonical(selected))==baseline['volumeMetadataSha256'],'VOLUME_CHANGED')
    for name in names.values():
        check(not docker('ps','-aq','--filter','volume='+name).strip(),'VOLUME_ATTACHED')
    prefix='ido-mobile-candidate-v1-'+DEP+'-'
    check(not any(n.startswith(prefix) for n in docker('ps','-a','--format','{{.Names}}').decode().splitlines()),'CONTAINER_PRESENT')
    check(not any(n.startswith(prefix) for n in docker('network','ls','--format','{{.Name}}').decode().splitlines()),'NETWORK_PRESENT')


def freeze_files():
    k=Path('/etc/ido-account-deletion')/DEP
    j=VAR/'ido-account-deletion'/DEP/'journal'
    check(k.resolve(strict=True)==k and j.resolve(strict=True)==j,'JOURNAL_PATH')
    check({p.name for p in k.iterdir()}=={'key'} and {p.name for p in j.iterdir()}=={'baseline.coverage'},'JOURNAL_MEMBERS')
    out=[]
    for path in (k/'key',j/'baseline.coverage'):
        s=path.lstat()
        check(stat.S_ISREG(s.st_mode) and s.st_uid==1000 and s.st_nlink==1 and not s.st_mode&0o077,'JOURNAL_METADATA')
        out.append([s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_size,s.st_mtime_ns,s.st_ctime_ns])
    return out


def inspect_fences():
    import host_unit_control as H
    check(js(FENCES/'active')['operationId']==OP,'FENCE_MARKER')
    raw=('[Unit]\nRefuseManualStart=yes\nConditionPathExists=!'+str(FENCES/'active')+'\n').encode()
    name='zz-ido-maintenance-'+OP+'.conf'
    existing=set()
    for row in js(FENCES/'fences-attempt.json')['fences']:
        unit=row['unit']
        check(re.fullmatch(r'[A-Za-z0-9@_.-]{1,150}\.(service|timer)',unit),'FENCE_UNIT')
        path=SYSTEMD/(unit+'.d')/name
        check(row['path']==str(path) and row['sha256']==sha(raw),'FENCE_BINDING')
        if unit==MAIN:
            check(not os.path.lexists(path),'UNEXPECTED_MAIN_FENCE')
        else:
            check(file_bytes(path)==raw and path not in existing,'FENCE_CHANGED')
            existing.add(path)
    check(len(existing)==86 and set(SYSTEMD.glob('*.d/'+name))==existing,'FENCE_COUNT')
    check(all(SYSTEMD/(t+'.d')/name in existing for t in TIMERS),'TIMER_FENCE_ABSENT')
    for t in TIMERS:
        config = H.configuration(t)
        check(config['RefuseManualStart'] and str(SYSTEMD/(t+'.d')/name) in config['DropInPaths']
              and ['ConditionPathExists', False, True, str(FENCES/'active')] in config['Conditions'], 'TIMER_FENCE_NOT_LOADED')


def scoped_locks(stack, scope):
    import root_runtime_control as R, deployment_lease as L
    root_dirs(PRIVATE)
    check(scope['lockPath']==str(PRIVATE/'lock'),'LEASE_PATH')
    fd=os.open(PRIVATE/'lock',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    stack.callback(os.close,fd)
    check(list(L._metadata(os.fstat(fd)))==scope['lockIdentity'] and os.fstat(fd).st_uid==0,'LEASE_IDENTITY')
    fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
    owner,identity=R.directory(OWNER,1000,0o700)
    stack.callback(os.close,owner)
    lock=os.open('owner.lock',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK,dir_fd=owner)
    stack.callback(os.close,lock)
    s=os.fstat(lock)
    check(stat.S_ISREG(s.st_mode) and s.st_uid==s.st_gid==1000 and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600,'OWNER_LOCK')
    fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
    def check_locks():
        check(os.path.samestat(os.fstat(fd),(PRIVATE/'lock').lstat()) and os.path.samestat(s,os.stat('owner.lock',dir_fd=owner,follow_symlinks=False))
              and os.path.samestat(os.fstat(owner),OWNER.lstat()),'LOCK_REPLACED')
    check_locks()
    return owner,check_locks


def user_transition(owner,original,target,phase_bytes):
    import root_runtime_control as R
    pid=os.fork()
    if pid==0:
        try:
            os.setgroups([]);os.setgid(1000);os.setuid(1000)
            check(os.getresuid()==(1000,)*3 and os.getresgid()==(1000,)*3,'OWNER_UID')
            current=R.read_at(owner,'state.json',1000,0o600)
            exists=lambda n:os.path.lexists(OWNER/n)
            check(current in (original,target),'OWNER_STATE_CHANGED')
            if exists(PHASE):
                check(not exists(ARCHIVED) and current==original and R.read_at(owner,PHASE,1000,0o600)==phase_bytes,'PHASE_CHANGED')
                os.rename(PHASE,ARCHIVED,src_dir_fd=owner,dst_dir_fd=owner)
            check(not exists(PHASE) and R.read_at(owner,ARCHIVED,1000,0o600)==phase_bytes,'PHASE_ARCHIVE')
            os.fsync(owner)
            if current==original:
                with tempfile.NamedTemporaryFile(dir=OWNER,prefix='.closed-0148-',delete=False) as f:
                    temp=Path(f.name).name
                    f.write(target);f.flush();os.fsync(f.fileno())
                try:
                    check(R.read_at(owner,temp,1000,0o600)==target and R.read_at(owner,'state.json',1000,0o600)==original,'STATE_PREIMAGE')
                    os.replace(temp,'state.json',src_dir_fd=owner,dst_dir_fd=owner)
                finally:
                    if exists(temp):os.unlink(temp,dir_fd=owner)
            os.fsync(owner)
            check(R.read_at(owner,'state.json',1000,0o600)==target,'OWNER_READBACK')
            os._exit(0)
        except BaseException:os._exit(1)
    check(os.waitpid(pid,0)[1]==0,'OWNER_HANDOFF_INCOMPLETE')


def historical_container(phase):
    bindings = phase['containers']
    check(isinstance(bindings, dict) and set(bindings) == {'app-db'}, 'DB_BINDING_ROLE')
    row = bindings['app-db']
    check(isinstance(row, dict) and set(row) == {'id', 'configSha256', 'startDispatched'}
          and row['startDispatched'] is False, 'DB_BINDING_STATE')
    for key in ('id', 'configSha256'):
        check(isinstance(row[key], str) and re.fullmatch('[a-f0-9]{64}', row[key]), 'DB_BINDING_IDENTITY')
    return row['id']


def absent_binding(identifier):
    # Match the full ID even if the container was renamed or has no mounts.
    ids = docker('container','ls','--all','--no-trunc','--format','{{.ID}}').decode('ascii').splitlines()
    check(all(re.fullmatch('[a-f0-9]{64}', item) for item in ids) and identifier not in ids, 'HISTORICAL_CONTAINER_PRESENT')


def execute():
    check(sys.flags.isolated and sys.dont_write_bytecode and os.geteuid()==os.getuid()==0 and
          socket.gethostname().split('.')[0]=='ido-staging-app-01','FIXED_HOST')
    load_bundle()
    import maintenance_journal as M, host_execution_controller as C, root_runtime_control as R
    import production_release_context as X, host_unit_control as H, cooperative_unit_control as U
    scope=js(WORK/SCOPE_FILE)
    check(scope['operationId']==OP and scope['capsuleSha256']==CAPSULE_PIN==sha(file_bytes(WORK/'capsule.json')) and
          scope['bootId']==Path('/proc/sys/kernel/random/boot_id').read_text().strip(),'STOP_SCOPE')
    with contextlib.ExitStack() as stack:
        owner,locks=scoped_locks(stack,scope)
        from retained_0148 import Handoff, InheritedFences
        previous = Handoff(file_bytes(SOURCE/'retained-0148-binding.json'))
        inherited = InheritedFences(previous, OP)
        original_metadata = previous.verify(OP)
        claim=js(previous.claim)
        check(claim==dict(bundleSha256=BUNDLE,operationId=OP,stateDirectory=str(WORK)),'EXECUTION_CLAIM')
        plan=js(MAINT/'plan.json');events=M.validate_events(js(MAINT/'events.json'),plan)
        check(plan['operationId']==OP and plan['executionId']==DEP and plan['fromTemplateSha256']==OLD_PIN
              and events['revision']==13 and events['events'][-1]['action']=='verify-maintenance-db'
              and events['events'][-1]['phase']=='attempted','CHECKPOINT')
        stop=js(WORK/'stop-result.json')
        check(stop['status']=='prearm-gates-closed-owner-stopped' and stop['admissionClosed'] and stop['ownerUnitStopped']
              and js(WORK/'failure.json')['code']=='PRODUCTION_OWNER_START_UNCONFIRMED','STOP_RESULT')
        check(not any(os.path.lexists(WORK/n) for n in ('owner-started.json','guardian-selected.json','recovery-ready.json','recovery-accepted.json','recovery-imported.json'))
              and not os.path.lexists(OWNER/('launch0149-migration-'+OP)) and not os.path.lexists(PRIVATE/('guardian-'+OP)/'arm.json'),'LATER_STAGE_PRESENT')
        check(not any(os.path.lexists(MAINT/n) for n in ('database-ready.json','continuation-dispatch.json','continuation-verified.json')), 'LATER_STAGE_PRESENT')
        for n in ('backup-custody','journal-recovery'):
            root_dirs(MAINT/n);check(not any((MAINT/n).iterdir()),'RECOVERY_ALREADY_USED')
        old=X.O.RuntimeInputs(X.K.ROOT,plan['fromManifestSha256'],OLD_PIN)
        new=X.O.RuntimeInputs(X.D.AFTER,plan['toManifestSha256'],plan['toTemplateSha256'])
        for gate,runtime in zip(scope['gates'],(old,new),strict=True):
            check(gate['path']==str(runtime.root/'admission') and C.G.directory_identity(gate['path'],0o755)==gate['identity'],'GATE_IDENTITY')
        prefix=js(WORK/PREFIX_FILE);check(prefix['status']=='old-runtime-stopped-and-template-handed-off','PREFIX')
        baseline=prefix['maintenance']['resourceBaseline']
        handoff=js(MAINT/'handoff-intent.json')
        check(handoff['binding']['operationId']==OP and handoff['fromState']['revision']==FROM_REV
              and handoff['fromStateSha256']==sha(canonical(handoff['fromState'])+b'\n'),'FROM_STATE')
        before=handoff['fromState']
        staged=dict(before,revision=REV,runtimeTemplateSha256=new.pins['template'])
        target=dict(staged,revision=REV+1,runtimeTemplateSha256=OLD_PIN)
        names={r:'ido-mobile-candidate-v1-'+DEP+'-'+r for r in ('app-db','identity-db')}
        check(staged['resources']==dict(container={},network={},volume=names) and staged['status']=='stopped' and
              staged['executionId']==DEP and staged['pending'] is None and before['revision']+1<REV,'OWNER_SCOPE')
        for rt,v in ((old,target),(new,staged)):rt.modules['linux-state'].validate(v,DEP,plan['authoritySha256'])
        snap=R.read_at(owner,'state.json',1000,0o600)
        original=canonical(staged)+b'\n';wanted=canonical(target)+b'\n'
        have_intent=os.path.lexists(INTENT)
        check(sys.argv[1:] in (['apply'],['review']), 'EXPECTED_ACTION')
        check(sys.argv[1:] != ['review'] or not have_intent, 'HANDOFF_ALREADY_STARTED')
        check(snap==original or (have_intent and snap==wanted),'STATE_REVISION')
        archived=os.path.lexists(OWNER/ARCHIVED)
        check(archived!=os.path.lexists(OWNER/PHASE) and (not archived or have_intent),'PHASE_FILES')
        phase_bytes=R.read_at(owner,ARCHIVED if archived else PHASE,1000,0o600)
        phase=json.loads(phase_bytes);start=dict(before,revision=before['revision']+1,runtimeTemplateSha256=new.pins['template'])
        check(phase['operationId']==OP and phase['phase']=='stopped' and phase['promotion'] is None
              and phase['stateSha256']==sha(canonical(staged)) and phase['stateRevision']==REV and phase['runtimeTemplateSha256']==new.pins['template']
              and phase['planSha256']==sha(new.files['runtime/staged-plan.json'])
              and phase['startClaim']==dict(stateRevision=start['revision'],stateSha256=sha(canonical(start))),'PHASE_BINDING')
        bound_id=historical_container(phase)
        sel=js(MAINT/'owner-start/selection.json')
        drop={u:SYSTEMD/(u+'.d')/'zz-0149-owner.conf' for u in (MAIN,REC)}
        check(sel['operationId']==OP and set(sel['filePins'])=={str(p) for p in drop.values()},'DROPIN_SCOPE')
        hold={u:p.with_name('zzzz-closed-0148-'+OP+'.conf') for u,p in drop.items()}
        fence_raw=('[Unit]\nRefuseManualStart=yes\nConditionPathExists=!'+str(INTENT)+'\n').encode()
        original_unit_paths = set()
        for unit, staged_drop in drop.items():
            config = sel['configurations'][unit]
            original_unit_paths.add(config['FragmentPath'])
            original_unit_paths.update(path for path in config['DropInPaths'] if path != str(staged_drop))
        original_units = {path:sha(file_bytes(Path(path))) for path in sorted(original_unit_paths)}
        rows=stopped_history();material=freeze_files()
        check(material==original_metadata, 'PREDECESSOR_JOURNAL_METADATA')
        def guard(deep=False):
            locks()
            for rt in (old,new):check(rt.modules['linux-admission'].verify() is False,'ADMISSION_OPEN')
            for u in ((MAIN,REC,GUARDIAN,*rows) if deep else (MAIN,REC,GUARDIAN,*TIMERS)):
                check(U.drained(U.observe(u)),'UNIT_ACTIVE')
            inspect_fences();storage(names,baseline)
            absent_binding(bound_id)
            if deep:
                InheritedFences(previous, OP)
            check(js(previous.claim)==claim and previous.verify(OP)==material, 'PREDECESSOR_CHANGED')
            # Check both loaded timer fences. The previous generation owns independent conditions.
            for timer in TIMERS:
                inherited.checked_configuration(H.configuration,timer)
            check(freeze_files()==material,'DELETION_BASELINE_CHANGED')
        guard(True)
        receipt=dict(operationId=OP,sourceBundle=BUNDLE,sourceRevision=REV,targetRevision=REV+1,
                     oldTemplate=OLD_PIN,sourceStateSha256=sha(original),targetStateSha256=sha(wanted),
                     originalState=staged,phaseFileSha256=sha(phase_bytes),selectionSha256=sha(canonical(sel)),
                     priorActiveTimers=sorted(k for k,v in rows.items() if v=='active'),journalMetadata=material,
                     originalUnitFiles=original_units,volumeMetadataSha256=baseline['volumeMetadataSha256'])
        for u,p in drop.items():
            saved=p.with_name(p.name+'.closed-'+OP)
            one=os.path.lexists(p);check(one!=os.path.lexists(saved) and (one or have_intent),'DROPIN_POSITION')
            check(sha(file_bytes(p if one else saved))==sel['filePins'][str(p)],'DROPIN_DIGEST')
            if not have_intent:
                check(not os.path.lexists(hold[u]),'UNEXPECTED_HOLD')
                cfg=H.configuration(u)
                expect=H.stopped_configuration(u,sel['configurations'][u],cfg)
                # This pinned exec service likewise reports zero once fully drained.
                if (u==MAIN and expect['service']['Type']=='exec' and expect['service']['WatchdogUSec']==300000000
                    and cfg['service']['WatchdogUSec']==0):
                    check(U.drained(U.observe(u)) and b'WatchdogSec=300' in file_bytes(p).splitlines(),'STOPPED_WATCHDOG')
                    expect=dict(expect,service=dict(expect['service'],WatchdogUSec=0))
                check(cfg==expect,'STAGED_SERVICE_CONFIG')
        if sys.argv[1:] == ['review']:
            return dict(status='0148-closed-handoff-reviewed', operationId=OP,
                        stateRevision=REV, historicalBindingAbsent=True, volumeConsumers=0,
                        previousActiveUnits=EXPECTED_ACTIVE, priorAndCurrentFencesVerified=True,
                        admissionClosed=True, deploymentReady=False)
        check(sys.argv[1:]==['apply'], 'EXPECTED_ACTION')
        publish(INTENT,canonical(receipt)+b'\n',0o400)
        def verify_holds():
            for u,p in hold.items():
                check(file_bytes(p)==fence_raw and stat.S_IMODE(p.lstat().st_mode)==0o644, 'HOLD_BYTES')
                cfg=H.configuration(u)
                check(cfg['RefuseManualStart'] is True and str(p) in cfg['DropInPaths'] and
                      ['ConditionPathExists',False,True,str(INTENT)] in cfg['Conditions'],'HOLD_NOT_LOADED')
        def verify_old():
            verify_holds()
            check(all(sha(file_bytes(Path(path)))==digest for path,digest in original_units.items()),'OLD_UNIT_FILE_CHANGED')
            for u,p in drop.items():
                cfg=H.configuration(u)
                expected=set(sel['configurations'][u]['DropInPaths'])-{str(p)}|{str(hold[u])}
                check(set(cfg['DropInPaths'])==expected and cfg['FragmentPath']==sel['configurations'][u]['FragmentPath'],'OLD_DROPINS')
            check(C.projection(H.configuration(MAIN))==scope['allowedServices'][0],'OLD_MAIN_CONFIG')
        if not os.path.lexists(DONE):
            for p in hold.values():publish(p,fence_raw,0o644)
            H.command(['/usr/bin/systemctl','daemon-reload'])
            verify_holds();guard()
            for u,p in drop.items():
                saved=p.with_name(p.name+'.closed-'+OP)
                if os.path.lexists(p):
                    check(not os.path.lexists(saved) and sha(file_bytes(p))==sel['filePins'][str(p)],'DROPIN_PREIMAGE')
                    os.rename(p,saved)
                fsyncdir(p.parent)
            H.command(['/usr/bin/systemctl','daemon-reload'])
            verify_old();guard()
            user_transition(owner,original,wanted,phase_bytes)
        verify_old();guard(True)
        check(R.read_at(owner,'state.json',1000,0o600)==wanted and not os.path.lexists(OWNER/PHASE)
              and R.read_at(owner,ARCHIVED,1000,0o600)==phase_bytes,'FINAL_OWNER_STATE')
        result=dict(status='0148-template-restored-stopped',operationId=OP,stateRevision=REV+1,
                    priorActiveTimers=receipt['priorActiveTimers'],admissionClosed=True,ownerUnitsHeld=True,
                    timerStarts=0,originalVolumeConsumers=0,deletionJournalRetained=True,databaseWrites=0,deploymentReady=False)
        publish(DONE,canonical(result)+b'\n',0o400)
        return result


if __name__=='__main__':
    try: print(json.dumps(execute(),separators=(',',':')))
    except Exception as exc:
        reason=str(exc) if isinstance(exc,ValueError) and re.fullmatch('[A-Z0-9_]{1,100}',str(exc)) else type(exc).__name__
        print(json.dumps(dict(status='handoff-incomplete',reason=reason,line=__import__('traceback').extract_tb(exc.__traceback__)[-1].lineno,
                              intentPresent=os.path.lexists(INTENT),deploymentReady=False)))
        sys.exit(2)
