"""Local-only full startup rehearsal. Never uses the host Docker socket or real credentials."""
import hashlib, json, subprocess, sys, time, shutil
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
W=ROOT/'.tmp/crowdfunding-switch-20261110-v1'
R=W/'runtime-v8'; S=W/'sealed'; F=W/'startup-fixture'
ID='34bcd68236c945dcaa6c181b1d505867'
DB='ido_mobile_candidate_'+ID
PREFIX='ido-cover-fullstart-20261110'
NET=PREFIX+'-net'
API='sha256:9a0e5ed707ed57725f1fcf6a5859c67dabaf74c57db5f85cf350467f23fb2b8d'
PG='sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
T=json.loads((R/'runtime/linux-runtime-template.json').read_bytes())['compose']['services']
def call(args,data=None,timeout=180,check=True):
 p=subprocess.run(['docker',*args],input=data,capture_output=True,timeout=timeout)
 if check and p.returncode: raise RuntimeError(str(args[:6])+'\n'+p.stderr.decode(errors='replace')[-5000:]+'\n'+p.stdout.decode(errors='replace')[-2000:])
 return p
def run(args,data=None,**kw):return call(args,data,**kw).stdout
def bind(path,target):
 assert path.exists(),path
 return ['--mount',f'type=bind,source={path},target={target},readonly']
def create(role,image,args,env=None,extra=None):
 name=PREFIX+'-'+role
 assert not run(['ps','-aq','--filter','name=^/'+name+'$']).strip(),name
 command=['create','--pull=never','--name',name,'--label','io.ido.cover.local-rehearsal=20261110','--network',NET,'--network-alias',role,'--read-only','--security-opt=no-new-privileges','--cap-drop=ALL','--restart=no','-i']
 for k,v in (env or {}).items():command+=['-e',k+'='+v]
 command+=(extra or [])+['--entrypoint',args[0],image]+args[1:]
 run(command);return name
def start(name,data=b''):
 p=subprocess.Popen(['docker','start','-ai',name],stdin=subprocess.PIPE,stdout=(F/(name+'.stdout')).open('wb'),stderr=(F/(name+'.stderr')).open('wb'))
 p.stdin.write(data);p.stdin.close();return p
def frame(role):
 value=dict(format='ido-ai-designer-startup-v1' if role=='api' else 'ido-ai-startup-v1',executionId=ID,role=role,databasePassword='1'*64,serviceToken='2'*64,arkApiKey='synthetic_no_external_calls_12345')
 if role=='api':value.update(accessKeyId='LTAIsynthetic000000',secretAccessKey='syntheticNoExternalCalls000000')
 return (json.dumps(value,sort_keys=True,separators=(',',':'))+'\n').encode()
def cleanup():
 for role in ['api','agent','edge','external','app-db']:
  name=PREFIX+'-'+role
  found=run(['ps','-aq','--filter','name=^/'+name+'$']).strip()
  if found:
   item=json.loads(run(['inspect',name]))[0]
   assert item['Config']['Labels'].get('io.ido.cover.local-rehearsal')=='20261110'
   run(['rm','-f',name])
 if run(['network','ls','-q','--filter','name=^'+NET+'$']).strip():run(['network','rm',NET])
 for role in ['alipay-public','mobile-native-auth','ido-payment-socket','gate']:
  name=PREFIX+'-'+role
  if run(['volume','ls','-q','--filter','name=^'+name+'$']).strip():
   item=json.loads(run(['volume','inspect',name]))[0]
   assert item['Labels'].get('io.ido.cover.local-rehearsal')=='20261110'
   run(['volume','rm',name])
