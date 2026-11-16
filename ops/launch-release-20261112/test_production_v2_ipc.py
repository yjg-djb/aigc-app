"""Real systemd owner/capsule/root/Windows recovery wait; synthetic DB/journal.

The preceding lifecycle and DB identities are explicit fixtures. No migration
or service promotion is claimed by this focused communication integration.
"""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
import types
import uuid


def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m


def write(path,raw,uid=0,mode=0o400):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as stream:stream.write(raw);stream.flush();os.fsync(stream.fileno())
    os.chown(path,uid,uid);os.chmod(path,mode)


def child(root):
    E=load('v2_selected_entry',root/'entry/staged_service_entry.py')
    raw=(root/'entry/capsule.json').read_bytes();package=E.Package(root/'entry/capsule.json',E.sha(raw))
    K=load('v2_selected_channel',root/'entry/maintenance_owner_channel.py')
    N=load('selected_maintenance',root/'entry/selected_maintenance.py')
    s=package.s;state=json.loads((root/'state.json').read_bytes())
    client=K.Client(s,package.recheck)
    inputs=types.SimpleNamespace(root=Path(s['runtimeDirectory']),pins=s['runtimePins'])
    plan={k:s[k] for k in ('operationId','executionId','authoritySha256')}
    continuation=N.prepare(package,client,inputs,plan)
    client.request('run',state);client.request('ready',state);client.request('continue',state)
    def health():
        client.request('run',state)
        notify=socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM)
        try:notify.connect(os.environ['NOTIFY_SOCKET']);notify.send(b'WATCHDOG=1')
        finally:notify.close()
    owner=types.SimpleNamespace(external_guard=lambda _:client.request('run',state),
        check=health,journal=types.SimpleNamespace(snapshot=state))
    Q=continuation.Q;keys=Q.OwnerKeys(client,owner)
    key=os.urandom(32);sealed=keys.seal_key(key);assert keys.unseal_key(sealed)==key
    sys.path.append(str(root.parent))
    import test_production_journal_recovery as J
    expected=keys.read_journal();receipt,files=J.backup_fixture(s['operationId'],key,expected);key=None
    backup=json.loads(receipt);folder=root/'owner'/('launch0149-backup-'+s['operationId']);folder.mkdir(mode=0o700)
    write(folder/'receipt.json',receipt,os.geteuid())
    for name,raw in files.items():write(folder/name,raw,os.geteuid())
    assert continuation.recover(owner,keys,folder,backup)
    assert keys.check_full(backup)
    continuation.close()
    write(root/'owner/result.json',Q.B.canonical(dict(status='passed',pid=os.getpid(),uid=os.geteuid(),
        productionCapsuleLoaded=True,productionRecoveryWait=True,rootDualSignatureAccepted=True,
        realSystemd=True,realDatabaseRestore=False,syntheticDatabaseAndJournal=True,
        migrationExecuted=False,wholePackageRehearsal=False)),os.geteuid())


