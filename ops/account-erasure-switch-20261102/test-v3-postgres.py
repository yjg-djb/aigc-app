"""Local real-PostgreSQL check of the v3 fix (2026-11-02). No production data or remote access.

Uses Codex's synthetic fixture (T/fixture, full schema incl. ai_agent_company_assets) and the
same local test images as T/test-restore-v2.py. Run: python test-v3-postgres.py <T directory>.

1. database.table_digests/differing: a write to the VOLATILE asset-cleanup columns (exactly what the
   live agent did during v2) is tolerated; any other column change or row insert is reported.
2. schema-install.mjs: the production scope refuses before any DDL when business data differs from
   the rehearsal, and installs when only VOLATILE columns moved. Production identity constants are
   replaced by the fixture's own in a test copy; nothing else in the installer is changed.
"""
from pathlib import Path
import importlib.util, json, subprocess, sys, time, uuid

HERE = Path(__file__).resolve().parent
W = Path(sys.argv[1]); F = W/'fixture'
IMAGE = 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
DBIMAGE = 'sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
DB = 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
PREFIX = 'ido-erasure-v3-test-'+uuid.uuid4().hex[:12]
spec = importlib.util.spec_from_file_location('erasure_database', HERE/'database.py'); M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
spec = importlib.util.spec_from_file_location('erasure_install', HERE/'database-install.py'); E = importlib.util.module_from_spec(spec); spec.loader.exec_module(E)
created = []
STAGE = W/'stage-v3'; STAGE.mkdir(exist_ok=True)

def call(args, data=None, timeout=180, okay=True):
    r = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=timeout)
    if okay and r.returncode: raise RuntimeError('LOCAL_TEST_COMMAND_FAILED: '+r.stderr.decode(errors='replace')[-3000:])
    return r

def node(container, path, data=None, okay=True):
    args = ['run','--rm','-i','--network=container:'+container,'--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000','--memory=768m','--pids-limit=128','--workdir=/app']
    for source, target in [(F/'server','/app/server'),(F/'ido-ai-engine','/app/ido-ai-engine'),(F/'ops','/app/ops'),(F/'account-erasure-release-source.json','/app/account-erasure-release-source.json'),(W,'/app/test-install')]:
        args += ['--mount','type=bind,source='+str(source)+',target='+target+',readonly']
    return call([*args,'--entrypoint=node',IMAGE,path], data, okay=okay)

