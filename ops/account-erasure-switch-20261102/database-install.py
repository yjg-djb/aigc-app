"""One additive migration with a real restore rehearsal; public deletion stays closed.

Production credentials use the existing sealed runtime credential and pinned parser,
passed on stdin to a short-lived operator. They are never logged or persisted.
No live account worker, cloud call, login creation or user erasure is performed.
"""
import hashlib
import json
import re
import subprocess
from pathlib import Path

DB = D = RECEIPT = SCHEMA = CREDS = None
CONFIG_KEYS = ('Env','Entrypoint','Cmd','User','WorkingDir','Healthcheck','ExposedPorts','Volumes','Shell','OnBuild','StopSignal')
DB_IMAGE = 'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
DB_NAME = 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
MANIFEST = '1896fa9ed4a06c375ec8fe5e8dd99ba1f559dcd308b508557d28fe9e1ecca855'
TOOL = '07ff59bc4c77e5da55a6f7c959c185ef3fa6fab0'
IDENTITY = "select json_build_object('name',current_database(),'system',(select system_identifier::text from pg_control_system()),'oid',(select oid::text from pg_database where datname=current_database()),'schemaHead',(select max(id) from public.app_schema_migrations),'installed',to_regnamespace('account_erasure') is not null,'roles',exists(select 1 from pg_roles where rolname like 'ido_account_%erasure%' or rolname in('ido_account_proof_retention_worker','ido_account_case_retention_worker','ido_account_operational_retention_worker')));"
CLOSED = "select json_build_object('tables',(select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='account_erasure' and c.relkind='r'),'jobs',(select count(*) from account_erasure.jobs),'admission',(select count(*)=1 and bool_and(not enabled and test_owner is null and test_until is null and last_worker_ok_at is null) from account_erasure.admission),'available',public.account_erasure_available(null));"
# No passwords, row values or role names enter public receipts.
ROLES = "select json_build_object('roles',(select coalesce(json_agg(json_build_object('name',rolname,'super',rolsuper,'inherit',rolinherit,'createdb',rolcreatedb,'createrole',rolcreaterole,'replication',rolreplication,'bypassrls',rolbypassrls) order by rolname),'[]') from pg_roles where rolname<>'postgres' and left(rolname,3)<>'pg_'),'members',(select coalesce(json_agg(json_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),admin_option,inherit_option,set_option) order by roleid,member),'[]') from pg_auth_members where left(pg_get_userbyid(member),3)<>'pg_' or left(pg_get_userbyid(roleid),3)<>'pg_'));"


def need(ok, code):
    if not ok: raise ValueError('ERASURE_DEPLOY_' + code)


def query(C, container, sql):
    raw = C.docker(['exec','-i','--user','postgres',container,'psql','-X','--no-password',
        '-h','/var/run/postgresql','-U','postgres','-d',DB_NAME,'-qAt','-v','ON_ERROR_STOP=1'],
        ("begin read only;set local statement_timeout='10s';set local search_path=pg_catalog,public;\n"+sql+'\ncommit;').encode(), timeout=20, limit=65536)
    return json.loads(raw)


