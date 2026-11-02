"""Local rehearsal of recover-old-runtime.py on a real PostgreSQL 16 volume (no production access).

Builds the 215-table synthetic fixture on a Docker volume, takes the "pre-install backup" exactly like v3
(pg_dump custom, AES-GCM envelope), installs the erasure schema (16 NOLOGIN roles, trigger bridges), moves a
cleanup column, stops the database, then runs the recovery against that volume with host-only steps
(systemd-creds, systemctl, HTTPS probes) replaced. Case A: a business row changed after the backup -> refused,
nothing dropped. Case B: restore -> schema dump, roles and data equal the pre-install state, OID kept.
Run: python test-recover-postgres.py <Codex T directory>
"""
from pathlib import Path
import hashlib, importlib.util, json, os, subprocess, sys, tempfile, time, uuid
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

HERE = Path(__file__).resolve().parent
W = Path(sys.argv[1]); F = W/'fixture'
IMAGE = 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
DBIMAGE = 'sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
spec = importlib.util.spec_from_file_location('recover', HERE/'recover-old-runtime.py'); R = importlib.util.module_from_spec(spec); spec.loader.exec_module(R)
DB = R.DB; TAG = uuid.uuid4().hex[:10]; VOLUME = 'ido-recover-test-'+TAG; LIVE = 'ido-recover-live-'+TAG

def call(args, data=None, okay=True, timeout=300):
    r = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=timeout)
    if okay and r.returncode: raise RuntimeError(r.stderr.decode(errors='replace')[-2000:])
    return r
def q(sql, db=DB): return call(['exec','-i',LIVE,'psql','-X','-U','postgres','-d',db,'-qAt','-v','ON_ERROR_STOP=1'], sql.encode()).stdout.decode().strip()
def node(path, data=None):
    args = ['run','--rm','-i','--network=container:'+LIVE,'--read-only','--user=1000:1000','--workdir=/app']
    for s, t in [(F/'server','/app/server'),(F/'ido-ai-engine','/app/ido-ai-engine'),(F/'ops','/app/ops'),(F/'account-erasure-release-source.json','/app/account-erasure-release-source.json'),(W,'/app/test-install')]:
        args += ['--mount','type=bind,source='+str(s)+',target='+t+',readonly']
    return call([*args,'--entrypoint=node',IMAGE,path], data)
def live_up():
    call(['run','-d','--name',LIVE,'--network=none','-v',VOLUME+':/var/lib/postgresql/data','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB='+DB,DBIMAGE,'postgres','-c','listen_addresses=127.0.0.1'])
    for _ in range(80):
        if call(['exec',LIVE,'pg_isready','-U','postgres','-d',DB],okay=False).returncode==0 and call(['exec',LIVE,'sh','-c','test "$(cat /proc/1/comm)" = postgres'],okay=False).returncode==0: break
        time.sleep(.5)
    time.sleep(1)
def live_down(): call(['stop','--time=20',LIVE]); call(['rm',LIVE])
def schema():
    # pg_dump 16.10+ writes a random restrict/unrestrict key per dump; everything else must be identical.
    raw = call(['exec',LIVE,'pg_dump','-U','postgres','-d',DB,'--schema-only']).stdout
    return [l for l in raw.decode().splitlines() if not l.startswith(('\\restrict ', '\\unrestrict '))]
ROLES = "select coalesce(json_agg(rolname order by rolname),'[]') from pg_roles where left(rolname,3)<>'pg_';"

