"""Disposable network=none PostgreSQL catalog/install/cascade test, never live DB."""
import json,socket,subprocess,time,uuid,sys
from pathlib import Path
HERE=Path(__file__).resolve().parent
DB='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'

def main(record=False):
 assert socket.gethostname().split('.')[0]!='ido-staging-app-01'
 name='ido-feed-schema-test-'+uuid.uuid4().hex[:12]
 def docker(*args,data=None):
  r=subprocess.run(['docker',*args],input=data,capture_output=True,timeout=75)
  if r.returncode:raise RuntimeError(r.stderr.decode()[:2000])
  return r.stdout
 def sql(text):return docker('exec','-i',name,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1',data=text.encode())
 docker('create','--name',name,'--label','io.ido.fixture=feed-schema','--network=none','--restart=no','--log-driver=none',
  '--memory=512m','--pids-limit=128','--security-opt=no-new-privileges','--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=256m',
  '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB='+DB,'f1c3376c26f2','postgres','-c','listen_addresses=')
 try:
  docker('start',name)
  for _ in range(40):
   probe=subprocess.run(['docker','exec',name,'pg_isready','-U','postgres','-d',DB],capture_output=True,timeout=5)
   settled=subprocess.run(['docker','exec',name,'sh','-c','test "$(cat /proc/1/comm)" = postgres'],capture_output=True,timeout=5)
   if probe.returncode==settled.returncode==0:break
   time.sleep(.25)
  else:raise RuntimeError('fixture startup timeout')
  sql('create table profiles(id uuid primary key); create table creation_projects(id uuid primary key);')
  install=(HERE/'install-schema.sql').read_text()
  assert sql(install).strip()==b'feed-recommendations-installed'
  catalog=json.loads(sql('SET search_path=pg_catalog,public;'+(HERE/'catalog.sql').read_text()))
  assert len(catalog['tables'])==3 and all(t['rls'] and t['owner']=='postgres' for t in catalog['tables'])
  assert all(not g[0] for t in catalog['tables'] for g in t['grants'])
  if record:(HERE/'schema-catalog.json').write_text(json.dumps(catalog,sort_keys=True,indent=2)+'\n',encoding='utf-8')
  else:assert catalog==json.loads((HERE/'schema-catalog.json').read_bytes())
  repeated=subprocess.run(['docker','exec','-i',name,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'],input=install.encode(),capture_output=True,timeout=10)
  assert repeated.returncode!=0 and b'FEED_SCHEMA_ALREADY_PRESENT' in repeated.stderr
  # One expired session and one retained session, child cascade, persistent dismissal preserved.
  sql("""insert into profiles values('10000000-0000-4000-8000-000000000001');
insert into creation_projects values('20000000-0000-4000-8000-000000000001');
insert into content_recommendation_sessions(id,personalized,analytics,preference_version,created_at) values
('30000000-0000-4000-8000-000000000001',false,false,1,now()-interval '31 days'),
('30000000-0000-4000-8000-000000000002',false,false,1,now()-interval '1 day');
insert into content_recommendation_items(session_id,creation_id,publication_version,position) values
('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001',1,1);
insert into content_recommendation_dismissals(user_id,creation_id) values
('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001');
""")
  import ast
  tree=ast.parse((HERE/'rollout-database.py').read_text())
  fn=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='prune')
  stmt=next(n for n in fn.body if isinstance(n,ast.Assign) and n.targets[0].id=='sql')
  prune=ast.literal_eval(stmt.value.func.value)
  refused=subprocess.run(['docker','exec','-i',name,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'],input=prune.encode(),capture_output=True,timeout=10)
  assert refused.returncode!=0 and b'FEED_RETENTION_DATABASE_MISMATCH' in refused.stderr
  identity=json.loads(sql("select json_build_object('system',(select system_identifier::text from pg_control_system()),'oid',(select oid::text from pg_database where datname=current_database()));"))
  fixture_prune=prune.replace('7683155203019587622',identity['system']).replace("<>'16384'","<>'"+identity['oid']+"'")
  assert json.loads(sql(fixture_prune))=={'pruned':1}
  assert sql('select (select count(*) from content_recommendation_sessions),(select count(*) from content_recommendation_items),(select count(*) from content_recommendation_dismissals);').strip()==b'1|0|1'
  assert json.loads(sql(fixture_prune))=={'pruned':0}
  print(json.dumps({'status':'schema-fixture-passed','schemaCatalogVerified':True,'repeatInstallRefused':True,'wrongDatabaseIdentityRefused':True,'retentionCascadeVerified':True,'persistentDismissalPreserved':True,'serverExecuted':False}))
 finally:
  info=json.loads(docker('inspect',name))[0]
  assert info['Name']=='/'+name and info['Config']['Labels']['io.ido.fixture']=='feed-schema' and info['HostConfig']['NetworkMode']=='none'
  docker('rm','-f',name)

if __name__=='__main__':main('--record' in sys.argv)
