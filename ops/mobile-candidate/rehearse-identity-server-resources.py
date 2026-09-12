"""Windows local Docker integration of the exact private-resource adapter.

Synthetic database only. Shared systemd lifecycle/lease and host credential sealing
are not simulated as acceptance evidence; this tests actual Docker specs, backup,
management, revocation, protected-row preservation and owned cleanup.
"""
import hashlib
import datetime
import importlib.util
import json
from pathlib import Path
import secrets
import subprocess
import sys
import time
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[2]


def module(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'ops/mobile-candidate' / (name + '.py'))
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value); return value


if __name__ != '__main__' or sys.platform != 'win32' or sys.argv[1:] != ['--local-synthetic']:
    raise SystemExit('LOCAL_SYNTHETIC_ONLY')

resources = module('identity-private-resources')
audit = module('identity-database-audit')
inspector = module('inspect-alipay-maintenance-runtime')
server = module('identity-server-maintenance')
run = secrets.token_hex(12)
base = ROOT / '.tmp' / ('identity-adapter-' + run)
base.mkdir(); delivery = base / 'public'; delivery.mkdir()
created_files = []; created_dirs = [base, delivery]
for relative in server.FILES:
    target = delivery / relative
    for parent in reversed(target.parents):
        if parent.is_relative_to(delivery) and not parent.exists(): parent.mkdir(); created_dirs.append(parent)
    target.write_bytes((ROOT / relative).read_bytes()); created_files.append(target)
source_hashes={name:hashlib.sha256((delivery/name).read_bytes()).hexdigest() for name in server.FILES}
DOCKER = ['docker', '--host', 'npipe:////./pipe/docker_engine']
owned = []; attaches = []; fixture_net = 'ido-identity-fixture-' + run
volume = fixture_net + '-data'
password = secrets.token_hex(32)
report = {'scope': 'local-synthetic-resource-adapter', 'serverModified': False, 'cloudBuilds': 0}


def require(value, code='LOCAL_CHECK_FAILED'):
    if not value: raise ValueError(code)


def docker(args, raw=None, timeout=60, limit=65536):
    result = subprocess.run([*DOCKER, *args], input=raw, capture_output=True, timeout=timeout)
    if result.returncode: report['failedDockerOperation']=args[:2]
    require(result.returncode == 0 and len(result.stdout) <= limit, 'LOCAL_DOCKER_FAILED')
    return result.stdout


def inspect(kind, name):
    value = json.loads(docker([kind, 'inspect', name], limit=2*1024*1024))[0]
    # Docker Desktop's mounted Linux paths correspond to these same local files.
    for item in value.get('Mounts', []):
        prefix = '/run/desktop/mnt/host/c/'
        if item.get('Type') == 'bind' and item['Source'].startswith(prefix):
            item['Source'] = str(Path('C:/' + item['Source'][len(prefix):]))
    return value


