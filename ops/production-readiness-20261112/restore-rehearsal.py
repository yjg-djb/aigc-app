"""Local synthetic PostgreSQL 0149 + Keycloak 26.7 dual-database recovery rehearsal.
No remote endpoints, production dumps, source volumes, published ports or image builds.
Both logical databases share one disposable PostgreSQL fixture; this is NOT a host recovery acceptance.
"""
import datetime, hashlib, importlib.util, json, os, queue, re, subprocess, sys, threading, time, uuid
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
PG = 'sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
NODE = 'sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df'
API = 'sha256:81da1e016fa023680dc196d2244b721b4c73668e6d90ae5c90ac914498b9018b'
KC = 'sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a'
LABEL = 'io.ido.synthetic.restore-rehearsal'
PASSWORD = 'SyntheticPassword-1234'

def require(value, code):
    if not value: raise ValueError(code)

def command(args, data=None, timeout=90):
    result = subprocess.run(['docker', *args], input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout)
    if result.returncode:
        # Synthetic fixture only; do not accept any user-supplied source. Bound diagnostic text.
        raise ValueError('LOCAL_REHEARSAL_COMMAND_FAILED: '+result.stderr.decode(errors='replace')[-1800:]+result.stdout.decode(errors='replace')[-1800:])
    return result.stdout

def inspect(name): return json.loads(command(['inspect', name]))[0]

