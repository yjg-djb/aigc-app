"""Real unchanged 20s client, cooperative root exchange; delayed work is a fixture."""
import json,os,select,socket,tempfile,time,types,uuid
from pathlib import Path
from unittest.mock import patch
import host_execution_controller as C
import maintenance_owner_channel as K
import execution_bundle as E

def main():
    assert os.geteuid()==0 and socket.gethostname().split('.')[0]!='ido-staging-app-01'
    with tempfile.TemporaryDirectory(prefix='ido-recovery-responsive-',dir='/run') as folder:
        base=Path(folder);base.chmod(0o755);root=base/'exchange';root.mkdir(mode=0o700)
        op=str(uuid.uuid4());c=object.__new__(C.X.ReleaseContext);c.verify=lambda:True
        c.journal=types.SimpleNamespace(plan={'operationId':op})
        c.owner_start=types.SimpleNamespace(server=types.SimpleNamespace(continuation=True),resources=types.SimpleNamespace(root=root))
        p=types.SimpleNamespace(root=root,value={'operationId':op},digest='a'*64,recheck=lambda:True)
        backup=root/('launch0149-backup-'+op);backup.mkdir();(backup/'recovery-request.json').write_bytes(b'explicit-fixture')
        request=dict(operationId=op,receipt=b'r',backupEnvelope=b'b',journalEnvelope=b'j',files={n:b'ciphertext' for n in E.MATERIALS-{'receipt.json','backup-envelope.json','journal-envelope.json'}})
        def delayed(context):
            for name in ('source','materials'):
                time.sleep(11);yield name
            return request
        endpoint=base/'channel.sock'
        with socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET) as listener:
            listener.bind(str(endpoint));os.chown(endpoint,0,65534);os.chmod(endpoint,0o660);listener.listen(4);listener.settimeout(3)
            selection=dict(uid=65534,gid=65534,endpoint=str(endpoint),rootProcess=K.process(os.getpid()),operationId=op)
            r,w=os.pipe();pid=os.fork()
            if pid==0:
                os.close(r);listener.close();os.setgroups([]);os.setgid(65534);os.setuid(65534)
                result=dict(status='passed',requests=[])
                try:
                    client=K.Client(selection,lambda:None)
                    for _ in range(4):
                        started=time.monotonic();client.request('run',{})
                        result['requests'].append(round(time.monotonic()-started,3))
                except BaseException as error:result.update(status='failed',errorType=type(error).__name__)
                with os.fdopen(w,'wb') as out:out.write(E.canonical(result))
                os._exit(0)
            os.close(w);x=C.RecoveryExchange(c,p);started=time.monotonic()
            try:
                with patch.object(C.V,'recovery_request_steps',side_effect=delayed):
                    for _ in range(4):
                        assert x.poll()=='pending'
                        channel,_=listener.accept()
                        with channel:
                            raw,credentials=K.receive(channel)
                            channel.send(K.canonical(dict(requestSha256=K.sha(raw),allowed=True)))
                ready,_,_=select.select([r],[],[],3);assert ready
                answer=json.loads(os.read(r,8192));assert answer['status']=='passed',answer
                assert len(answer['requests'])==4 and max(answer['requests'])<20
                assert time.monotonic()-started>20 and x.exported and not x.accepted
            finally:
                os.close(r);_,status=os.waitpid(pid,0);assert os.WIFEXITED(status)
        rows=[json.loads(f.read_bytes()) for f in sorted(root.glob('recovery-step-*.json'))]
        value=dict(status='passed',clientSourceSha256=E.sha(Path(K.__file__).read_bytes()),realUnixSocket=True,
            clientUid=65534,sourceAndRecoveryWorkAreFixtures=True,actualRecoveryDurationMeasured=False,
            clientTimeoutSeconds=20,delayedWorkSeconds=22,ownerRequests=answer['requests'],steps=rows,
            noRecoveryProofGranted=not x.accepted,serverActions=0,deploymentReady=False)
    value['cleanupConfirmed']=not base.exists();print(json.dumps(value))

if __name__=='__main__':main()
