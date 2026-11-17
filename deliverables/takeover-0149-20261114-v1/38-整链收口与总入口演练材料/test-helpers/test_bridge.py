import base64,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
cli=list((P/'profile').glob('cross-os-*/owner-start-*/docker-cli'))
assert len(cli)==1,cli
files={name:base64.b64encode(path.read_bytes()).decode() for name,path in {
 'new.py':P/'sources/docker-stdio-bridge.py','old.py':O/'docker-stdio-bridge.py'}.items()}
script='FILES='+repr(files)+'\nCLI='+repr('/mnt/c/'+cli[0].as_posix()[3:])+'\n'+r'''
import concurrent.futures,hashlib,importlib.util,json,os,pathlib,shutil,subprocess,time,uuid
p=pathlib.Path('/run')/('ido-maintenance-local-'+uuid.uuid4().hex);p.mkdir(mode=0o755)
def load(n):
 s=importlib.util.spec_from_file_location(n,p/(n+'.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def command(socket,args,data=None):
 env={'PATH':'/usr/bin:/bin','LC_ALL':'C'}
 t=time.monotonic();r=subprocess.run([str(p/'docker-cli'),'--host','unix://'+str(socket),*args],input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=30)
 assert r.returncode==0,('DOCKER_COMMAND',args[:2],r.stderr[:120])
 return r.stdout,time.monotonic()-t
results={};ident=None
try:
 for n,data in FILES.items():(p/n).write_bytes(__import__('base64').b64decode(data))
 shutil.copyfile(CLI,p/'docker-cli');(p/'docker-cli').chmod(0o555)
 for name in ('old','new'):
  bridge=load(name).Bridge(p/'docker.sock')
  try:
   samples=[];engines=set()
   for _ in range(8):
    b,t=command(bridge.path,['info','--format','{{.ID}}']);engines.add(b);samples.append(t)
   assert len(engines)==1
   if results:assert engines==engine_baseline
   else:engine_baseline=engines
   if name=='new':
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
     parallel=list(pool.map(lambda _:command(bridge.path,['info','--format','{{.ID}}']),range(12)))
    assert all(row[0] in engines for row in parallel)
    token=uuid.uuid4().hex;image='sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
    b,_=command(bridge.path,['container','create','--pull=never','--network=none','--read-only','-i','--name','ido-bridge-check-'+token,'--label','io.ido.bridge-test='+token,image,'python','-B','-c','import sys; sys.stdout.buffer.write(sys.stdin.buffer.read())']);ident=b.decode().strip()
    payload=bytes(range(256))*1024
    echoed,_=command(bridge.path,['container','start','--attach','--interactive','--detach-keys=',ident],payload)
    assert echoed==payload,('STREAM_MISMATCH',len(payload),len(echoed),hashlib.sha256(echoed).hexdigest())
    command(bridge.path,['container','rm',ident]);ident=None
    import socket
    s=socket.socket(socket.AF_UNIX,socket.SOCK_STREAM);s.connect(str(bridge.path));s.sendall(b'GET /_ping HTTP/1.1\r\nHost: docker\r\n\r\n');s.close();time.sleep(.3)
   results[name]={'samplesSeconds':samples,'averageSeconds':sum(samples)/len(samples),'engineIdSha256':hashlib.sha256(next(iter(engines))).hexdigest()}
  finally:
   if ident:
    command(bridge.path,['container','rm','--force',ident]);ident=None
   results.setdefault(name,{})['cleanup']=bridge.close()
  assert results[name]['cleanup']['connectionsOpened']==results[name]['cleanup']['connectionsClosed']
 results['status']='passed';results['binaryStreamBytes']=262144;results['parallelCommands']=12;results['productionFilesChanged']=0
 print(json.dumps(results))
finally:
 assert p.parent==pathlib.Path('/run') and p.name.startswith('ido-maintenance-local-')
 shutil.rmtree(p)
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=180)
tag=P/('bridge-check-'+__import__('uuid').uuid4().hex)
tag.with_suffix('.stdout').write_bytes(r.stdout);tag.with_suffix('.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));print(r.stderr.decode(errors='replace')[-2500:]);sys.exit(r.returncode)
