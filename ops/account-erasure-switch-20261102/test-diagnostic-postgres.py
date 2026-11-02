"""Disposable local PostgreSQL check; no production resources or network."""
from pathlib import Path
import importlib.util
import json
import secrets
import subprocess
import time
import uuid

W=Path(__file__).parent
spec=importlib.util.spec_from_file_location('probe',W/'diagnose-failed-install.py')
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
DOCKER='C:/Program Files/Docker/Docker/resources/bin/docker.exe'
PG='sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
NODE='sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
NAME='ido-diagnostic-test-'+uuid.uuid4().hex[:12]
DB='ido_mobile_candidate_'+M.ID
secret=secrets.token_hex(32);created=False

def call(args,raw=None,timeout=30):
    return subprocess.run([DOCKER,*args],input=raw,capture_output=True,timeout=timeout)

def require(ok, code):
    if not ok:raise RuntimeError(code)

def query(sql):
    r=call(['exec','-i',NAME,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'],sql.encode())
    require(r.returncode==0,'LOCAL_QUERY_FAILED');return r.stdout.decode().strip()

def probe(code, password):
    r=call(['run','--rm','--pull=never','-i','--network=container:'+NAME,'--read-only','--cap-drop=ALL',
        '--security-opt=no-new-privileges','--user=1000:1000','--memory=256m','--pids-limit=64','--log-driver=none','--workdir=/app',
        '--mount','type=bind,source='+str(W/'fixture/account-erasure-release-source.json')+',target=/app/account-erasure-release-source.json,readonly',
        '--entrypoint=node',NODE,'--input-type=module','-e',code],json.dumps(dict(database=DB,password=password)).encode())
    require(secret.encode() not in r.stdout+r.stderr,'SECRET_LEAKED')
    return r.returncode, M.probe_result(r.stdout,r.returncode)

try:
    r=call(['run','-d','--name',NAME,'--network=none','--log-driver=none','--memory=512m','--pids-limit=128',
        '--tmpfs','/var/lib/postgresql/data:rw,size=256m','-e','POSTGRES_HOST_AUTH_METHOD=scram-sha-256',
        '-e','POSTGRES_DB='+DB,'-e','TEST_ONLY_PASSWORD='+secret,'--entrypoint=/bin/sh',PG,'-c',
        'POSTGRES_PASSWORD="$TEST_ONLY_PASSWORD"; export POSTGRES_PASSWORD; unset TEST_ONLY_PASSWORD; exec /usr/local/bin/docker-entrypoint.sh postgres -c listen_addresses=127.0.0.1'])
    require(r.returncode==0,'LOCAL_DATABASE_START_FAILED');created=True
    for _ in range(40):
        r=call(['exec',NAME,'sh','-c','test "$(cat /proc/1/comm)" = postgres && pg_isready -U postgres'],timeout=10)
        if r.returncode==0:break
        time.sleep(.25)
    else:raise RuntimeError('LOCAL_DATABASE_NOT_READY')
    # The image's initdb defaults include localhost trust before its host rule.
    # Require password authentication explicitly in this disposable fixture.
    r=call(['exec','-i','--user','postgres',NAME,'sh','-c','cat > "$PGDATA/pg_hba.conf"'],
        b'local all all trust\nhost all all 127.0.0.1/32 scram-sha-256\n')
    require(r.returncode==0 and query('select pg_reload_conf()')=='t','LOCAL_SCRAM_SETUP_FAILED')
    time.sleep(.2)
    sysid=query('select system_identifier::text from pg_control_system()')
    require(M.PROBE.count('7683155203019587622')==1,'LOCAL_FIXTURE_PIN')
    code=M.PROBE.replace('7683155203019587622',sysid)  # local disposable identity only
    before=query("select count(*) from pg_namespace where nspname not like 'pg_%' and nspname<>'information_schema'")
    rc,ok=probe(code,secret);require(rc==0 and ok['status']=='connection-probe-passed','GOOD_CONNECTION_FAILED')
    rc,bad=probe(code,'0'*64);require(rc==1 and bad==dict(status='connection-probe-refused',phase='connect',code='28P01'),'AUTH_FAILURE_NOT_IDENTIFIED')
    rc,wrong=probe(M.PROBE,secret);require(rc==1 and wrong['code']=='IDENTITY','WRONG_DATABASE_IDENTITY_NOT_REJECTED')
    after=query("select count(*) from pg_namespace where nspname not like 'pg_%' and nspname<>'information_schema'")
    require(before==after,'SCHEMA_CHANGED')
    result=dict(tests=3,passed=3,realPostgres=16,scramAuthentication=True,wrongPasswordCode='28P01',
        identityMismatchRejected=True,readOnlyTransactionVerified=True,schemaUnchanged=True,
        credentialsPrinted=False,productionExecuted=False,externalNetwork=False)
finally:
    if created:
        require(call(['rm','-f',NAME]).returncode==0,'LOCAL_TEST_CLEANUP_FAILED')
if result:
    (W/'diagnosis-validation.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result))
