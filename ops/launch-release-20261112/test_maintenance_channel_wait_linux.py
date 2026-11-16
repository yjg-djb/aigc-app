"""Local real Unix socket reproduction of the existing client's 20s budget.

The root responder is deliberately delayed; this isolates protocol behavior,
not the timing of the actual production recovery validation.
"""
import json,os,select,shutil,socket,sys,time,uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent))
import maintenance_owner_channel as K
def main():
    assert sys.platform == 'linux' and os.geteuid() == 0
    root=Path('/run')/('ido-channel-wait-'+uuid.uuid4().hex);root.mkdir(mode=0o755)
    cases=[]
    try:
     for label,delay in (('immediate-valid-reply',0),('root-blocked-for-21s',21)):
      endpoint=root/(label+'.sock');listener=socket.socket(socket.AF_UNIX,socket.SOCK_SEQPACKET)
      listener.bind(str(endpoint));os.chown(endpoint,0,65534);os.chmod(endpoint,0o660);listener.listen(1);listener.settimeout(5)
      selection=dict(uid=65534,gid=65534,endpoint=str(endpoint),rootProcess=K.process(os.getpid()),operationId=str(uuid.uuid4()))
      r,w=os.pipe();pid=os.fork()
      if pid==0:
       os.close(r);listener.close();os.setgroups([]);os.setgid(65534);os.setuid(65534)
       start=time.monotonic()
       try:K.Client(selection,lambda:None).request('run',{});result={'status':'accepted'}
       except Exception as e:result={'status':'refused','errorType':type(e).__name__}
       result['elapsedSeconds']=round(time.monotonic()-start,3)
       with os.fdopen(w,'wb') as out:out.write(K.canonical(result))
       os._exit(0)
      os.close(w);channel,_=listener.accept();raw,_=K.receive(channel)
      time.sleep(delay);send_error=None
      try:channel.send(K.canonical(dict(requestSha256=K.sha(raw),allowed=True)))
      except Exception as e:send_error=type(e).__name__
      ready,_,_=select.select([r],[],[],5);assert ready
      result=json.loads(os.read(r,8192));os.close(r);_,status=os.waitpid(pid,0);assert os.WIFEXITED(status) and os.WEXITSTATUS(status)==0
      channel.close();listener.close();endpoint.unlink()
      cases.append(dict(case=label,rootReplyError=send_error,**result))
     assert cases[0]['status']=='accepted'
     assert cases[1]['status']=='refused' and cases[1]['errorType']=='TimeoutError' and cases[1]['rootReplyError']=='BrokenPipeError'
     assert 19<=cases[1]['elapsedSeconds']<=23
    finally:
     assert root.parent==Path('/run') and root.name.startswith('ido-channel-wait-') and not list(root.iterdir());root.rmdir()
    print(json.dumps(dict(status='existing-timeout-reproduced',cases=cases,realUnixSocket=True,clientUid=65534,
     deliberateRootDelay=True,actualRecoveryDurationMeasured=False,sourceUnchanged=True,cleanupConfirmed=not root.exists(),deploymentReady=False)))

if __name__ == '__main__':main()
