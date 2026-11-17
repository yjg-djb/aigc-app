"""Only local Docker fixtures; never imported by the production host constructor."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

IMAGE='sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
LABEL='io.ido.mobile-candidate-deployment'
TEST_LABEL='io.ido.launch0149-resource-test'
CLI='/mnt/c/Program Files/Docker/Docker/resources/bin/docker.exe'


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def sha(raw):return hashlib.sha256(raw).hexdigest()
def load(path,name):
 spec=importlib.util.spec_from_file_location(name,path)
 module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
 return module


_LOCAL_TRANSPORT=None


def select_local_transport(cli,socket_path):
 global _LOCAL_TRANSPORT
 import stat
 assert _LOCAL_TRANSPORT is None and os.geteuid()==0
 cli=Path(cli);socket_path=Path(socket_path)
 assert cli.is_file() and cli.name=='docker-cli' and cli.parent.parent==Path('/run') and cli.parent.name.startswith('ido-owner-start-')
 assert socket_path.parent.parent==Path('/run') and socket_path.parent.name.startswith('ido-maintenance-local-')
 assert stat.S_ISSOCK(socket_path.lstat().st_mode) and socket_path.lstat().st_uid==1000
 expected=docker(['info','--format','{{.ID}}'])
 _LOCAL_TRANSPORT=(str(cli),'--host','unix://'+str(socket_path))
 # A selected relay never silently falls back to a different transport.
 assert docker(['info','--format','{{.ID}}'])==expected


def docker(args,timeout=30):
 if _LOCAL_TRANSPORT is not None:
  result=subprocess.run([*_LOCAL_TRANSPORT,*args],stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,
   stderr=subprocess.PIPE,env={'PATH':'/usr/bin:/bin','LC_ALL':'C'},timeout=timeout)
  assert result.returncode==0,('LOCAL_DOCKER_RELAY',args[:2],result.stderr[:160])
  return result.stdout
 assert Path(CLI).is_file() and Path('/run/WSL/1_interop').exists()
 env={k:v for k,v in os.environ.items() if not k.upper().startswith('DOCKER_')}
 env['WSL_INTEROP']='/run/WSL/1_interop'
 result=subprocess.run([CLI,'--context','desktop-linux',*args],stdin=subprocess.DEVNULL,
  stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,timeout=timeout)
 assert result.returncode==0,('LOCAL_DOCKER',args[:2],result.stderr[:160])
 return result.stdout


def inspect(kind,name):return json.loads(docker([kind,'inspect',name]))[0]
def labels_args(labels):return [arg for key,value in sorted(labels.items()) for arg in ('--label',key+'='+value)]


def prepare(root,base,scenario,*,execution=None,authority=None):
 context=json.loads(docker(['context','inspect','desktop-linux']))[0]
 assert context['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine'
 assert inspect('image',IMAGE)['Id']==IMAGE
 original=root/'baseline'; old=json.loads((original/'ai-deployment-manifest.json').read_bytes())
 execution=execution or uuid.uuid4().hex; authority=authority or sha(b'isolated-resource-fixture')
 assert len(execution)==32 and uuid.UUID(execution).hex==execution
 assert len(authority)==64 and all(c in '0123456789abcdef' for c in authority)
 target=base/'runtime';state_root=base/'owner-state';target.mkdir();state_root.mkdir(mode=0o700)
 data={}
 for name,pin in old['files'].items():
  raw=(original/name).read_bytes();assert len(raw)==pin['bytes'] and sha(raw)==pin['sha256']
  raw=raw.replace(old['destination'].encode(),str(target).encode())
  raw=raw.replace(b'34bcd68236c945dcaa6c181b1d505867',execution.encode())
  if name.endswith('linux-state.py'):
   old_line=b'PARTS = ("var", "lib", "ido-mobile-candidate-v1")'
   assert raw.count(old_line)==1
   raw=raw.replace(old_line,('PARTS = '+repr(state_root.parts[1:])).encode())
  data[name.replace('34bcd68236c945dcaa6c181b1d505867',execution)]=raw
 template=json.loads(data['runtime/linux-runtime-template.json'])
 for service in template['compose']['services'].values():service['image']=IMAGE
 # Launcher references remain internally consistent after namespace mapping.
 for launcher in template['launchers']:
  matches=[name for name,pin in old['files'].items() if Path(name).name==launcher['name'] and pin['sha256']==launcher['sha256']]
  assert matches
  raw=data[matches[0].replace('34bcd68236c945dcaa6c181b1d505867',execution)]
  launcher.update(bytes=len(raw),sha256=sha(raw))
 data['runtime/linux-runtime-template.json']=canonical(template)
 template_sha=sha(data['runtime/linux-runtime-template.json'])
 for name in data:
  if name.endswith('.py'):data[name]=data[name].replace(old['newTemplateSha256'].encode(),template_sha.encode())
 manifest=dict(destination=str(target),newTemplateSha256=template_sha,
  files={name:dict(bytes=len(raw),sha256=sha(raw)) for name,raw in data.items()})
 data['ai-deployment-manifest.json']=canonical(manifest)
 for name,raw in data.items():
  path=target/name;path.parent.mkdir(parents=True,exist_ok=True)
  with path.open('xb') as out:out.write(raw)
  path.chmod(0o444)
 (target/'admission').mkdir()
 owner_module=load(root/'staged-owner.py','fixture_runtime_owner')
 inputs=owner_module.RuntimeInputs(target,sha(data['ai-deployment-manifest.json']),template_sha)
 plan=inputs.modules['linux-docker'].RUNTIME.render_template(execution,authority)
 fixture=dict(executionId=execution,authority=authority,root=target,inputs=inputs,
  statePath=state_root/'state.json',base=base,owned=dict(container=[],network=[],volume=[]),template=plan)
 try:
  resources={kind:{} for kind in fixture['owned']}
  for role,spec in plan['volumes'].items():
   name=docker(['volume','create','--driver=local',*labels_args(spec['labels']),spec['name']]).decode().strip()
   fixture['owned']['volume'].append(name);resources['volume'][role]=name
  for role,spec in plan['networks'].items():
   args=['network','create','--driver=bridge',*labels_args(spec['labels'])]
   if spec['internal']:args+=['--internal']
   ident=docker([*args,spec['name']]).decode().strip()
   fixture['owned']['network'].append(ident);resources['network'][role]=ident
  for role,spec in plan['compose']['services'].items():
   args=['container','create','--pull=never','--name',spec['container_name'],
    '--restart=no',*labels_args({**spec['labels'],TEST_LABEL:execution})]
   for network in spec['networks']:args+=['--network',resources['network'][network]]
   if role in resources['volume']:args+=['--mount','type=volume,source='+resources['volume'][role]+',target=/fixture-data']
   ident=docker([*args,'--entrypoint','/usr/local/bin/python',IMAGE,'-c',
    'import signal,sys,time; signal.signal(signal.SIGTERM,lambda *_:sys.exit(0)); time.sleep(600)']).decode().strip()
   fixture['owned']['container'].append(ident);resources['container'][role]=ident
   docker(['container','start',ident])
  initial=dict(format='ido-linux-supervisor-state-v1',executionId=execution,authoritySha256=authority,
   runtimeTemplateSha256=template_sha,revision=10,status='ready',pending=None,resources=resources)
  inputs.modules['linux-state'].validate(initial,execution,authority)
  fixture['statePath'].write_bytes(canonical(initial));fixture['statePath'].chmod(0o600)
  fixture['initial']=initial
  return fixture
 except BaseException:
  cleanup_resources(fixture)
  raise


def recovery_program(root,fixture,scenario):
 config=dict(root=str(root),runtime=str(fixture['root']),pins=fixture['inputs'].pins,
  executionId=fixture['executionId'],authority=fixture['authority'],scenario=scenario,
  result=str(fixture['base']/'recovery-result.json'),
  edgeName=fixture['template']['compose']['services']['edge']['container_name'],
  volume=fixture['initial']['resources']['volume']['app-db'])
 program="""import json,os,sys