class Attachment:
    def __init__(self, cid):
        self.p = subprocess.Popen([*DOCKER, 'start', '-a', '-i', cid], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        attaches.append(self.p)
    def send(self, frame, *args):
        self.p.stdin.write(frame); self.p.stdin.close(); frame[:] = b'\0' * len(frame)
    def close(self):
        try: self.p.wait(timeout=5)
        except subprocess.TimeoutExpired: self.p.kill(); self.p.wait(timeout=5)


C = SimpleNamespace(PRIVATE=base, OLD=Path('synthetic'), ENV={}, DeployError=ValueError, require=require,
    docker=docker, inspect=inspect, read=lambda path, limit=4*1024*1024, **kw: path.read_bytes(),
    sha=lambda raw: hashlib.sha256(raw).hexdigest(), module=lambda path: SimpleNamespace(Attachment=Attachment),
    write_new=lambda path, raw, mode: path.write_bytes(raw))


class Host:
    def __init__(self):
        self.record = {'run': run, 'resources': {}, 'identityVolume': volume}
        self.C, self.inspector, self.delivery = C, inspector, delivery
    def assert_owned_lease(self): pass  # No shared server lease is claimed by this local test.
    def mutate(self, stage, **fields):
        self.record.update(fields); self.record['stage'] = stage
        print(json.dumps({'stage': stage}), flush=True)
    def verify_all_stopped(self):
        require(not docker(['container', 'ls', '-q', '--filter', 'label=io.ido.identity-fixture=' + run]).strip())
    def verify_identity_volume(self): require(inspect('volume', volume)['Labels'] == {'io.ido.identity-fixture': run})
    def db_frame(self): return bytearray((password+'\n').encode())
    def run_attached(self, cid, frame, timeout):
        return subprocess.run([*DOCKER, 'start', '-a', '-i', cid], input=frame, capture_output=True, timeout=timeout)


host = Host(); private = resources.PrivateResources(host, audit); private.private.mkdir(); created_dirs.append(private.private)
synthetic_seals = {name: secrets.token_hex(32).encode() for name in ('backup','administrator')}
private.sealed = lambda name: bytearray(synthetic_seals[name])  # Host systemd-creds deliberately not claimed tested.
stage = 'fixture'
started = time.monotonic()
try:
    docker(['network','create','--label','io.ido.identity-fixture='+run, fixture_net])
    docker(['volume','create','--label','io.ido.identity-fixture='+run, volume])
    pg = docker(['create','-i','--name',fixture_net+'-pg','--network',fixture_net,'--network-alias','postgres',
        '--label','io.ido.identity-fixture='+run,'--log-driver=none','--env','POSTGRES_USER=keycloak','--env','POSTGRES_DB=keycloak',
        '--mount','type=volume,source='+volume+',target=/var/lib/postgresql/data','--entrypoint','/bin/bash',inspector.POSTGRES,
        '-c',(ROOT/'ops/mobile-candidate/identity-postgres-start.sh').read_text()]).decode().strip(); owned.append(pg)
    Attachment(pg).send(host.db_frame())
    for _ in range(100):
        try:
            if b'accepting connections' in docker(['exec',pg,'pg_isready','-h','127.0.0.1','-U','keycloak','-d','keycloak']): break
        except ValueError: pass
        time.sleep(.2)
    import_dir=base/'import'; import_dir.mkdir(); created_dirs.append(import_dir)
    fixture = import_dir/'realm.json'; created_files.append(fixture)
    fixture.write_text(json.dumps({'realm':resources.REALM,'enabled':True,'sslRequired':'all',
        'users':[{'username':'original-user','enabled':True,'credentials':[{'type':'password','value':secrets.token_hex(32),'temporary':False}]}],
        'clients':[{'clientId':'ido-mobile','enabled':True,'publicClient':True,'standardFlowEnabled':True,'redirectUris':['synthetic://callback']}]}))
    kc = docker(['create','-i','--name',fixture_net+'-kc','--network',fixture_net,'--label','io.ido.identity-fixture='+run,
        '--log-driver=none','--env','KC_DB=postgres','--env','KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak','--env','KC_DB_USERNAME=keycloak',
        '--entrypoint','/bin/bash',inspector.KEYCLOAK,'-c',"IFS= read -r KC_DB_PASSWORD; export KC_DB_PASSWORD; exec /opt/keycloak/bin/kc.sh start-dev --import-realm"]).decode().strip(); owned.append(kc)
    docker(['cp',str(import_dir),kc+':/opt/keycloak/data/import'])
    Attachment(kc).send(host.db_frame())
    for _ in range(90):
        try:
            if docker(['exec',pg,'psql','-XAtq','-U','keycloak','-d','keycloak','-c',"select count(*) from realm where name='"+resources.REALM+"'"]).strip()==b'1': break
        except ValueError: pass
        time.sleep(1)
    docker(['stop','--time=30',kc],timeout=45)
    docker(['stop','--time=30',pg],timeout=45)
    for cid in reversed(owned): docker(['rm',cid])
    owned.clear()
    stage='private-resources'
    private.start_database()
    private.backup()
    original_run=host.run_attached
    def fail_after_ready(cid, frame, timeout):
        completed=original_run(cid,frame,timeout)
        if inspect('container',cid)['Config']['Labels'].get(resources.ROLE)=='probe':
            raise ValueError('SYNTHETIC_INTERRUPTION_BEFORE_REGISTRATION')
        return completed
    host.run_attached=fail_after_ready
    try:
        private.manage()
        raise AssertionError('interruption was not exercised')
    except ValueError as error:
        require(str(error)=='SYNTHETIC_INTERRUPTION_BEFORE_REGISTRATION')
    finally: host.run_attached=original_run
    require(host.record.get('adminAttempted') and not host.record.get('registrationAttempted',False))
    result=private.manage(resume_before_registration=True)
    require(result['clientRegistered'] and result['adminRevoked'])
    private.preserve()
    report['registeredAndRevoked']=True; report['originalDurableRowsPreserved']=True
    report['businessRealmRequiresHttps']=True
    report['resumedBeforeFirstRegistration']=True
    stage='interrupted-process-recovery'
    private.cleanup()
    private.start_database(); private.restore_fixture()
    recovered=private.manage(reconcile=True); private.preserve()
    require(recovered['clientRegistered'] and recovered['adminRevoked'] and not recovered['targetCreated'])
    report['recoveryWithoutDuplicateClient']=True
    report['status']='resource-adapter-rehearsal-passed'
    report.pop('failedDockerOperation',None)
except Exception as error:
    report.update(status='resource-adapter-rehearsal-failed',stage=stage, errorType=type(error).__name__, code=str(error) if str(error).isupper() else 'LOCAL_OPERATION_FAILED')
finally:
    cleanup=True
    try: private.cleanup()
    except Exception: cleanup=False
    for cid in reversed(owned):
        if inspect('container',cid)['Config']['Labels'].get('io.ido.identity-fixture')==run: docker(['rm','-f',cid])
    for kind,name in [('network',fixture_net),('volume',volume)]:
        try:
            require(inspect(kind,name)['Labels']=={'io.ido.identity-fixture':run}); docker([kind,'rm',name])
        except Exception: cleanup=False
    for p in attaches:
        try: p.wait(timeout=5)
        except subprocess.TimeoutExpired: p.kill(); p.wait(timeout=5)
    for path in private.private.iterdir():
        require(path.name=='identity.dump.aesgcm' and path.is_file() and not path.is_symlink()); path.unlink()
    for path in created_files: path.unlink(missing_ok=True)
    for path in reversed(created_dirs): path.rmdir()
    report.update(ownedResourcesRemoved=cleanup,hostCredentialStoreTested=False,sharedLifecycleTested=False)
    report['elapsedSeconds']=round(time.monotonic()-started,2)
    report['observedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat()
    report['sourceSha256']=source_hashes
    (ROOT/'.tmp/identity-resource-rehearsal.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2))
if report['status']!='resource-adapter-rehearsal-passed' or not report['ownedResourcesRemoved']: raise SystemExit(1)