def query(container, sql):
    return call(['exec','-i',container,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'], sql.encode()).stdout.decode().strip()

class Reader:
    """Stands in for B.Snapshot (psql per query); table_digests only needs query()."""
    def __init__(self, container): self.container = container
    def query(self, sql): return query(self.container, sql)

def start(suffix):
    name = PREFIX+'-'+suffix
    call(['run','-d','--name',name,'--network=none','--log-driver=none','--memory=768m','--pids-limit=128','--tmpfs','/var/lib/postgresql/data:rw,size=512m',
          '-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB='+DB,DBIMAGE,'postgres','-c','listen_addresses=127.0.0.1']); created.append(name)
    for _ in range(80):
        if call(['exec',name,'pg_isready','-U','postgres','-d',DB],okay=False).returncode==0 and call(['exec',name,'sh','-c','test "$(cat /proc/1/comm)" = postgres'],okay=False).returncode==0: break
        time.sleep(.5)
    else: raise RuntimeError('LOCAL_DB_TIMEOUT')
    return name

def install(container, scope, expected, installer):
    data = json.dumps(dict(database=DB,password='',scope=scope,systemIdentifier=SYSTEM if scope=='production' else None,expectedBusinessFingerprint=expected)).encode()
    r = node(container, '/app/test-install/stage-v3/'+installer, data, okay=False)
    return r.returncode, (json.loads(r.stdout) if r.returncode == 0 else json.loads(r.stderr.decode().strip().splitlines()[-1]))

results = {}
try:
    source = start('source')
    assert node(source,'/app/test-install/fixture/baseline.mjs').stdout.strip()==b'BASE_READY'
    query(source, "drop schema if exists material_storage cascade;"
        "insert into profiles(id,display_name) values('00000000-0000-4000-8000-000000000001','synthetic v3 fixture');"
        "insert into ai_agent_company_assets(id,user_id,source_json,sha256,object_key,byte_length,content_type,storage_identity,rights_ref,expires_at,state) "
        "values('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000000001','{}','"+'a'*64+"','fixture/a1',100,'image/png','fixture','fixture-rights',now()+interval '1 day','prepared');")
    # 1. Digest semantics on a real catalog.
    first = M.table_digests(Reader(source))
    assert 'public.ai_agent_company_assets' in first and len(first) > 100, len(first)
    query(source, "update ai_agent_company_assets set cleanup_token=gen_random_uuid(),cleanup_after=clock_timestamp()+interval '5 minutes',last_absence_at=clock_timestamp();")
    second = M.table_digests(Reader(source))
    assert M.differing(first, second) == ['public.ai_agent_company_assets'] and M.differing(first, second, stable=True) == []
    query(source, "update ai_agent_company_assets set state='revoked';")
    third = M.table_digests(Reader(source))
    assert M.differing(second, third, stable=True) == ['public.ai_agent_company_assets']
    query(source, "insert into profiles(id,display_name) values('00000000-0000-4000-8000-000000000002','second');")
    fourth = M.table_digests(Reader(source))
    assert M.differing(third, fourth, stable=True) == ['public.profiles']
    query(source, "delete from profiles where id='00000000-0000-4000-8000-000000000002';")
    assert M.differing(third, M.table_digests(Reader(source)), stable=True) == []
    results['digests'] = dict(tables=len(first), volatileTolerated=True, otherColumnDetected=True, insertDetected=True)

    # 2. Installer: rehearsal on a restored clone, then production on the source.
    SYSTEM = query(source, 'select system_identifier::text from pg_control_system()')
    assert query(source, 'select oid::text from pg_database where datname=current_database()') == '16384'
    raw = (HERE/'schema-install.mjs').read_text(encoding='utf-8')
    assert raw.count("'7683155203019587622'") == 1
    (STAGE/'schema-install.mjs').write_text(raw.replace("'7683155203019587622'", "'"+SYSTEM+"'"), encoding='utf-8', newline='\n')
    clone = start('clone')
    query(clone, E.role_sql(json.loads(query(source, E.ROLES))).decode())  # the v2/v3 prepare hook, NOLOGIN only
    dump = call(['exec',source,'pg_dump','-U','postgres','-d',DB,'--format=custom']).stdout
    call(['exec','-i',clone,'pg_restore','--no-password','--exit-on-error','--single-transaction','-U','postgres','-d',DB], dump); del dump
    assert M.differing(M.table_digests(Reader(source)), M.table_digests(Reader(clone))) == []
    code, rehearsal = install(clone, 'rehearsal', None, 'schema-install.mjs')
    assert code == 0 and rehearsal['scope'] == 'rehearsal', rehearsal
    code, refused = install(source, 'rehearsal', 'f'*64, 'schema-install.mjs')
    assert code == 1 and refused['code'] == 'ERASURE_INSTALL_EXPECTED_FINGERPRINT', refused
    # Business change after the rehearsal: refused in the baseline phase, nothing installed.
    query(source, "insert into profiles(id,display_name) values('00000000-0000-4000-8000-000000000003','late write');")
    code, refused = install(source, 'production', rehearsal['businessFingerprint'], 'schema-install.mjs')
    assert code == 1 and refused['phase'] == 'baseline' and refused['code'] == 'ERASURE_INSTALL_LIVE_DATA_DIFFERS_FROM_REHEARSAL', refused
    assert query(source, "select to_regnamespace('account_erasure') is null and not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker')") == 't'
    query(source, "delete from profiles where id='00000000-0000-4000-8000-000000000003';")
    # Only the cleanup columns moved (the v2 situation): installs, same business fingerprint.
    query(source, "update ai_agent_company_assets set cleanup_after=clock_timestamp()+interval '5 minutes',last_absence_at=clock_timestamp(),cleanup_token=null;")
    code, installed = install(source, 'production', rehearsal['businessFingerprint'], 'schema-install.mjs')
    assert code == 0 and installed['scope'] == 'production' and installed['businessFingerprint'] == rehearsal['businessFingerprint'], installed
    assert installed['schemaTables'] == 46 and installed['publicAdmissionEnabled'] is False and installed['jobs'] == 0
    assert query(source, "select to_regnamespace('account_erasure') is not null") == 't'
    results['installer'] = dict(rehearsal=True, expectationShapeEnforced=True, businessChangeRefusedBeforeDdl=True,
                                volatileOnlyChangeInstalled=True, fingerprintsEqual=True)
    print(json.dumps(dict(status='erasure-v3-postgres-ok', **results, productionExecuted=False, externalNetwork=False)))
finally:
    for name in reversed(created): call(['rm','-f',name], timeout=30, okay=False)
