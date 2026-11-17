import base64,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
cli=list((P/'profile').glob('cross-os-*/owner-start-*/docker-cli'));assert len(cli)==1
files={n:base64.b64encode((O/n).read_bytes()).decode() for n in ('docker-stdio-bridge.py','control-source-inputs/maintenance-backup-engine.py')}
fixed='--fixed' in sys.argv
if fixed and (P/'snapshot-close-test.stdout').exists() and not (P/'health-original-probe.stdout').exists():(P/'health-original-probe.stdout').write_bytes((P/'snapshot-close-test.stdout').read_bytes())
script='FIXED='+repr(fixed)+'\nFILES='+repr(files)+'\nCLI='+repr('/mnt/c/'+cli[0].as_posix()[3:])+'\n'+r'''
import base64,importlib.util,json,pathlib,shutil,subprocess,time,uuid
p=pathlib.Path('/run')/('ido-maintenance-local-'+uuid.uuid4().hex);p.mkdir(mode=0o755)
def load(name,file):
 s=importlib.util.spec_from_file_location(name,p/file);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
bridge=None;ident=None;out={}
try:
 for n,v in FILES.items():q=p/n;q.parent.mkdir(exist_ok=True);q.write_bytes(base64.b64decode(v))
 shutil.copyfile(CLI,p/'docker-cli');(p/'docker-cli').chmod(0o555)
 bridge=load('bridge','docker-stdio-bridge.py').Bridge(p/'docker.sock');B=load('backup','control-source-inputs/maintenance-backup-engine.py')
 B.DOCKER=[str(p/'docker-cli'),'--host','unix://'+str(bridge.path)]
 token=uuid.uuid4().hex
 ident=B.command(B.DOCKER+['run','-d','--pull=never','--network','none','--name','ido-snapshot-check-'+token,'--label','io.ido.snapshot-test='+token,'--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=256m','--tmpfs','/var/run/postgresql:rw,nosuid,nodev,size=16m','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=fixture','--log-driver','none','--health-cmd','pg_isready -U postgres -d '+('postgres' if FIXED else 'fixture'),'--health-interval','100ms','sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f']).decode().strip()
 for _ in range(50):
  r=subprocess.run(B.DOCKER+['exec',ident,'pg_isready','-U','postgres','-d','fixture'],capture_output=True,timeout=5)
  settled=subprocess.run(B.DOCKER+['exec',ident,'cat','/proc/1/comm'],capture_output=True,timeout=5)
  if r.returncode==0 and settled.stdout.strip()==b'postgres':break
  time.sleep(.2)
 else:raise AssertionError('DATABASE_START')
 rows=[]
 for n in range(12):
  s=B.Snapshot(ident,'postgres','fixture');s.__enter__();pid=int(s.query('select pg_backend_pid();'));t=time.monotonic();s.__exit__()
  value=json.loads(B.command(B.DOCKER+['exec',ident,'psql','-X','-qAt','-U','postgres','-d','fixture','-c',"SELECT coalesce(json_agg(json_build_object('pid',pid,'application',application_name,'state',state)),'[]') FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid();"]))
  rows.append(dict(snapshot=n,closeSeconds=time.monotonic()-t,cliExit=s.process.returncode,sourcePid=pid,otherClients=value))
 out['rows']=rows
 hits=[]
 with B.Snapshot(ident,'postgres','fixture') as observe:
  for n in range(1500):
   value=json.loads(observe.query("SELECT coalesce(json_agg(json_build_object('application',application_name,'state',state,'backendType',backend_type)),'[]') FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid();"))
   if value:hits.append(dict(sample=n,clients=value))
   observe.query('SELECT pg_stat_clear_snapshot();')
 out['healthProbeSamples']=1500;out['healthProbeHits']=hits
 if FIXED:
  assert not hits,'HEALTH_PROBE_IN_APPLICATION_DB'
  with B.Snapshot(ident,'postgres','fixture') as held:
   held.query("SET application_name='pg_isready'; SELECT 1;")
   count=int(B.command(B.DOCKER+['exec',ident,'psql','-X','-qAt','-U','postgres','-d','fixture','-c',"SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend';"]))
   assert count==1,'REAL_OTHER_CLIENT_MUST_REMAIN_BLOCKING'
  state=json.loads(B.command(B.DOCKER+['inspect',ident]))[0]['State']['Health']['Status'];assert state=='healthy'
  out.update(status='passed',genuineOtherClientStillDetected=True,healthStatus=state,healthCadenceUnchangedInProduction=True)
finally:
 if ident:
  row=json.loads(B.command(B.DOCKER+['inspect',ident]))[0];assert row['Config']['Labels']['io.ido.snapshot-test']==token
  B.command(B.DOCKER+['rm','-f',ident]);out['testContainerRemoved']=True
 if bridge:out['bridge']=bridge.close()
 assert p.parent==pathlib.Path('/run') and p.name.startswith('ido-maintenance-local-');shutil.rmtree(p)
print(json.dumps(out))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=240)
(P/('health-fixed-probe.stdout' if fixed else 'snapshot-close-test.stdout')).write_bytes(r.stdout);(P/('health-fixed-probe.stderr' if fixed else 'snapshot-close-test.stderr')).write_bytes(r.stderr)
print(r.stdout.decode(errors='replace'));print(r.stderr.decode(errors='replace')[-1500:]);sys.exit(r.returncode)
