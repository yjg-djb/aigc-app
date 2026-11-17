import base64,json,pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
sources={p.name:p.read_bytes() for p in (R/'ido-ai-engine/backend/migrations').glob('*.sql') if p.name[:4] in ('0001','0002','0003','0004','0005','0006')}
for n in ('viewing-history-install.sql','crowdfunding-install.sql','install.sql'):sources[n]=(R/'.tmp/creation-display-release-20261111-v1/sealed'/n).read_bytes()
sources['mobile-auth-install.sql']=(R/'ops/creation-review18-release-20261029/mobile-auth-install.sql').read_bytes()
for n in ('database.mjs','seed-startup.mjs','seed-catalog.sql'):sources[n]=(R/'ops/crowdfunding-cover-20261110/fixtures'/n).read_bytes()
code='sources='+repr({n:base64.b64encode(v).decode() for n,v in sources.items()})+'\n'+r'''
import base64,json,pathlib,subprocess,os,time,uuid,hashlib
root=pathlib.Path('/opt/full-entry-fixture');assert (root/'.owner').read_text()=='0149-full-entry-local-only'
assert not (root/'database-seed.json').exists()
runtime=pathlib.Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1')
template=json.loads((runtime/'runtime/linux-runtime-template.json').read_bytes())
materials=json.loads((root/'private/runtime.json').read_bytes())['secrets']
access=json.loads((root/'private/ai.json').read_bytes())['secrets']['ALIYUN_ACCESS_KEY_ID']
source_bytes={n:base64.b64decode(raw) for n,raw in sources.items()}
def docker(argv,**kwargs):
 r=subprocess.run(['docker',*argv],capture_output=True,timeout=kwargs.pop('timeout',120),**kwargs)
 if r.returncode:
  diagnostic=r.stderr.decode(errors='replace')
  for secret in [*materials.values(),access]:
   if isinstance(secret,str):diagnostic=diagnostic.replace(secret,'[test-value-redacted]')
  print(json.dumps(dict(status='fixture-seed-command-failed',command=argv[0],stderr=diagnostic[-2500:])),flush=True)
  raise ValueError('FIXTURE_DATABASE_DOCKER_FAILED')
 return r.stdout
created=[];volumes=[];seeded=False
try:
 for role,password in (('app-db',materials['CANDIDATE_APP_DB_PASSWORD']),('identity-db',materials['CANDIDATE_IDENTITY_DB_PASSWORD'])):
  spec=template['compose']['services'][role];vol=template['volumes'][role]
  assert not docker(['volume','ls','-q','--filter','name=^'+vol['name']+'$']).strip()
  args=['volume','create','--driver','local']
  for k,v in vol['labels'].items():args+=['--label',k+'='+v]
  assert docker([*args,vol['name']]).decode().strip()==vol['name'];volumes.append(vol['name'])
  env=root/'private'/('seed-'+role+'.env')
  env.write_text('\n'.join(k+'='+v for k,v in {**spec['environment'],'POSTGRES_PASSWORD':password}.items())+'\n');env.chmod(0o600)
  name='fixture-0149-seed-'+role
  cid=docker(['run','-d','--pull=never','--name',name,'--network','none','--env-file',str(env),'--mount','type=volume,source='+vol['name']+',target=/var/lib/postgresql/data','--label','io.ido.local-fixture=0149-seed','--entrypoint','/usr/local/bin/docker-entrypoint.sh',spec['image'],'postgres']).decode().strip()
  created.append((role,cid));env.unlink()
  for _ in range(90):
   r=subprocess.run(['docker','exec',cid,'pg_isready','-U',spec['environment']['POSTGRES_USER'],'-d',spec['environment']['POSTGRES_DB']],capture_output=True)
   if r.returncode==0:break
   time.sleep(.5)
  else:raise ValueError('FIXTURE_DATABASE_NOT_READY')
 app=dict(created)['app-db'];image=template['compose']['services']['api']['image'];identifier=materials and '34bcd68236c945dcaa6c181b1d505867'
 anchor="'postgresql://postgres:'+ '1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'"
 prelude="import {readFileSync} from 'node:fs';const entryFixture=JSON.parse(readFileSync(0,'utf8'));const fixtureRead=async path=>entryFixture.files[path.split('/').at(-1)];\n"
 programs=[]
 for n in ('database.mjs','seed-startup.mjs'):
  text=source_bytes[n].decode();assert text.count(anchor)==1
  text=prelude+text.replace(anchor,'entryFixture.connection').replace('await readFile(','await fixtureRead(')
  if n=='seed-startup.mjs':
   assert text.count("serverReviewBinding('LTAIsynthetic000000')")==1
   text=text.replace("serverReviewBinding('LTAIsynthetic000000')",'serverReviewBinding(entryFixture.accessKeyId)')
  programs.append(text)
 payload=json.dumps(dict(connection='postgresql://postgres:'+materials['CANDIDATE_APP_DB_PASSWORD']+'@127.0.0.1:5432/'+template['compose']['services']['app-db']['environment']['POSTGRES_DB'],accessKeyId=access,files={n:b.decode() for n,b in source_bytes.items() if n.endswith('.sql')})).encode()
 mounts=[]
 for source,target in (('api-start.mjs','/candidate-start.mjs'),('designer-bind-resources.mjs','/designer-bind-resources.mjs')):
  mounts+=['--mount','type=bind,src='+str(runtime/'release'/identifier/source)+',dst='+target+',readonly']
 for program in programs:
  docker(['run','--rm','--pull=never','-i','--name','fixture-0149-seed-api','--network','container:'+app,'--read-only','--user','1000:1000','--cap-drop','ALL','--security-opt','no-new-privileges','--log-driver','none',*mounts,'--entrypoint','node',image,'--input-type=module','-e',program],input=payload,timeout=240)
 database=template['compose']['services']['app-db']['environment']['POSTGRES_DB']
 docker(['exec','-i',app,'psql','-X','-U','postgres','-d',database,'-qAt','-v','ON_ERROR_STOP=1'],input=source_bytes['seed-catalog.sql'])
 actor=str(uuid.uuid4())
 sql=("INSERT INTO profiles(id,identity_issuer,identity_subject,display_name,account_domain) VALUES ('"+actor+"','https://synthetic.invalid','"+actor+"','Full entry fixture','platform');"
 "INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) VALUES ('"+actor+"','platform','https://synthetic.invalid','"+actor+"','Full entry fixture');"
 "INSERT INTO platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES ('"+actor+"','super_admin','active','"+actor+"','Isolated full entry fixture');")
 docker(['exec','-i',app,'psql','-X','-U','postgres','-d',database,'-qAt','-v','ON_ERROR_STOP=1'],input=sql.encode())
 ledger=docker(['exec',app,'psql','-X','-U','postgres','-d',database,'-qAt','-c','select count(*) from app_schema_migrations;']).decode().strip()
 result=dict(status='synthetic-old-databases-seeded',actor=actor,volumes=volumes,ledgerRows=int(ledger),sourcePins={n:hashlib.sha256(b).hexdigest() for n,b in source_bytes.items()},serverDatabaseWrites=0)
 seeded=True
finally:
 for role,cid in reversed(created):
  row=json.loads(docker(['inspect',cid]))[0];assert row['Config']['Labels']['io.ido.local-fixture']=='0149-seed'
  docker(['stop','--time','30',cid]);docker(['rm',cid])
 if not seeded:
  (root/'database-seed-failed.json').write_text(json.dumps(dict(volumes=volumes,automaticRetry=False,serverActions=0)))
result['bootstrapContainersRemoved']=True
(root/'database-seed.json').write_text(json.dumps(result));print(json.dumps(result))
'''
r=replica_exec.run(code,timeout=650)
(P/'entry-database-seed.stdout').write_bytes(r.stdout);(P/'entry-database-seed.stderr').write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'))
if r.returncode:print(r.stderr.decode(errors='replace')[-1000:])
raise SystemExit(r.returncode)