def container(C, role, image):
    name = 'ido-mobile-candidate-v1-'+D.ID+'-'+role
    v = C.inspect('container', name)
    need(v['Name'] == '/'+name and v['Image'] == image and v['State']['Running'] is True
        and v['State'].get('Restarting') is False
        and v['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == D.ID
        and v['Config']['Labels'].get('io.ido.mobile-candidate-role') == role, 'CONTAINER_BINDING')
    return v


def verify_image(C):
    old, new = [C.inspect('image', x) for x in (D.OLD_IMAGE,D.IMAGE)]
    need(old['Id'] == D.OLD_IMAGE and new['Id'] == D.IMAGE and new['Os'] == 'linux'
        and new['Architecture'] == 'amd64' and new['Config']['User'] == '1000:1000', 'IMAGE')
    layers=old['RootFS']['Layers']
    need(new['RootFS']['Layers'][:len(layers)] == layers and len(new['RootFS']['Layers'])>len(layers), 'IMAGE_LAYERS')
    need(all(new['Config'].get(k)==old['Config'].get(k) for k in CONFIG_KEYS), 'IMAGE_CONFIGURATION')
    need(new['Config'].get('Labels') == {**(old['Config'].get('Labels') or {}),
        'io.ido.account-erasure.source':D.IMAGE_SOURCE,'io.ido.account-erasure.manifest':MANIFEST,'io.ido.account-erasure.tools':TOOL}, 'IMAGE_LABELS')
    need(RECEIPT['proof']['sourceManifestSha256']==MANIFEST and RECEIPT['toolCommit']==TOOL
        and RECEIPT['proof']['admissionDefault']=='closed', 'RECEIPT')
    # The build already ran module inventory and HTTP startup on this immutable id.
    # Do not rerun all parent/agent verifiers during the outage.
    return True


def identity(C, identifier):
    v=query(C,identifier,IDENTITY)
    need(v['name']==DB_NAME and v['system']=='7683155203019587622' and v['oid']=='16384'
        and v['schemaHead']=='0138_designer_order_intents', 'DATABASE_IDENTITY')
    return v


def database_password(C):
    """Use the established host credential channel, not /proc or Docker Config.Env."""
    need(CREDS is not None,'CREDENTIAL_PARSER')
    raw=bytearray(C.systemd_secret('runtime','decrypt',
        C.read(Path('/etc/ido-mobile-candidate-v1/runtime.cred'),16384,mode=0o400)))
    parsed=None
    try:
        parsed=CREDS.parse_credentials(raw,D.ID)
        frame=parsed.frame('app-db')
        try:
            need(len(frame)==65 and frame[-1:]==b'\n' and re.fullmatch(b'[a-f0-9]{64}',frame[:-1]),'DATABASE_CREDENTIAL_UNAVAILABLE')
            return bytearray(frame[:-1])
        finally:frame[:]=b'\0'*len(frame)
    finally:
        raw[:]=b'\0'*len(raw)
        if parsed is not None:parsed.close()


def host_preflight(C):
    container(C,'api',D.OLD_IMAGE)
    db=container(C,'app-db',DB_IMAGE)
    v=identity(C,db['Id'])
    need(v['installed'] is False and v['roles'] is False,'FRESH_INSTALL_REQUIRED')
    roles=query(C,db['Id'],ROLES)
    role_sql(roles)  # Validate representability before closing the app.
    password=database_password(C)
    password[:]=b'\0'*len(password)
    return {'databaseInstallationPending':True,'publicErasureAdmissionEnabled':False}


def preflight(host):
    host.live_database()
    return host_preflight(host.C)


def verify_closed(host, required=True):
    bound=host.db.binding(host.reader.read())
    v=identity(host.C,bound[0])
    if not v['installed']:
        need(not required and not v['roles'],'SCHEMA_NOT_INSTALLED')
        return False
    need(query(host.C,bound[0],CLOSED)==dict(tables=46,jobs=0,admission=True,available=False),'ADMISSION_OR_JOB_CHANGED')
    return True


def role_sql(value):
    """Recreate ownership/grant identities in the isolated clone, without credentials.

    The restore runs as postgres; all copied roles are NOLOGIN. App schema and
    ownership/ACLs are restored by pg_restore without --no-owner/--no-acl bypass.
    """
    need(type(value) is dict and set(value)=={'roles','members'} and len(value['roles'])<=128 and len(value['members'])<=512,'ROLE_LIMIT')
    def name(x):
        need(type(x) is str and re.fullmatch('[A-Za-z_][A-Za-z0-9_]{0,62}',x),'ROLE_NAME')
        return '"'+x+'"'
    lines=[];seen=set()
    for r in value['roles']:
        need(type(r) is dict and set(r)=={'name','super','inherit','createdb','createrole','replication','bypassrls'},'ROLE_SHAPE')
        n=name(r['name']);need(n not in seen and r['name']!='postgres' and not r['name'].startswith('pg_'),'ROLE_DUPLICATE');seen.add(n)
        opts=[]
        for k,flag in [('super','SUPERUSER'),('inherit','INHERIT'),('createdb','CREATEDB'),('createrole','CREATEROLE'),('replication','REPLICATION'),('bypassrls','BYPASSRLS')]:
            need(type(r[k]) is bool,'ROLE_ATTRIBUTE');opts.append(('' if r[k] else 'NO')+flag)
        lines.append('create role '+n+' nologin '+' '.join(opts)+';')
    for m in value['members']:
        need(type(m) is list and len(m)==5 and all(type(x) is bool for x in m[2:]),'MEMBERSHIP')
        role,member=name(m[0]),name(m[1])
        need(role in seen or m[0].startswith('pg_'),'MEMBERSHIP_ROLE')
        need(member in seen or m[1]=='postgres' or m[1].startswith('pg_'),'MEMBERSHIP_MEMBER')
        lines.append('grant '+role+' to '+member+' with admin '+str(m[2]).lower()+', inherit '+str(m[3]).lower()+', set '+str(m[4]).lower()+';')
    return ('\n'.join(lines)+'\n').encode()


def operator_failure(raw):
    """Parse only the pinned installer's fixed diagnostic, never forward stderr."""
    need(len(raw)<=8192,'INSTALL_OUTPUT_LIMIT')
    try: value=json.loads(raw)
    except (ValueError,UnicodeError): raise ValueError('ERASURE_DEPLOY_INSTALL_TRANSPORT_FAILED') from None
    phases={'source','input','connect','identity','lock-set','schema-validation','baseline','install','verify','commit'}
    codes={'40P01','55P03','57014','25P03','28P01','28000','3D000','53300','57P03','08001','08006','42501','42P01','42710'}
    need(type(value) is dict and set(value)=={'status','phase','code','workerStarted','publicAdmissionEnabled'}
        and value['status']=='erasure-schema-install-refused' and value['phase'] in phases
        and type(value['code']) is str
        and (value['code'] in codes or re.fullmatch('ERASURE_INSTALL_[A-Z0-9_]{1,80}',value['code']))
        and value['workerStarted'] is False and value['publicAdmissionEnabled'] is False,'INSTALL_FAILURE_SHAPE')
    return value


def run_operator(C, args, frame):
    """Keep shared transient cleanup; capture stderr only for this exact operator."""
    original=C.command
    def capture(argv, raw=None, timeout=60, limit=65536):
        if argv[:1]!=['/usr/bin/docker'] or argv[5:7]!=['run','--rm']:
            return original(argv,raw,timeout,limit)
        need(argv[-3:]==['--input-type=module','-e',SCHEMA.decode()],'INSTALL_COMMAND')
        try:
            result=subprocess.run(argv,input=raw,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=C.ENV,timeout=timeout)
        except subprocess.TimeoutExpired: raise ValueError('ERASURE_DEPLOY_INSTALL_TRANSPORT_TIMEOUT') from None
        need(len(result.stdout)<=limit,'INSTALL_OUTPUT_LIMIT')
        if result.returncode:
            failure=operator_failure(result.stderr)
            code='ERASURE_DEPLOY_INSTALL_'+failure['phase'].upper().replace('-','_')+'_'+failure['code']
            raise ValueError(code) from None
        return result.stdout
    try:
        C.command=capture
        return C.transient(args,D.IMAGE,frame,timeout=180,limit=8192)
    finally: C.command=original


def run_install(C, identifier, scope, password='', expected=None):
    need(scope in ('production','rehearsal') and SCHEMA is not None,'INSTALL_SCOPE')
    need((scope=='production')==(type(expected) is str and re.fullmatch('[a-f0-9]{64}',expected) is not None) and (scope=='production' or expected is None),'INSTALL_EXPECTATION')
    frame=json.dumps(dict(database=DB_NAME,password=password,scope=scope,expectedBusinessFingerprint=expected,
        systemIdentifier='7683155203019587622' if scope=='production' else None)).encode()
    raw=run_operator(C,['run','--rm','-i','--pull=never','--network=container:'+identifier,
        '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000',
        '--memory=768m','--pids-limit=128','--log-driver=none','--workdir=/app',
        '--label','io.ido.ai-maintenance-execution='+D.ID,'--entrypoint=node',D.IMAGE,
        '--input-type=module','-e',SCHEMA.decode()],frame)
    value=json.loads(raw)
    need(type(value) is dict and value.get('status')=='account-erasure-schema-installed-closed'
        and value.get('scope')==scope and value.get('sourceCommit')==D.IMAGE_SOURCE
        and value.get('schemaTables')==46 and value.get('businessRowsUnchanged') is True
        and value.get('atomic') is True and value.get('loginCreated') is False
        and value.get('workerStarted') is False and value.get('publicAdmissionEnabled') is False and value.get('jobs')==0
        and re.fullmatch('[a-f0-9]{64}',value.get('businessFingerprint','')), 'INSTALL_RESULT')
    return value


def install(host):
    host.guard();preflight(host)
    bound=host.db.binding(host.reader.read())
    roles=query(host.C,bound[0],ROLES);role_source=role_sql(roles)
    def prepare_clone(name,user,database):
        need(re.fullmatch('ido-management-restore-[a-f0-9]{32}-app',name) and user=='postgres' and database==DB_NAME,'CLONE_SCOPE')
        DB.execute(host.C,name,role_source)
    rehearsal=[]
    def upgrade(name,user,database,restored):
        need(re.fullmatch('ido-management-restore-[a-f0-9]{32}-app',name) and user=='postgres' and database==DB_NAME,'CLONE_SCOPE')
        proof=run_install(host.C,name,'rehearsal');rehearsal.append(proof)
        host.record('erasure-schema-rehearsal',proof)
        return restored  # Baseline fingerprint was captured before additive DDL.
    original_prepare=DB.B.PREPARE_RESTORE;original_upgrade=DB.rehearse_upgrade
    DB.B.PREPARE_RESTORE=prepare_clone;DB.rehearse_upgrade=upgrade
    try:
        DB.backup(host,upgrade=True)
    finally:
        DB.B.PREPARE_RESTORE=original_prepare;DB.rehearse_upgrade=original_upgrade
    need(len(rehearsal)==1,'REHEARSAL_MISSING')
    host.guard();host.live_database()
    need(host.db.binding(host.reader.read())==bound and query(host.C,bound[0],ROLES)==roles,'DATABASE_CHANGED')
    db=container(host.C,'app-db',DB_IMAGE);need(db['Id']==bound[0],'DATABASE_BINDING_CHANGED')
    password=database_password(host.C)
    host.record('erasure-install-claim',dict(scriptSha256=hashlib.sha256(SCHEMA).hexdigest(),sourceCommit=D.IMAGE_SOURCE,
        restoreRehearsed=True,automaticRetry=False,atomic=True,publicErasureAdmissionEnabled=False))
    print(json.dumps(dict(status='account-erasure-install-progress',phase='install-schema-closed')),flush=True)
    # The installer compares this inside its locked transaction and refuses before any DDL on a difference.
    try: proof=run_install(host.C,bound[0],'production',password.decode('ascii'),rehearsal[0]['businessFingerprint'])
    finally: password[:]=b'\0'*len(password)
    need(host.db.binding(host.reader.read())==bound,'DATABASE_BINDING_CHANGED')
    verify_closed(host)
    # Restored and live data (including nonempty existing rows) must produce the same proof.
    need(proof['businessFingerprint']==rehearsal[0]['businessFingerprint'],'LIVE_REHEARSAL_DATA_MISMATCH')
    host.record('erasure-installed-closed',dict(**proof,keptOnRuntimeRollback=True,automaticDatabaseRestore=False))
    return dict(schemaInstalled=True,restoreRehearsed=True,businessRowsUnchanged=True,
        publicAdmissionEnabled=False,workerStarted=False,loginCreated=False,jobs=0)


def api_health(host):
    state=host.reader.read();identifier=state['resources']['container']['api']
    v=host.C.inspect('container',identifier)
    need(v['Image']==D.IMAGE and v['State']['Running'] is True,'NEW_API_BINDING')
    program="""import {readFile} from 'node:fs/promises';import {createHash} from 'node:crypto';
const b=await readFile('/app/account-erasure-release-source.json');
if(createHash('sha256').update(b).digest('hex')!==MANIFEST)throw Error('ERASURE_API_SOURCE');
const r=await fetch('http://127.0.0.1:8787/api/account',{signal:AbortSignal.timeout(10000)});
if(r.status!==401)throw Error('ERASURE_API_ACCOUNT_ROUTE');console.log('ERASURE_API_READY_CLOSED');
""".replace('MANIFEST',json.dumps(MANIFEST))
    result=host.C.docker(['exec',identifier,'node','--input-type=module','-e',program],timeout=15,limit=4096)
    need(result.strip()==b'ERASURE_API_READY_CLOSED' and host.reader.read()==state,'NEW_API_HEALTH')
    return True