def load_backup():
    path = ROOT/'ops/management/backup-rehearsal.py'
    require(hashlib.sha256(path.read_bytes().replace(b'\r\n',b'\n')).hexdigest() == 'cac750b6dacd6afc3211a1ea693f87445a5713e4b1a5d8503eef643e61846107', 'BACKUP_SOURCE_CHANGED')
    spec = importlib.util.spec_from_file_location('reviewed_backup', path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module

class Snapshot:
    """Same exported READ ONLY MVCC snapshot on Windows; reader thread replaces POSIX select(pipe)."""
    def __init__(self, name, database): self.name, self.database = name, database
    def __enter__(self):
        self.process = subprocess.Popen(['docker','exec','-i',self.name,'psql','-X','-U','postgres','-d',self.database,'-qAt','-v','ON_ERROR_STOP=1'], stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,bufsize=0)
        self.lines=queue.Queue()
        threading.Thread(target=lambda:[self.lines.put(line) for line in iter(self.process.stdout.readline,b'')],daemon=True).start()
        self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='45s'; SET LOCAL idle_in_transaction_session_timeout='180s'; SELECT 1;")
        return self
    def query(self, sql):
        self.process.stdin.write((sql+'\n').encode()); return self.lines.get(timeout=60).decode().strip()
    def __exit__(self,*_):
        self.process.stdin.close()
        try:self.process.wait(timeout=8)
        except subprocess.TimeoutExpired:self.process.kill();self.process.wait(timeout=5)
        self.process.stdout.close()

def fingerprint(snapshot):
    tables = json.loads(snapshot.query("select coalesce(json_agg(json_build_array(schemaname,tablename) order by schemaname,tablename),'[]') from pg_tables where schemaname not in ('pg_catalog','information_schema') and schemaname not like 'pg_toast%';"))
    require(0<len(tables)<500 and all(re.fullmatch('[a-z_][a-z0-9_]*',v) for pair in tables for v in pair), 'FIXTURE_TABLE_SET_INVALID')
    rows=[]
    for schema,table in tables:
        value=json.loads(snapshot.query('select json_build_object(\'n\',count(*),\'h\',encode(sha256(convert_to(coalesce(string_agg(h,\'\' order by h),\'\'),\'UTF8\')),\'hex\')) from (select encode(sha256(convert_to(row_to_json(r)::text,\'UTF8\')),\'hex\') h from "'+schema+'"."'+table+'" r) hashes;'))
        rows.append([schema,table,value['n'],value['h']])
    return dict(tables=len(rows),rows=sum(r[2] for r in rows),sha256=hashlib.sha256(json.dumps(rows,separators=(',',':')).encode()).hexdigest())

def verify_db(name, run):
    item=inspect(name);host=item['HostConfig']
    require(item['Name']=='/'+name and item['Image']==PG and item['Config']['Labels'].get(LABEL)==run
      and host['NetworkMode']=='none' and not host['PortBindings'] and not host.get('Binds') and not host['Privileged']
      and host['RestartPolicy']['Name']=='no' and host['LogConfig']['Type']=='none' and host['Memory']==768*1024*1024
      and host['PidsLimit']==128 and host['SecurityOpt']==['no-new-privileges']
      and set(host['Tmpfs'])=={'/var/lib/postgresql/data','/var/run/postgresql','/tmp'}
      and all(m['Type']=='tmpfs' for m in item['Mounts']), 'FIXTURE_OWNERSHIP_CHANGED')

def main():
    require(sys.argv[1:]==['--local-synthetic'], 'ONLY_LOCAL_SYNTHETIC_REHEARSAL_SUPPORTED')
    context=json.loads(command(['context','inspect']))[0]
    endpoint=context['Endpoints']['docker']['Host']
    require(endpoint.startswith('npipe://') or endpoint=='unix:///var/run/docker.sock', 'REMOTE_DOCKER_FORBIDDEN')
    for image in (PG,NODE,KC,API):require(json.loads(command(['image','inspect',image]))[0]['Id']==image,'LOCAL_IMAGE_MISSING')
    B=load_backup();run=uuid.uuid4().hex;prefix='ido-restore-rehearsal-'+run
    source=prefix+'-source';restored=prefix+'-restored';volume=prefix+'-journal';containers=[];proof={}
    command(['volume','create','--label',LABEL+'='+run,volume])
    def create_db(name):
        command(['create','--pull=never','--name',name,'--label',LABEL+'='+run,'--network','none','--restart','no','--log-driver','none',
          '--memory','768m','--pids-limit','128','--security-opt','no-new-privileges',
          '--tmpfs','/var/lib/postgresql/data:rw,nosuid,nodev,size=512m','--tmpfs','/var/run/postgresql:rw,nosuid,nodev,size=16m','--tmpfs','/tmp:rw,nosuid,nodev,size=32m',
          '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB=app','-e','PGDATA=/var/lib/postgresql/data/pgdata',PG,'postgres','-c','listen_addresses=127.0.0.1'])
        containers.append((name,PG,'none'));verify_db(name,run);command(['start',name])
        for _ in range(80):
            probe=subprocess.run(['docker','exec',name,'pg_isready','-U','postgres','-d','app'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            if probe.returncode==0 and command(['exec',name,'cat','/proc/1/comm']).strip()==b'postgres':break
            time.sleep(.5)
        else:raise ValueError('SYNTHETIC_POSTGRES_NOT_READY')
        command(['exec',name,'createdb','-U','postgres','identity'])
    def start_identity(name, db):
        verify_db(db,run)
        network='container:'+db
        command(['create','--pull=never','--name',name,'--label',LABEL+'='+run,'--network',network,'--restart','no','--log-driver','none',
          '--memory','1g','--pids-limit','256','--cap-drop','ALL','--security-opt','no-new-privileges',
          '-e','KC_BOOTSTRAP_ADMIN_USERNAME=synthetic-admin','-e','KC_BOOTSTRAP_ADMIN_PASSWORD='+PASSWORD,
          KC,'start-dev','--db=postgres','--db-url=jdbc:postgresql://127.0.0.1:5432/identity','--db-username=postgres',
          '--http-host=127.0.0.1','--http-port=8080','--hostname-strict=false'])
        containers.append((name,KC,network));command(['start',name])
        for _ in range(90):
            probe=subprocess.run(['docker','run','--rm','--pull=never','--network',network,'--read-only','--cap-drop','ALL','--memory','64m',
              '--entrypoint=node',NODE,'-e',"fetch('http://localhost:8080/realms/master/.well-known/openid-configuration').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=15)
            if probe.returncode==0:return
            require(inspect(name)['State']['Running'],'SYNTHETIC_IDENTITY_STOPPED');time.sleep(1)
        raise ValueError('SYNTHETIC_IDENTITY_NOT_READY')
    def fixture(db,action,binding=None):
        verify_db(db,run)
        result=command(['run','--rm','--pull=never','--network','container:'+db,'--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
          '--memory','512m','--pids-limit','128','--mount','type=bind,source='+str(ROOT)+',target=/repo,readonly',
          '--mount','type=bind,source='+str(ROOT/'server')+',target=/app/server,readonly',
          '--mount','type=bind,source='+str(ROOT/'shared')+',target=/app/shared,readonly',
          '--mount','type=bind,source='+str(ROOT/'ops')+',target=/app/ops,readonly',
          '--mount','type=volume,source='+volume+',target=/state','-e','IDO_SYNTHETIC_RESTORE_REHEARSAL=networkless-local-only',
          *(['-e','IDO_AUTHENTICATED_BACKUP_BINDING='+json.dumps(binding,separators=(',',':'))] if binding else []),
          '--user=0:0','--entrypoint=node',API,'/app/ops/production-readiness-20261112/restore-rehearsal-fixture.mjs',action],timeout=240)
        print(result.decode().strip(),flush=True);return json.loads(result.decode().splitlines()[-1])
    try:
        create_db(source);start_identity(prefix+'-source-identity',source);proof['seed']=fixture(source,'seed')
        # Both writers stopped: no API/agent exists; identity process is stopped before either snapshot.
        command(['stop',prefix+'-source-identity']);require(not inspect(prefix+'-source-identity')['State']['Running'],'SOURCE_WRITER_NOT_STOPPED')
        encrypted={};key=os.urandom(32);original={};dump_hashes={}
        coverage=proof['seed']['coverage'];snapshot_started=datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00','Z')
        for database in ('app','identity'):
            verify_db(source,run)
            with Snapshot(source,database) as snap:
                original[database]=fingerprint(snap);exported=snap.query('select pg_export_snapshot();')
                require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+',exported),'SNAPSHOT_ID_INVALID')
                dump=command(['exec',source,'pg_dump','-U','postgres','-d',database,'--format=custom','--snapshot='+exported])
            dump_hashes[database]=hashlib.sha256(dump).hexdigest()
            aad=json.dumps({'coverageId':coverage['id'],'scope':coverage['scope'],'snapshotStartedAt':snapshot_started,'dumpSha256':dump_hashes[database],'format':'ido-synthetic-dual-restore-v1','run':run,'database':database,'schema':'0149_ai_experience_admission'},sort_keys=True).encode()
            encrypted[database]=(B.encrypt(dump,key,aad),aad);del dump
        command(['start',prefix+'-source-identity'])
        time.sleep(4)
        proof['delete']=fixture(source,'delete');command(['stop',prefix+'-source-identity'])
        # Authenticate the ENTIRE pair before creating any restore target.
        for database,(sealed,aad) in encrypted.items():
            decoded=B.decrypt(sealed,key,aad);metadata=json.loads(aad)
            require(metadata['dumpSha256']==hashlib.sha256(decoded).hexdigest() and metadata['database']==database and metadata['coverageId']==coverage['id'],'BACKUP_METADATA_BINDING_FAILED')
        binding=dict(coverageId=coverage['id'],scope=coverage['scope'],snapshotStartedAt=snapshot_started,appSha256=dump_hashes['app'],identitySha256=dump_hashes['identity'])
        bad,aad=encrypted['app']
        try:B.decrypt(bad[:-1]+bytes([bad[-1]^1]),key,aad)
        except Exception:pass
        else:raise ValueError('TAMPERED_BACKUP_ACCEPTED')
        create_db(restored)
        command(['exec',restored,'psql','-X','-U','postgres','-d','app','-v','ON_ERROR_STOP=1','-c','create role ido_display_source_eraser_v1 nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;'])
        recovered={}
        for database,(sealed,aad) in encrypted.items():
            verify_db(restored,run)
            command(['exec','-i',restored,'pg_restore','--no-password','--exit-on-error','--single-transaction','-U','postgres','-d',database],B.decrypt(sealed,key,aad))
            with Snapshot(restored,database) as snap:recovered[database]=fingerprint(snap)
            require(original[database]==recovered[database],'ALL_TABLE_FINGERPRINT_MISMATCH')
        proof.update(original=original,restored=recovered,allTableFingerprintsEqual=True,backupCoverageBound=True,tamperedBackupRejected=True,sourceWritersStoppedForPair=True)
        start_identity(prefix+'-restored-identity',restored);proof['replay']=fixture(restored,'replay',dict(backup=binding,checkpoint=proof['delete']['checkpoint']))
        proof.update(status='synthetic-dual-db-0149-real-keycloak-recovery-passed',schema='0149_ai_experience_admission',
          topology='two-logical-databases-in-isolated-synthetic-cluster',images={'postgres':PG,'node':NODE,'keycloak':KC,'fixtureRunner':API},
          productionAccepted=False,serverChanged=False,externalObjectsDeleted=False,offHostKeyRecoveryTested=False,admissionOpened=False)
    finally:
        for name,image,network in reversed(containers):
            item=inspect(name)
            require(item['Config']['Labels'].get(LABEL)==run and item['Name']=='/'+name and item['Image']==image
              and item['HostConfig']['NetworkMode']==('container:'+inspect(network[10:])['Id'] if network.startswith('container:') else network) and not item['HostConfig'].get('Binds')
              and not item['HostConfig']['PortBindings'] and not item['HostConfig']['Privileged'], 'CLEANUP_OWNERSHIP_CHANGED')
            command(['rm','-f',name])
        item=json.loads(command(['volume','inspect',volume]))[0]
        require(item['Name']==volume and item['Labels'].get(LABEL)==run,'JOURNAL_FIXTURE_OWNERSHIP_CHANGED');command(['volume','rm',volume])
    proof['fixturesRemoved']=True
    proof['sourceSha256']={str(p.relative_to(ROOT)).replace('\\','/'):hashlib.sha256(p.read_bytes().replace(b'\r\n',b'\n')).hexdigest()
      for p in [Path(__file__),Path(__file__).with_name('restore-rehearsal-fixture.mjs'),*[ROOT/file for file in ('server/context/account-deletion-recovery.ts','server/storage/account-deletion-journal.ts','server/storage/postgres/account-deletion-recovery.ts','server/orchestration/account-deletion-recovery.ts','server/orchestration/account-deletion-worker.ts','server/candidates/account-deletion-recovery-runtime.ts','server/candidates/mobile-native-auth-runtime.ts')]]}
    output=ROOT/'.tmp/production-readiness-20261112';output.mkdir(parents=True,exist_ok=True)
    (output/'restore-rehearsal-result.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8')
    print(json.dumps(proof,sort_keys=True))

if __name__=='__main__':main()