def run(root,exchange):
    sys.path.insert(0,str(root))
    import deployment_lease as L
    import maintenance_journal as M
    import maintenance_owner_channel as K
    import production_backup_custody as Q
    import production_owner_v2 as V
    import production_owner_start as S
    import production_release_context as A
    import production_journal_recovery as J
    import test_production_journal_recovery as T
    base=root/'ipc';base.mkdir(mode=0o755)
    def command(args):
        p=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=20)
        if p.returncode:raise ValueError('V2_IPC_COMMAND_FAILED')
        return p.stdout
    private=base/'deployment';private.mkdir(mode=0o700)
    for name in ('custody','journal-recovery'): (base/name).mkdir(mode=0o700)
    owner=base/'owner';owner.mkdir(mode=0o700);os.chown(owner,65534,65534)
    progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=L.EXECUTION,manifestSha256=L.MANIFEST,revision=289,phase='opened'))
    write(private/'lock',b'',mode=0o600);write(private/'progress.json',progress,mode=0o600)
    lease=L._Lease(private,L.EXECUTION,L.MANIFEST,M.sha(progress),lambda:True,lambda b:b==progress)
    plan=dict(format='ido-launch0149-maintenance-plan-v1',executionId=L.EXECUTION,operationId=str(uuid.uuid4()),
        sourceCommit=M.SOURCE,progressRevision=289,expiresAt=int(time.time())+300,recoveryMode='stop-only-no-replay',
        **{k:M.sha(k.encode()) for k in M.HASH_FIELDS});plan['progressSha256']=M.sha(progress)
    journal=M.MaintenanceJournal.create(lease,plan,lambda v:v==plan,lambda *_:True)
    for action in M.ACTIONS:
        token=journal.attempt(action);journal.authorize_dispatch(token);journal.complete(token,'confirmed','a'*64,lambda *_:True)
    unit='ido-v2-ipc-'+uuid.uuid4().hex+'.service'
    s=dict(operationId=plan['operationId'],executionId=L.EXECUTION,authoritySha256=plan['authoritySha256'],
        runtimePins=dict(manifest=plan['toManifestSha256'],template=plan['toTemplateSha256']),main=unit,recovery=unit,
        rootProcess=K.process(os.getpid()),uid=65534,gid=65534,endpoint=str(base/'owner.sock'),runtimeDirectory=str(base/'runtime'))
    ids={r+'-db':M.sha(r.encode()) for r in ('app','identity')}
    state=dict(resources=dict(container=ids),executionId=L.EXECUTION,authoritySha256=plan['authoritySha256'],runtimeTemplateSha256=plan['toTemplateSha256'])
    public=json.loads((exchange/'public.json').read_bytes())
    disk,expected,_,_=T.disk_fixture(base)
    recovery=J.JournalRecovery(plan['operationId'],disk,expected,base/'journal-recovery',public,guard=lambda:True)
    custody=Q.BackupKeyCustody(plan['operationId'],base/'custody',public,guard=lambda:True,journal_recovery=recovery)
    ready=dict(databaseReady=True,fixtureOnly=True,databaseIds=ids)
    server=K.RootControl(journal,s,authenticate=lambda:True,read_state=lambda:state,verify_ready=lambda _:ready,
        verify_completed=lambda _:None,custody=custody);server.enabled=True
    context=object.__new__(A.ReleaseContext);starter=object.__new__(S.MaintenanceOwnerStart)
    starter.s=s;starter.server=server;starter.verify_ready=lambda _:ready
    starter.resources=types.SimpleNamespace(root=owner,read_state=lambda _:state)
    context.owner_start=starter;context.backup_custody=custody;context.journal_recovery=recovery
    context.newer=None;context.journal=journal
    entry=base/'entry';entry.mkdir(mode=0o755)
    source_map={**{n:n for n in ('staged_service_entry.py','maintenance_owner_channel.py')},**V.SOURCE_MAP}
    sources={n:(root/path).read_bytes() for n,path in source_map.items()}
    for n,raw in sources.items():write(entry/n,raw,mode=0o444)
    capsule=K.canonical(dict(format='ido-launch0149-owner-entry-v2',selection=s,maintenance='selected_maintenance.py',
        sources={n:dict(bytes=len(raw),sha256=M.sha(raw)) for n,raw in sources.items()}))
    write(entry/'capsule.json',capsule,mode=0o444);write(base/'state.json',K.canonical(state),mode=0o444)
    try:
        command(['/usr/bin/systemd-run','--quiet','--unit='+unit,'--property=User=65534','--property=Group=65534',
            '--property=Type=exec','--property=Restart=no','--property=RuntimeMaxSec=120',
            '--property=WatchdogSec=30','--property=NotifyAccess=main','--property=StandardOutput=null',
            '--property=StandardError=append:'+str(base/'child-errors.log'),
            '/usr/bin/python3','-I','-B',str(root/'test_production_v2_ipc.py'),'--child',str(base)])
        deadline=time.monotonic()+110;exported=accepted=False
        while not (owner/'result.json').exists():
            assert time.monotonic()<deadline,'V2_IPC_TIMEOUT'
            server.serve_one();assert not server.failed,getattr(server,'last_error','ROOT_FAILED')
            request=owner/('launch0149-backup-'+s['operationId'])/'recovery-request.json'
            if request.exists() and not exported:
                data=V.recovery_request(context)
                write(exchange/'request.json',K.canonical({k:({n:Q.R.b64(b) for n,b in v.items()} if k=='files'
                     else v if k=='operationId' else Q.R.b64(v)) for k,v in data.items()}));exported=True
            if (exchange/'proof.json').exists() and not accepted:
                V.accept_recovery(context,(exchange/'proof.json').read_bytes());accepted=True
        result=json.loads((owner/'result.json').read_bytes())
        assert server.process['pid']==result['pid'] and accepted and custody.proof is not None and recovery.proof is not None
        result.update(requests=server.requests,rootRequestExportUsed=True,rootAcceptanceUsed=True,authenticatedMainProcess=True)
        return result
    finally:
        command(['/usr/bin/systemctl','stop',unit])
        active=command(['/usr/bin/systemctl','show','--value','--property=ActiveState',unit]).strip()
        assert active in (b'inactive',b'failed',b'')
        subprocess.run(['/usr/bin/systemctl','reset-failed',unit],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        if (base/'child-errors.log').exists():write(exchange/'child-errors.log',(base/'child-errors.log').read_bytes())
        server.close();custody.close();recovery.close();journal.close();lease.close()
        assert base.parent==root and base.name=='ipc';shutil.rmtree(base)


if __name__=='__main__' and sys.argv[1]=='--child':child(Path(sys.argv[2]))
