import json,socket,subprocess,time,uuid
from pathlib import Path
name='ido-loopback-probe-'+uuid.uuid4().hex
def docker(args):
 r=subprocess.run(['docker','--context','desktop-linux',*args],capture_output=True,timeout=30);assert r.returncode==0,r.stderr[:100];return r.stdout
program="import socket;s=socket.socket();s.bind(('0.0.0.0',7777));s.listen();\nwhile True:\n c,_=s.accept();v=c.recv(64);c.sendall(v);c.close()"
ident=docker(['run','-d','--pull=never','--name',name,'--label','io.ido.loopback-probe='+name,'--read-only','--cap-drop=ALL',
 '-p','127.0.0.1::7777','sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1','python','-B','-c',program]).decode().strip()
try:
 v=json.loads(docker(['container','inspect',ident]))[0];port=int(v['NetworkSettings']['Ports']['7777/tcp'][0]['HostPort']);time.sleep(.5)
 token=uuid.uuid4().hex.encode()
 with socket.create_connection(('127.0.0.1',port),timeout=3) as c:c.sendall(token);assert c.recv(64)==token
 script='import socket,json\ntry:\n c=socket.create_connection(("127.0.0.1",'+str(port)+'),timeout=2);c.sendall('+repr(token)+');assert c.recv(64)=='+repr(token)+';c.close();print(json.dumps({"connected":True}))\nexcept OSError as e:print(json.dumps({"connected":False,"errorType":type(e).__name__}))\n'
 r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=15)
 assert r.returncode==0,r.stderr[-100:];result=json.loads(r.stdout);print(json.dumps(result))
 Path(__file__).with_name('loopback-probe.json').write_text(json.dumps(result)+'\n',encoding='utf8')
finally:
 v=json.loads(docker(['container','inspect',ident]))[0];assert v['Name']=='/'+name and v['Config']['Labels']['io.ido.loopback-probe']==name
 docker(['container','rm','-f',ident])
