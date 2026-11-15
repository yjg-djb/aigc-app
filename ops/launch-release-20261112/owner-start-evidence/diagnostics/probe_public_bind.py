"""Create/inspect/remove one unstarted container, public file only."""
import json,subprocess,uuid
from pathlib import Path
script='import pathlib,json; ps=list(pathlib.Path("/var/lib/docker/volumes").glob("ido-owner-code-*/_data/runtime-tree/ai-deployment-manifest.json")); assert len(ps)==1; print(json.dumps(str(ps[0])))'
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-c',script],capture_output=True);assert r.returncode==0
source=json.loads(r.stdout);name='ido-public-bind-probe-'+uuid.uuid4().hex
def docker(args):
 r=subprocess.run(['docker','--context','desktop-linux',*args],capture_output=True,timeout=30);assert r.returncode==0,r.stderr[:200];return r.stdout
ident=docker(['container','create','--pull=never','--network=none','--name',name,'--mount','type=bind,source='+source+',target=/public.json,readonly',
 'sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1','python','-c','pass']).decode().strip()
try:
 value=json.loads(docker(['container','inspect',ident]))[0];assert value['Name']=='/'+name and not value['State']['Running']
 result=dict(containerNeverStarted=True,sourceFileIsPublic=True,mounts=value['Mounts']);print(json.dumps(result))
finally:docker(['container','rm',ident])
result['containerRemoved']=True;Path(__file__).with_name('public-bind-probe.json').write_text(json.dumps(result,indent=2)+'\n')