temp = Path(tempfile.mkdtemp()); results = {}
try:
    call(['volume','create',VOLUME]); live_up()
    assert node('/app/test-install/fixture/baseline.mjs').stdout.strip()==b'BASE_READY'
    legacy = json.loads(q("select json_agg(rolname) from pg_roles where rolname like 'legacy_audit_%'")) or []
    q("drop schema if exists material_storage cascade;" + ''.join(f'drop owned by "{r}";drop role "{r}";' for r in legacy) +
      "insert into profiles(id,display_name) values('00000000-0000-4000-8000-000000000001','synthetic');"
      "insert into ai_agent_company_assets(id,user_id,source_json,sha256,object_key,byte_length,content_type,storage_identity,rights_ref,expires_at,state) "
      "values('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000000001','{}','"+'a'*64+"','fixture/a1',100,'image/png','fixture','fixture-rights',now()+interval '1 day','prepared');")
    before_schema, before_roles = schema(), q(ROLES, 'postgres')
    system_id = q('select system_identifier::text from pg_control_system()'); oid = q(f"select oid::text from pg_database where datname='{DB}'")
    assert oid == '16384', oid
    dump = call(['exec',LIVE,'pg_dump','-U','postgres','-d',DB,'--format=custom']).stdout
    before_data = R.table_digests(type('X',(),{'query':staticmethod(lambda s: q(s))})())
    # v3 journal + encrypted pre-install backup in the same layout as the server.
    v3 = temp/'v3'; (v3/'backup').mkdir(parents=True); key = os.urandom(32); aad = b'{"format":"test-scope"}'; nonce = os.urandom(12)
    envelope = nonce + AESGCM(key).encrypt(nonce, dump, aad)
    (v3/'backup'/'app.dump.aesgcm').write_bytes(envelope); (v3/'backup'/'scope.json').write_bytes(aad); (v3/'backup'/'key.credential').write_bytes(key)
    (v3/'database-backup.json').write_text(json.dumps(dict(bytes=len(envelope), sha256=hashlib.sha256(envelope).hexdigest())))
    (v3/'failure.json').write_text(json.dumps(dict(automaticRetry=False, code='AI_DEPLOY_COMMAND_FAILED', phase='start-new')))
    for n in ('recovery-required', 'erasure-installed-closed'): (v3/(n+'.json')).write_text('{}')
    (v3/'old-selected.json').write_text(json.dumps(dict(state=dict(runtimeTemplateSha256=R.OLD_TEMPLATE))))
    state = temp/'state.json'; state.write_text(json.dumps(dict(runtimeTemplateSha256=R.OLD_TEMPLATE, status='stopped', resources=dict(container={}))))
    admission = temp/'admission'; admission.mkdir()
    # The erasure install on the "live" database, then the agent's cleanup write.
    data = json.dumps(dict(database=DB,password='',scope='rehearsal',systemIdentifier=None,expectedBusinessFingerprint=None)).encode()
    assert json.loads(node('/app/test-install/stage-v3/schema-install.mjs', data).stdout)['schemaTables'] == 46
    q("update ai_agent_company_assets set cleanup_after=clock_timestamp()+interval '5 minutes',last_absence_at=clock_timestamp();")
    installed_roles = json.loads(q(ROLES, 'postgres'))
    assert len(installed_roles) == 17, installed_roles

    started = {'main': False}
    original_run = R.run
    def fake_run(args, data=None, timeout=120, limit=R.LIMIT+65536):
        if args[0] == '/usr/bin/systemctl':
            if args[1] == 'start': started['main'] = True
            return b''
        return original_run(args, data, timeout, limit)
    R.DOCKER = ['docker']; R.ENV = dict(os.environ); R.DB_IMAGE = DBIMAGE; R.VOLUME = VOLUME; R.SYSTEM_ID = system_id
    R.V3, R.STATE, R.ADMISSION = v3, state, admission
    R.run = fake_run; R.creds = lambda action, name, value: value
    R.unit_state = lambda unit: {'ActiveState': 'active' if started['main'] else 'failed'}
    R.runtime_containers = lambda: b''
    R.https = lambda path, timeout=10: 200

    # Case A: a business write after the backup must stop before anything is dropped.
    q("insert into profiles(id,display_name) values('00000000-0000-4000-8000-000000000002','late');")
    live_down()
    R.OUT = temp/'out-a'
    try: R.main(); raise AssertionError('case A must refuse')
    except R.Refused as error: assert str(error) == 'BUSINESS_DATA_DIFFERS_FROM_BACKUP', error
    assert json.loads((R.OUT/'comparison.json').read_bytes())['businessChangedTables'] == ['public.profiles']
    assert not (R.OUT/'production-dropped.json').exists() and not started['main']
    live_up(); assert q("select to_regnamespace('account_erasure') is not null") == 't'
    q("delete from profiles where id='00000000-0000-4000-8000-000000000002';"); live_down()
    results['businessChangeRefusedWithoutChange'] = True

    # Case B: full recovery.
    R.OUT = temp/'out-b'; R.RUN = uuid.uuid4().hex
    result = R.main()
    assert result['status'] == 'erasure-recovery-complete' and started['main'] and (admission/'open.json').read_bytes() == R.RECORD
    live_up()
    after_schema = schema()
    # Dump/restore re-deparses some CHECK expressions (flattened AND chains, ARRAY casts written per element).
    # That is the only accepted difference: same line count, and each differing line is the same CHECK constraint.
    differing = [(a, b) for a, b in zip(before_schema, after_schema) if a != b]
    same_check = lambda a, b: a.strip().startswith('CONSTRAINT ') and ' CHECK ' in a and a.split()[:3] == b.split()[:3]
    assert len(after_schema) == len(before_schema) and all(same_check(a, b) for a, b in differing), differing[:3]
    results['checkConstraintsRedeparsed'] = sorted(a.split()[1] for a, _ in differing)
    assert q(ROLES, 'postgres') == before_roles
    assert q(f"select oid::text from pg_database where datname='{DB}'") == '16384'
    assert R.table_digests(type('X',(),{'query':staticmethod(lambda s: q(s))})()) == before_data
    assert (R.OUT/'failed-state.dump.aesgcm').stat().st_size > 1000
    comparison = json.loads((R.OUT/'comparison.json').read_bytes())
    assert comparison['toleratedVolatileTables'] == ['public.ai_agent_company_assets'] and comparison['erasureTables'] > 40
    results.update(restoredSchemaEqual=True, rolesEqual=True, oidKept=True, dataEqual=True, failedStateKept=True,
                   volatileTolerated=True, erasureRolesDropped=len(installed_roles)-1)
    live_down()
    leftovers = call(['ps','-aq','--filter','label='+R.LABEL]).stdout.strip()
    assert not leftovers, leftovers
    print(json.dumps(dict(status='erasure-recovery-rehearsal-ok', **results, productionExecuted=False)))
finally:
    call(['rm','-f',LIVE], okay=False); call(['volume','rm','-f',VOLUME], okay=False)
