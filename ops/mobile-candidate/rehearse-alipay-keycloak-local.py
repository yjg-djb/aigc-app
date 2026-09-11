"""Local Docker only; synthetic identity data, no SSH, cloud credentials or builds."""
import datetime, hashlib, json, re, secrets, subprocess, sys, time, urllib.request, urllib.error, urllib.parse
from pathlib import Path

if __name__ != '__main__' or sys.argv[1:] != ['--run-local-synthetic']:
    print('{"status":"preview","localDockerResourcesCreated":false,"serverModified":false}')
    raise SystemExit(0 if not sys.argv[1:] else 2)
if sys.platform != 'win32':
    raise SystemExit('LOCAL_WINDOWS_DOCKER_REQUIRED')
REPO=Path(__file__).resolve().parents[2]
BASE=REPO/'.tmp'
BASE.mkdir(exist_ok=True)
KC='sha256:26939e1318d6f008fc2ee6e10cec1cf8f1ba8a21846c1bc81b91ed0506bc2a7a'
PG='sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
NODE='sha256:ff75f81e9eef0002bbe3f50580e47e1d37a2d11f7ef044f0909afeef23bfdc97'
RUN='ido-alipay-rehearsal-'+secrets.token_hex(6)
LABEL='io.ido.alipay-local-rehearsal='+RUN
REALM='alipay-local-rehearsal'
REPORT={'scope':'local-synthetic-keycloak-only','serverModified':False,'cloudBuilds':0,'checks':{}}
owned=[]; attachments=[]; net=None; stage='start'; public_files=[]; public_dirs=[]
admin_name='alipay-recovery-'+secrets.token_hex(12)
database_password=secrets.token_hex(32)
synthetic_password=secrets.token_hex(32)

def docker(*args,data=None,timeout=60,binary=False):
    r=subprocess.run(['docker','--host','npipe:////./pipe/docker_engine',*args],input=data.encode('utf8') if isinstance(data,str) else data,capture_output=True,timeout=timeout)
    if r.returncode!=0:
        REPORT['failedDockerOperation']=list(args[:2])
        if stage=='fixtures': REPORT['fixtureError']=r.stderr.decode('utf8',errors='replace')[-1200:]
        raise RuntimeError('DOCKER_COMMAND_FAILED')
    return r.stdout if binary else r.stdout.decode('utf8').strip()