from pathlib import Path
sys.path.insert(0,CONFIG['root'])
from resource_fixture import load,docker,IMAGE,LABEL,TEST_LABEL,inspect
O=load(Path(CONFIG['root'])/'staged-owner.py','recovery_original_owner')
inputs=O.RuntimeInputs(CONFIG['runtime'],CONFIG['pins']['manifest'],CONFIG['pins']['template'])
S=inputs.modules['linux-state'];R=inputs.modules['linux-recovery']
journal=S.Journal(CONFIG['executionId'],CONFIG['authority'])
try:
 result=R.Recovery(journal,command=docker).run()
finally:
 journal.close()
assert result['stopConfirmed']
if CONFIG['scenario']!='success':
 name=CONFIG['edgeName'] if CONFIG['scenario']=='replacement-container' else 'ido-resource-consumer-'+CONFIG['executionId']
 args=['container','create','--pull=never','--name',name,'--label',TEST_LABEL+'='+CONFIG['executionId']]
 if CONFIG['scenario']=='replacement-container':args+=['--label',LABEL+'='+CONFIG['executionId']]
 else:args+=['--mount','type=volume,source='+CONFIG['volume']+',target=/fixture-data']
 ident=docker([*args,'--entrypoint','/bin/true',IMAGE]).decode().strip()
 result['injectedContainerId']=ident
 # Deliberately leave this fresh container stopped; no auxiliary DB is started.
 result['injectedContainerRunning']=inspect('container',ident)['State']['Running']
path=Path(CONFIG['result'])
with path.open('xb') as f:
 f.write(json.dumps(result,sort_keys=True).encode());f.flush();os.fsync(f.fileno())
"""
 return ('CONFIG='+repr(config)+'\n'+program).encode()


def cleanup_resources(fixture):
 result=fixture['base']/'recovery-result.json'
 if result.exists():
  value=json.loads(result.read_bytes())
  if 'injectedContainerId' in value:
   ident=value['injectedContainerId']
   row=inspect('container',ident);assert row['Config']['Labels'].get(TEST_LABEL)==fixture['executionId']
   docker(['container','rm',ident])
 for kind in ('container','network','volume'):
  args=[kind,'ls']+(['--all','--no-trunc'] if kind=='container' else ['--no-trunc'] if kind=='network' else [])
  listed={row['Name'] if kind=='volume' else row['ID'] for row in
   [json.loads(line) for line in docker([*args,'--format','{{json .}}']).splitlines()]}
  for ident in reversed(fixture['owned'][kind]):
   if ident not in listed:continue
   row=inspect(kind,ident)
   labels=row['Config']['Labels'] if kind=='container' else row['Labels']
   assert labels.get(LABEL)==fixture['executionId']
   if kind=='container' and row['State']['Running']:docker(['container','stop','--time=2',ident])
   docker([kind,'rm',ident])
  remaining=docker([*args,'--filter','label='+LABEL+'='+fixture['executionId'],'--format','{{json .}}'])
  assert not remaining.strip()
