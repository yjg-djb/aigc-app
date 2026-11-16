"""Real selected systemd peer + root host encryption + Windows signed reply.

DB identities and prior lifecycle are explicit fixtures. No database, product
service or production credential is opened. The caller owns a private mount
namespace for the local systemd host key used by this test.
"""
import json,os,shutil,socket,stat,subprocess,sys,time,uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
import maintenance_owner_channel as K
import maintenance_journal as M
import deployment_lease as L
import production_backup_custody as Q
import test_backup_custody as T

def command(args):
    value=subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=20)
    if value.returncode:raise ValueError('CUSTODY_IPC_COMMAND_FAILED')
    return value.stdout

def write(path,raw,uid=0,mode=0o400):
    fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
    with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())
    os.chown(path,uid,uid);os.chmod(path,mode)

def child(root):
    selection=json.loads((root/'selection.json').read_bytes());state=json.loads((root/'state.json').read_bytes())
    client=K.Client(selection,lambda:None);directory=root/'owner'
    def call(mode,data):return client.custody(mode,data,state)
    client.request('run',state);client.request('ready',state);client.request('continue',state)
    key=os.urandom(32);sealed=call('seal',key)
    assert call('unseal',sealed)==key
    receipt,files=T.fixture(selection['operationId'],key);key=None
    envelope=call('export',receipt)
    write(directory/'request.json',K.canonical(dict(envelope=Q.R.b64(envelope),receipt=Q.R.b64(receipt),
        files={n:Q.R.b64(raw) for n,raw in files.items()})),os.geteuid())
    deadline=time.monotonic()+80
    while not (directory/'proof.json').exists():
        assert time.monotonic()<deadline,'WINDOWS_RECEIPT_TIMEOUT'
        client.request('run',state);time.sleep(.05)
    proof=(directory/'proof.json').read_bytes()
    assert call('verify',proof)==b'VERIFIED' and call('check',receipt)==b'VERIFIED'
    write(directory/'result.json',K.canonical(dict(status='passed',uid=os.geteuid(),pid=os.getpid(),
        realHostKeyRoundtrip=True,windowsSignedReceiptAccepted=True,backupReceiptSha256=Q.B.sha(receipt),
        syntheticDumps=True,realDatabaseRestore=False,journalRecoveryVerified=False,migrationAuthorized=False)),os.geteuid())

def run(root,exchange):
    root=root/'ipc';root.mkdir(mode=0o755)
    directory=root/'deployment';directory.mkdir(mode=0o700)
    custody=root/'custody';custody.mkdir(mode=0o700)
    owner=root/'owner';owner.mkdir(mode=0o700);os.chown(owner,65534,65534)
    progress=M.canonical(dict(format='ido-ai-deployment-progress-v1',executionId=L.EXECUTION,
        manifestSha256=L.MANIFEST,revision=289,phase='opened'))
    write(directory/'lock',b'',mode=0o600);write(directory/'progress.json',progress,mode=0o600)
    lease=L._Lease(directory,L.EXECUTION,L.MANIFEST,M.sha(progress),lambda:True,lambda b:b==progress)
    plan=dict(format='ido-launch0149-maintenance-plan-v1',executionId=L.EXECUTION,operationId=str(uuid.uuid4()),
        sourceCommit=M.SOURCE,progressRevision=289,expiresAt=int(time.time())+300,recoveryMode='stop-only-no-replay',
        **{k:M.sha(k.encode()) for k in M.HASH_FIELDS});plan['progressSha256']=M.sha(progress)
    journal=M.MaintenanceJournal.create(lease,plan,lambda v:v==plan,lambda *_:True)
    for action in M.ACTIONS:
        token=journal.attempt(action);journal.authorize_dispatch(token);journal.complete(token,'confirmed','a'*64,lambda *_:True)
    assert journal.snapshot()['revision']==14
    unit='ido-custody-ipc-'+uuid.uuid4().hex+'.service'
    selection=dict(operationId=plan['operationId'],executionId=L.EXECUTION,authoritySha256=plan['authoritySha256'],
        runtimePins=dict(manifest=plan['toManifestSha256'],template=plan['toTemplateSha256']),main=unit,recovery=unit,
        rootProcess=K.process(os.getpid()),uid=65534,gid=65534,endpoint=str(root/'owner.sock'))
    state=dict(executionId=L.EXECUTION,authoritySha256=plan['authoritySha256'],runtimeTemplateSha256=plan['toTemplateSha256'])
    public=json.loads((exchange/'public.json').read_bytes())
    work=Q.BackupKeyCustody(plan['operationId'],custody,public,guard=lambda:True)
    server=K.RootControl(journal,selection,authenticate=lambda:True,read_state=lambda:state,
        verify_ready=lambda _:dict(databaseReady=True,fixtureOnly=True,databaseIds={r+'-db':M.sha(r.encode()) for r in ('app','identity')}),verify_completed=lambda _:None,custody=work)
    server.enabled=True
    write(root/'selection.json',K.canonical(selection),mode=0o444);write(root/'state.json',K.canonical(state),mode=0o444)
    try:
        # An unrelated root peer must not become the selected nonroot owner.
        outsider=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET);outsider.connect(selection['endpoint'])
        server.serve_one();outsider.close();assert not server.failed and not work.used
        command(['/usr/bin/systemd-run','--quiet','--unit='+unit,'--property=User=65534','--property=Group=65534',
            '--property=Type=exec','--property=Restart=no','--property=RuntimeMaxSec=120',
            '--property=StandardOutput=null','--property=StandardError=null',
            '/usr/bin/python3','-I','-B',str(Path(__file__)), '--child',str(root)])
        deadline=time.monotonic()+110;exported=delivered=False
        while not (owner/'result.json').exists():
            assert time.monotonic()<deadline,'IPC_TIMEOUT'
            server.serve_one();assert not server.failed,getattr(server,'last_error','ROOT_FAILED')
            request=owner/'request.json'
            if request.exists() and not exported:
                write(exchange/'request.json',request.read_bytes());exported=True
            proof=exchange/'proof.json'
            if proof.exists() and not delivered:
                write(owner/'proof.json',proof.read_bytes(),65534);delivered=True
        result=json.loads((owner/'result.json').read_bytes())
        assert server.process['pid']==result['pid'] and server.continuation and work.proof is not None
        assert work.output.read('recovery-receipt.json',16384)==(exchange/'proof.json').read_bytes()
        result.update(authenticatedMainProcess=True,unauthorizedRootPeerRefused=True,
            rootProofPersisted=True,requests=server.requests,realSystemd=True)
        return result
    finally:
        command(['/usr/bin/systemctl','stop',unit])
        active=command(['/usr/bin/systemctl','show','--value','--property=ActiveState',unit]).strip()
        assert active in (b'inactive',b'failed',b'')
        subprocess.run(['/usr/bin/systemctl','reset-failed',unit],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        server.close();work.close();journal.close();lease.close()
        assert root.parent.name.startswith('ido-custody-test-') and root.name=='ipc'
        shutil.rmtree(root)

if __name__=='__main__':
    if sys.argv[1]=='--child':child(Path(sys.argv[2]))