def start_private(cid,frame):
    process=subprocess.Popen(['docker','--host','npipe:////./pipe/docker_engine','start','-a','-i',cid],
        stdin=subprocess.PIPE,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    attachments.append(process)
    process.stdin.write(frame.encode('utf8')); process.stdin.close()
    deadline=time.monotonic()+15
    while time.monotonic()<deadline:
        if docker('inspect','--format','{{.State.Running}}',cid)=='true': return
        if process.poll() is not None: raise RuntimeError('PRIVATE_START_EXITED')
        time.sleep(.1)
    raise RuntimeError('PRIVATE_START_TIMEOUT')

def wait_database(cid):
    for _ in range(60):
        try:
            docker('exec',cid,'pg_isready','-h','127.0.0.1','-U','keycloak','-d','keycloak')
            return
        except RuntimeError: time.sleep(.5)
    raise RuntimeError('DATABASE_TIMEOUT')

def database_snapshot(cid):
    def query(text):
        return docker('exec','-i',cid,'psql','-U','keycloak','-d','keycloak','-XAtq','-v','ON_ERROR_STOP=1',data=text)
    tables=query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename;").splitlines()
    check('snapshotTableNamesBounded',0<len(tables)<250 and all(re.fullmatch('[a-z_][a-z0-9_]*',x) for x in tables))
    selects=["SELECT '"+name+"' AS name,count(*) AS rows,md5(COALESCE(string_agg(row_to_json(t)::text,E'\\n' ORDER BY row_to_json(t)::text),'')) AS digest FROM public.\""+name+'\" t' for name in tables]
    rows=query('BEGIN READ ONLY; SELECT json_agg(x ORDER BY name) FROM ('+' UNION ALL '.join(selects)+') x; ROLLBACK;')
    # Logical pg_dump removes dropped-column slot holes; retain live column order and full type constraints.
    metadata=query("BEGIN READ ONLY; SELECT json_build_object('columns',(SELECT json_agg(c ORDER BY table_name,ordinal_position) FROM (SELECT table_name,column_name,row_number() OVER (PARTITION BY table_name ORDER BY ordinal_position) AS ordinal_position,data_type,udt_name,character_maximum_length,numeric_precision,numeric_scale,datetime_precision,column_default,is_nullable,collation_name FROM information_schema.columns WHERE table_schema='public') c),'constraints',(SELECT json_agg(c ORDER BY conname,definition) FROM (SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='public'::regnamespace) c),'ownersAcl',(SELECT json_agg(c ORDER BY relname) FROM (SELECT relname,pg_get_userbyid(relowner) AS owner,relacl FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','S','v')) c),'sequences',(SELECT json_agg(s ORDER BY sequencename) FROM pg_sequences s WHERE schemaname='public')); ROLLBACK;")
    return {'tableCount':len(tables),'tables':json.loads(rows),'metadata':json.loads(metadata)}

def cipher(mode,raw,key):
    result=subprocess.run(['node',str(REPO/'ops/mobile-candidate/identity-backup-cipher.mjs'),'--'+mode],
        input=key.encode()+b'\n'+raw,capture_output=True,timeout=30)
    if result.returncode: raise RuntimeError('IDENTITY_BACKUP_CIPHER_FAILED')
    return result.stdout
def check(name, value):
    REPORT['checks'][name]=bool(value)
    if not value: raise RuntimeError('CHECK_FAILED_'+name)
def log(value):
    print(json.dumps({'phase':value}),flush=True)
def api(path,method='GET',data=None,token=None,form=False):
    headers={}
    if token: headers['Authorization']='Bearer '+token
    if data is not None:
        data=(urllib.parse.urlencode(data) if form else json.dumps(data)).encode()
        headers['Content-Type']='application/x-www-form-urlencoded' if form else 'application/json'
    req=urllib.request.Request(origin+path,data=data,headers=headers,method=method)
    try:
        with urllib.request.urlopen(req,timeout=8) as response:
            raw=response.read(1048576)
            return response.status,json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        return error.code,None
def ready():
    global origin
    ports=json.loads(docker('inspect','--format','{{json .NetworkSettings.Ports}}',kc))['8080/tcp']
    if len(ports)!=1 or ports[0]['HostIp']!='127.0.0.1': raise RuntimeError('LOOPBACK_PORT_REQUIRED')
    origin='http://127.0.0.1:'+ports[0]['HostPort']
    end=time.monotonic()+180
    while time.monotonic()<end:
        if docker('inspect','--format','{{.State.Running}}',kc)!='true':
            raise RuntimeError('KEYCLOAK_STOPPED_DURING_START')
        try:
            if api('/realms/'+REALM+'/.well-known/openid-configuration')[0]==200: return
        except (OSError,ValueError): pass
        time.sleep(2)
    raise RuntimeError('READY_TIMEOUT')
def create(name,args):
    cid=docker('create','--name',RUN+'-'+name,'--label',LABEL,'--log-driver','none',*args)
    owned.append(cid)
    return cid
def sql(query):
    return docker('exec','-i',pg,'psql','-U','keycloak','-d','keycloak','-XAtq','-v','ON_ERROR_STOP=1',data=query)
def target_snapshot():
    raw=sql("BEGIN READ ONLY; SELECT json_build_object('users',(SELECT json_agg(json_build_array(id,username,enabled) ORDER BY id) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='alipay-local-rehearsal')),'mainClient',(SELECT json_agg(json_build_array(id,client_id,enabled,public_client) ORDER BY id) FROM client WHERE client_id='ido-mobile' AND realm_id=(SELECT id FROM realm WHERE name='alipay-local-rehearsal'))); ROLLBACK;")
    return hashlib.sha256(raw.encode()).hexdigest()

started=time.monotonic()
try:
    stage='fixtures'
    fixture_dir=BASE/(RUN+'-import'); fixture_dir.mkdir()
    fixture=fixture_dir/(REALM+'-realm.json')
    fixture.write_text(json.dumps({'realm':REALM,'enabled':True,'roles':{'realm':[{'name':'consumer'}]},
      'users':[{'username':'synthetic-user','enabled':True,'email':'synthetic@example.invalid','emailVerified':True,
                'firstName':'Synthetic','lastName':'Fixture','realmRoles':['consumer'],
                'credentials':[{'type':'password','value':synthetic_password,'temporary':False}]}],
      'clients':[{'clientId':'ido-mobile','enabled':True,'publicClient':True,'standardFlowEnabled':True,'redirectUris':['synthetic://callback']}]}),encoding='utf8')
    net=docker('network','create','--label',LABEL,RUN)
    pgargs=['-i','--tmpfs','/var/lib/postgresql/data:rw','-e','POSTGRES_USER=keycloak','-e','POSTGRES_DB=keycloak',
        '-e','POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --auth-local=trust',
        '--entrypoint','/bin/bash',PG,'-c',"IFS= read -r POSTGRES_PASSWORD; [[ $POSTGRES_PASSWORD =~ ^[a-f0-9]{64}$ ]] || exit 64; export POSTGRES_PASSWORD; exec /usr/local/bin/docker-entrypoint.sh postgres"]
    pg=create('pg',['--network',RUN,'--network-alias','postgres',*pgargs])
    start_private(pg,database_password+'\n'); wait_database(pg)
    check('databaseNoPublishedPorts',not json.loads(docker('inspect','--format','{{json .HostConfig.PortBindings}}',pg)))
    check('databasePasswordNotInDockerConfig',database_password not in docker('inspect','--format','{{json .Config}}',pg))
    # A wrong TCP password must fail; local socket access alone cannot establish this.
    wrong=subprocess.run(['docker','--host','npipe:////./pipe/docker_engine','exec',pg,'psql','-h','127.0.0.1','--no-password','-U','keycloak','-d','keycloak','-c','SELECT 1'],capture_output=True,timeout=10)
    check('tcpConnectionWithoutPasswordRejected',wrong.returncode!=0)
    dbargs=['-e','KC_DB=postgres','-e','KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak','-e','KC_DB_USERNAME=keycloak']
    local_wrapper='IFS= read -r KC_DB_PASSWORD; [[ $KC_DB_PASSWORD =~ ^[a-f0-9]{64}$ ]] || exit 64; export KC_DB_PASSWORD; exec /opt/keycloak/bin/kc.sh start-dev --import-realm'
    kc=create('kc',['-i','--network',RUN,'--publish','127.0.0.1::8080',*dbargs,'--entrypoint','/bin/bash',KC,'-c',local_wrapper])
    docker('cp',str(fixture_dir),kc+':/opt/keycloak/data/import')
    fixture.unlink()
    fixture_dir.rmdir()
    start_private(kc,database_password+'\n')
    stage='local-http-binding'
    bindings=json.loads(docker('inspect','--format','{{json .NetworkSettings.Ports}}',kc))
    port=bindings['8080/tcp'][0]
    check('loopbackOnly',port['HostIp']=='127.0.0.1')
    origin='http://127.0.0.1:'+port['HostPort']
    ready(); before=target_snapshot()
    REPORT.pop('failedDockerOperation',None); REPORT.pop('fixtureError',None)
    check('masterInitiallyHasNoAccounts',sql("SELECT count(*) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='master');")=='0')
    log('synthetic-realm-ready-no-admin')
    stage='offline-bootstrap'
    docker('stop','--time','20',kc)
    check('keycloakStoppedBeforeBootstrap',docker('inspect','--format','{{.State.Running}}',kc)=='false')
    stage='encrypted-identity-backup-and-restore'
    snapshot=database_snapshot(pg)
    dump=docker('exec',pg,'pg_dump','-U','keycloak','--no-password','--format=custom','--dbname','keycloak',binary=True)
    check('backupCustomFormat',dump.startswith(b'PGDMP') and len(dump)<=128*1024*1024)
    backup_key=secrets.token_hex(32); encrypted=cipher('encrypt',dump,backup_key)
    restored=cipher('decrypt',encrypted,backup_key)
    check('authenticatedBackupRoundTrip',restored==dump)
    restore=create('restore',['--network','none',*pgargs])
    start_private(restore,database_password+'\n'); wait_database(restore)
    check('restoreIsolatedTmpfs',json.loads(docker('inspect','--format','{{json .HostConfig}}',restore))['NetworkMode']=='none')
    docker('exec','-i',restore,'pg_restore','--exit-on-error','--single-transaction','-U','keycloak','-d','keycloak',data=restored)
    restore_snapshot=database_snapshot(restore)
    REPORT['restoreDifferences']={'tables':[a['name'] for a,b in zip(snapshot['tables'],restore_snapshot['tables']) if a!=b],
        'metadata':[key for key in snapshot['metadata'] if snapshot['metadata'][key]!=restore_snapshot['metadata'].get(key)]}
    check('allIdentityTablesOwnersAclAndSequencesRestored',restore_snapshot==snapshot)
    check('sourceIdentitySnapshotUnchangedByBackup',database_snapshot(pg)==snapshot)
    REPORT['syntheticIdentityBackup']={'encryptedBytes':len(encrypted),'tableCount':snapshot['tableCount'],'plaintextWrittenToHost':False,'realServerBackup':False}
    dump=restored=encrypted=backup_key=None
    log('authenticated-identity-backup-restored-all-tables-match')
    stage='offline-bootstrap'
    secret=secrets.token_hex(32)
    wrapper=(REPO/'ops/mobile-candidate/keycloak-maintenance-start.sh').read_text(encoding='utf8')
    for index,frame in enumerate([database_password+'\n'+secret+'\nextra',database_password+'\r\n'+secret+'\n',
        database_password+'\n'+secret+'x\n',database_password+'\n'+secret+'\n\n']):
        invalid=create('invalid-frame-'+str(index),['-i','--network','none','--entrypoint','/bin/bash',KC,'-c',wrapper,'maintenance',admin_name])
        result=subprocess.run(['docker','--host','npipe:////./pipe/docker_engine','start','-a','-i',invalid],
            input=frame.encode(),capture_output=True,timeout=10)
        check('malformedSecretFrameRejected'+str(index),docker('inspect','--format','{{.State.ExitCode}}',invalid)=='64'
            and secret.encode() not in result.stdout+result.stderr and database_password.encode() not in result.stdout+result.stderr)
    bootstrap=create('bootstrap',['-i','--network',RUN,*dbargs,'--entrypoint','/bin/bash',KC,'-c',wrapper,'maintenance',admin_name])
    output=docker('start','-a','-i',bootstrap,data=database_password+'\n'+secret+'\n',timeout=180)
    check('bootstrapSecretNotLogged',secret not in output)
    check('bootstrapExitZero',docker('inspect','--format','{{.State.ExitCode}}',bootstrap)=='0')
    cfg=docker('inspect','--format','{{json .Config.Env}} {{json .Config.Cmd}}',bootstrap)
    check('bootstrapSecretNotInDockerConfig',secret not in cfg and database_password not in cfg)
    stage='private-management-server'
    private_wrapper=(REPO/'ops/mobile-candidate/keycloak-private-server-start.sh').read_text(encoding='utf8')
    private=create('private-kc',['-i','--network',RUN,'--network-alias','private-keycloak',*dbargs,
        '--entrypoint','/bin/bash',KC,'-c',private_wrapper])
    start_private(private,database_password+'\n')
    check('privateManagementNoPublishedPorts',not json.loads(docker('inspect','--format','{{json .HostConfig.PortBindings}}',private)))
    check('privateManagementPasswordNotInDockerConfig',database_password not in docker('inspect','--format','{{json .Config}}',private))
    ready_script="const until=Date.now()+180000; while(true){try{let r=await fetch('http://127.0.0.1:8080/realms/alipay-local-rehearsal/.well-known/openid-configuration',{signal:AbortSignal.timeout(3000)});if(r.status===200)break;}catch{} if(Date.now()>until)process.exit(1);await new Promise(r=>setTimeout(r,1000));}"
    probe=create('private-ready',['--network','container:'+private,'--cap-drop','ALL','--security-opt','no-new-privileges',
        '--read-only','--user','1000:1000','--entrypoint','node',NODE,'--input-type=module','-e',ready_script])
    docker('start','-a',probe,timeout=195)
    check('privateManagementReady',docker('inspect','--format','{{.State.ExitCode}}',probe)=='0')
    peer_script="try{await fetch('http://private-keycloak:8080/realms/alipay-local-rehearsal/.well-known/openid-configuration',{signal:AbortSignal.timeout(3000)});process.exit(1);}catch{process.exit(0);}"
    peer=create('private-peer',['--network',RUN,'--entrypoint','node',NODE,'--input-type=module','-e',peer_script])
    docker('start','-a',peer,timeout=10)
    check('privateManagementUnreachableFromNetworkPeer',docker('inspect','--format','{{.State.ExitCode}}',peer)=='0')
    check('originalKeycloakStillStopped',docker('inspect','--format','{{.State.Running}}',kc)=='false')
    stage='private-client-registration-and-revocation'
    # Mount only a fresh directory containing three public modules, never the repository.
    public_dir=BASE/(RUN+'-public'); public_dir.mkdir(); public_dirs.append(public_dir)
    for relative in ['ops/mobile-candidate/keycloak-private-registration.mjs',
            'apps/mobile/spikes/alipay-app-sdk/registration/oidcRegistration.cjs',
            'apps/mobile/spikes/alipay-app-sdk/configuration.cjs']:
        destination=public_dir/relative
        for parent in reversed(destination.parents):
            if parent.is_relative_to(public_dir) and not parent.exists():
                parent.mkdir(); public_dirs.append(parent)
        destination.write_bytes((REPO/relative).read_bytes()); public_files.append(destination)
    operator=create('private-operator',['-i','--network','container:'+private,'--cap-drop','ALL',
        '--security-opt','no-new-privileges','--read-only','--user','1000:1000',
        '--mount','type=bind,source='+str(public_dir)+',target=/candidate,readonly','--entrypoint','node',NODE,
        '/candidate/ops/mobile-candidate/keycloak-private-registration.mjs','--run-private-management',REALM,admin_name])
    receipt=json.loads(docker('start','-a','-i',operator,data=secret+'\n',timeout=180))
    REPORT['privateRegistration']=receipt
    check('privateOperatorExitZero',docker('inspect','--format','{{.State.ExitCode}}',operator)=='0')
    check('privateClientRegisteredAndAdminRevoked',receipt['status']=='private-registration-revoked'
        and receipt['clientRegistered'] and receipt['clientSafe'] and receipt['adminRevoked'] and not receipt['handoffRequired'])
    check('temporaryServiceUserRemoved',sql("SELECT count(*) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='master');")=='0')
    check('originalUserAndMainClientPreserved',target_snapshot()==before)
    docker('stop','--time','20',private)
    check('privateManagementStoppedBeforeOriginalRestart',docker('inspect','--format','{{.State.Running}}',private)=='false')
    start_private(kc,database_password+'\n'); ready()
    check('originalIdentityRestartsAfterPrivateManagement',target_snapshot()==before)
    stage='synthetic-authorization-code-login'
    import importlib.util
    login_spec=importlib.util.spec_from_file_location('synthetic_oidc_login',REPO/'ops/mobile-candidate/rehearse-alipay-oidc-login.py')
    login=importlib.util.module_from_spec(login_spec); login_spec.loader.exec_module(login)
    subject=sql("SELECT id FROM user_entity WHERE username='synthetic-user' AND realm_id=(SELECT id FROM realm WHERE name='alipay-local-rehearsal');")
    REPORT['syntheticBrowserLogin']=login.verify(origin,synthetic_password,subject)
    check('syntheticBrowserLoginPassed',REPORT['syntheticBrowserLogin']['authorizationCodeS256Login'])
    secret=None
    REPORT.pop('failedDockerOperation',None); REPORT.pop('fixtureError',None)
    REPORT['status']='local-recovery-registration-revocation-passed'
    log(REPORT['status'])
except Exception as error:
    REPORT['status']='local-rehearsal-failed'
    REPORT['failedStage']=stage
    REPORT['errorType']=type(error).__name__
    if stage=='synthetic-authorization-code-login' and re.fullmatch('[A-Z0-9_]{1,80}',getattr(error,'check','')):
        REPORT['failedLoginCheck']=error.check
        if hasattr(error,'diagnostics'): REPORT['syntheticLoginDiagnostics']=error.diagnostics
finally:
    cleanup=[]
    for cid in reversed(owned):
        try:
            label=docker('inspect','--format','{{index .Config.Labels "io.ido.alipay-local-rehearsal"}}',cid)
            if label!=RUN: raise RuntimeError('ownership')
            docker('rm','-f','-v',cid)
            cleanup.append(True)
        except Exception: cleanup.append(False)
    if net:
        try:
            label=docker('network','inspect','--format','{{index .Labels "io.ido.alipay-local-rehearsal"}}',net)
            if label!=RUN: raise RuntimeError('ownership')
            docker('network','rm',net); cleanup.append(True)
        except Exception: cleanup.append(False)
    for process in attachments:
        try: process.wait(timeout=5)
        except subprocess.TimeoutExpired: process.kill(); process.wait(timeout=5)
    for path in public_files: path.unlink()
    for path in reversed(public_dirs): path.rmdir()
    REPORT['allCreatedResourcesRemoved']=all(cleanup) and len(cleanup)==len(owned)+(1 if net else 0)
    REPORT['elapsedSeconds']=round(time.monotonic()-started,1)
    REPORT['observedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat()
    REPORT['rehearsalSourceSha256']=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    REPORT['helperSourceSha256']={name:hashlib.sha256((REPO/'ops/mobile-candidate'/name).read_bytes()).hexdigest()
        for name in ('keycloak-maintenance-start.sh','identity-backup-cipher.mjs','keycloak-private-server-start.sh','keycloak-private-registration.mjs','rehearse-alipay-oidc-login.py','rehearse-alipay-oidc-login.mjs')}
    REPORT['images']={'keycloak':KC,'postgres':PG,'nodeOperator':NODE}
    REPORT['limitations']=['synthetic realm, not a backup of staging','no shared-supervisor maintenance/recovery rehearsal','server credential-store decryption and actual identity backup not exercised','no device login or payment acceptance']
    (BASE/'alipay-admin-local-rehearsal-result.json').write_text(json.dumps(REPORT,indent=2)+'\n',encoding='utf8')
    print(json.dumps(REPORT,indent=2),flush=True)
if REPORT['status']!='local-recovery-registration-revocation-passed' or not REPORT['allCreatedResourcesRemoved']:
    raise SystemExit(1)