def prepare():
 F.mkdir(exist_ok=True)
 for name in ('database.mjs','external.mjs','seed-startup.mjs','seed-catalog.sql','check-web.mjs'):
  shutil.copyfile(ROOT/'ops/crowdfunding-cover-20261110/fixtures'/name,F/name)
 shutil.copyfile(ROOT/'ops/creation-review18-release-20261029/mobile-auth-install.sql',F/'mobile-auth-install.sql')
 assert not run(['network','ls','-q','--filter','name=^'+NET+'$']).strip()
 run(['network','create','--internal','--label','io.ido.cover.local-rehearsal=20261110',NET])
 # Build only a local reproduction of the already-live Agent source; this image is never shipped.
 source=ROOT/'.tmp/crowdfunding-release-20261110/baseline-rehearsal/engine'
 (source/'Dockerfile.fullstart').write_text('FROM ido-engine-test-tools:local\nUSER root\nCOPY --chown=1000:1000 app /app/app\nCOPY --chown=1000:1000 verify-unified-agent.py verify-creation-review12-agent.py /app/\nUSER 1000:1000\nRUN python -I -B /app/verify-unified-agent.py successor\n',encoding='ascii',newline='\n')
 run(['build','--network=none','--pull=false','-f',str(source/'Dockerfile.fullstart'),'-t',PREFIX+'-agent:local',str(source)],timeout=180)
 name=create('app-db',PG,['/usr/local/bin/docker-entrypoint.sh','postgres'],dict(POSTGRES_DB=DB,POSTGRES_PASSWORD='1'*64),['--user=postgres','--tmpfs','/var/lib/postgresql/data:rw,uid=999,gid=999,mode=700','--tmpfs','/var/run/postgresql:rw,uid=999,gid=999,mode=755','--tmpfs','/tmp:rw'])
 run(['start',name])
 for _ in range(60):
  if call(['exec',name,'psql','-U','postgres','-d',DB,'-Atc','select 1'],check=False).returncode==0:break
  time.sleep(.5)
 else:raise RuntimeError('fixture DB failed')
 run(['run','--rm','--pull=never','--network',NET,'--read-only','--user=1000:1000',*bind(F,'/fixture'),*bind(S,'/sealed'),*bind(ROOT/'ido-ai-engine/backend/migrations','/engine-migrations'),'--entrypoint=node',API,'/fixture/database.mjs'],timeout=180)
 run(['exec','-i',name,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'],(F/'seed-catalog.sql').read_bytes())
 release=R/'release'/ID
 name=create('agent',PREFIX+'-agent:local',['python','-I','-B','/candidate-start.py'],T['agent']['environment'],['--user=1000:1000',*bind(release/'agent-start.py','/candidate-start.py'),*bind(release/'linux-ai-credentials.py','/linux-ai-credentials.py')])
 start(name,frame('agent'))
 for _ in range(60):
  p=call(['exec',name,'python','-c',"import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/ready').read().decode())"],check=False)
  if p.returncode==0:print(p.stdout.decode().strip(),flush=True);break
  state=json.loads(run(['inspect',name]))[0]['State']
  if not state['Running']:raise RuntimeError(run(['logs',name]).decode())
  time.sleep(.5)
 else:raise RuntimeError('Agent ready timeout')
 print('REAL_AGENT_STARTED',flush=True)
def full():
 release=R/'release'/ID
 cert_program='''from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes,serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from datetime import datetime,timedelta,timezone
import json
k=rsa.generate_private_key(public_exponent=65537,key_size=2048)
name=x509.Name([x509.NameAttribute(NameOID.COMMON_NAME,'isolated local rehearsal')])
c=x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(k.public_key()).serial_number(x509.random_serial_number()).not_valid_before(datetime.now(timezone.utc)-timedelta(days=1)).not_valid_after(datetime.now(timezone.utc)+timedelta(days=3)).add_extension(x509.BasicConstraints(ca=True,path_length=None),critical=True).add_extension(x509.SubjectAlternativeName([x509.DNSName('staging.fcztcx.com'),x509.DNSName('ido-ai-private-staging-34bcd682.oss-cn-shenzhen-internal.aliyuncs.com')]),critical=False).sign(k,hashes.SHA256())
print(json.dumps(dict(key=k.private_bytes(serialization.Encoding.PEM,serialization.PrivateFormat.PKCS8,serialization.NoEncryption()).decode(),cert=c.public_bytes(serialization.Encoding.PEM).decode())))
'''
 tls=json.loads(subprocess.run([sys.executable,'-I','-B','-c',cert_program],capture_output=True,check=True).stdout)
 (F/'tls.json').write_text(json.dumps(tls),encoding='ascii');(F/'ca.pem').write_text(tls['cert'],encoding='ascii')
 mounts=[]
 for role in ['alipay-public','mobile-native-auth','ido-payment-socket','gate']:
  name=PREFIX+'-'+role
  assert not run(['volume','ls','-q','--filter','name=^'+name+'$']).strip()
  run(['volume','create','--label','io.ido.cover.local-rehearsal=20261110',name])
  target='/candidate-admission' if role=='gate' else '/run/'+role
  mounts+=['--mount',f'type=volume,source={name},target={target}']
 run(['run','--rm','--network=none','--user=0:0','--cap-drop=ALL','--cap-add=CHOWN',*mounts,'--entrypoint=node',T['edge']['image'],'-e',"const fs=require('node:fs'); for(const p of ['/run/alipay-public','/run/mobile-native-auth','/run/ido-payment-socket'])fs.chownSync(p,1000,1000);fs.chmodSync('/candidate-admission',0o755)"])
 name=create('external',API,['node','/fixture/external.mjs'],extra=['--user=1000:1000',*bind(F,'/fixture'),*mounts,'--cap-add=NET_BIND_SERVICE','--network-alias','identity','--network-alias','staging.fcztcx.com','--network-alias','ido-ai-private-staging-34bcd682.oss-cn-shenzhen-internal.aliyuncs.com'])
 start(name)
 for _ in range(30):
  p=call(['logs',name],check=False)
  if b'ISOLATED_EXTERNAL_READY' in p.stdout:break
  time.sleep(.3)
 else:raise RuntimeError('external failed '+p.stderr.decode())
 launch_bind=[*bind(release/'api-start.mjs','/candidate-start.mjs'),*bind(release/'designer-bind-resources.mjs','/designer-bind-resources.mjs')]
 run(['run','--rm','--pull=never','--network',NET,'--read-only','--user=1000:1000',*bind(F,'/fixture'),*launch_bind,'--entrypoint=node',API,'/fixture/seed-startup.mjs'])
 edge=create('edge',T['edge']['image'],['node','/candidate-edge.mjs'],extra=['--user=1000:1000',*bind(release/'remote-edge.mjs','/candidate-edge.mjs'),*bind(R/'management-web','/candidate-management-web'),'--mount',f'type=volume,source={PREFIX}-gate,target=/candidate-admission,readonly'])
 start(edge,(json.dumps(dict(id=ID,origin='https://staging.fcztcx.com',key=tls['key'],certificate=tls['cert']))+'\n').encode())
 for _ in range(30):
  p=call(['logs',edge],check=False)
  if b'CANDIDATE_EDGE_READY' in p.stdout:break
  time.sleep(.3)
 else:raise RuntimeError('edge failed '+p.stderr.decode())
 launch_api()
def launch_api():
 release=R/'release'/ID
 launch_bind=[*bind(release/'api-start.mjs','/candidate-start.mjs'),*bind(release/'designer-bind-resources.mjs','/designer-bind-resources.mjs')]
 mounts=[]
 for role in ['alipay-public','mobile-native-auth','ido-payment-socket']:
  mounts+=['--mount',f'type=volume,source={PREFIX}-{role},target=/run/{role},readonly']
 env={**T['api']['environment'],'NODE_EXTRA_CA_CERTS':'/fixture/ca.pem'}
 # Windows bind mounts do not preserve root-owned 0444. Materialize the exact
 # public contract in the local fixture layer, leaving /app byte-identical.
 contract=F/'contract-context';contract.mkdir(exist_ok=True)
 shutil.copyfile(release/'designer-deployment-contract.json',contract/'designer-deployment-contract.json')
 run(['tag',API,PREFIX+'-api-base:local'])
 (contract/'Dockerfile').write_text(f'FROM {PREFIX}-api-base:local\nUSER root\nCOPY --chown=0:0 --chmod=0444 designer-deployment-contract.json /designer-deployment-contract.json\nUSER 1000:1000\n',encoding='ascii',newline='\n')
 run(['build','--network=none','--pull=false','-t',PREFIX+'-api-launcher:local',str(contract)])
 api=create('api',PREFIX+'-api-launcher:local',['node','/candidate-start.mjs'],env,['--user=1000:1000',*bind(F,'/fixture'),*launch_bind,*mounts])
 start(api,frame('api'))
 for _ in range(100):
  p=call(['logs',api],check=False)
  if b'AGENT_EXPERIENCE_API_READY' in p.stdout:break
  state=json.loads(run(['inspect',api]))[0]['State']
  if not state['Running']:raise RuntimeError('api failed '+p.stderr.decode()+'\n'+p.stdout.decode())
  time.sleep(.5)
 else:raise RuntimeError('API ready timeout')
 print('REAL_API_AGENT_EDGE_STARTED_GATE_CLOSED',flush=True)
if __name__=='__main__':
 if sys.argv[1:]==['cleanup']:cleanup()
 elif sys.argv[1:]==['full']:full()
 elif sys.argv[1:]==['all']:prepare();full()
 elif sys.argv[1:]==['api']:launch_api()
 else:prepare()
