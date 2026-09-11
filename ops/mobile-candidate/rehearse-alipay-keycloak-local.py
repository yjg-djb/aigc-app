"""Local Docker only; synthetic identity data, no SSH, cloud credentials or builds."""
import datetime, hashlib, json, secrets, subprocess, sys, time, urllib.request, urllib.error, urllib.parse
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
RUN='ido-alipay-rehearsal-'+secrets.token_hex(6)
LABEL='io.ido.alipay-local-rehearsal='+RUN
REALM='alipay-local-rehearsal'
REPORT={'scope':'local-synthetic-keycloak-only','serverModified':False,'cloudBuilds':0,'checks':{}}
owned=[]; net=None; stage='start'

def docker(*args,data=None,timeout=60):
    r=subprocess.run(['docker','--host','npipe:////./pipe/docker_engine',*args],input=data.encode('utf8') if data is not None else None,capture_output=True,timeout=timeout)
    if r.returncode!=0:
        REPORT['failedDockerOperation']=list(args[:2])
        if stage=='fixtures': REPORT['fixtureError']=r.stderr.decode('utf8',errors='replace')[-1200:]
        raise RuntimeError('DOCKER_COMMAND_FAILED')
    return r.stdout.decode('utf8').strip()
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
    cid=docker('create','--name',RUN+'-'+name,'--label',LABEL,*args)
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
      'users':[{'username':'synthetic-user','enabled':True,'realmRoles':['consumer']}],
      'clients':[{'clientId':'ido-mobile','enabled':True,'publicClient':True,'standardFlowEnabled':True,'redirectUris':['synthetic://callback']}]}),encoding='utf8')
    net=docker('network','create','--label',LABEL,RUN)
    pg=create('pg',['--network',RUN,'--network-alias','postgres','--tmpfs','/var/lib/postgresql/data:rw',
        '-e','POSTGRES_USER=keycloak','-e','POSTGRES_DB=keycloak','-e','POSTGRES_HOST_AUTH_METHOD=trust',PG])
    docker('start',pg)
    for _ in range(30):
        try:
            if sql('SELECT 1;')=='1': break
        except RuntimeError: pass
        time.sleep(1)
    else: raise RuntimeError('DATABASE_TIMEOUT')
    dbargs=['-e','KC_DB=postgres','-e','KC_DB_URL=jdbc:postgresql://postgres:5432/keycloak','-e','KC_DB_USERNAME=keycloak']
    kc=create('kc',['--network',RUN,'--publish','127.0.0.1::8080',*dbargs,KC,'start-dev','--import-realm'])
    docker('cp',str(fixture_dir),kc+':/opt/keycloak/data/import')
    fixture.unlink()
    fixture_dir.rmdir()
    docker('start',kc)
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
    secret=secrets.token_urlsafe(48)
    wrapper='IFS= read -r REHEARSAL_ADMIN_SECRET || exit 21; export REHEARSAL_ADMIN_SECRET; exec /opt/keycloak/bin/kc.sh bootstrap-admin service --client-id local-recovery-admin --client-secret:env=REHEARSAL_ADMIN_SECRET --no-prompt'
    bootstrap=create('bootstrap',['-i','--network',RUN,*dbargs,'--entrypoint','/bin/bash',KC,'-c',wrapper])
    output=docker('start','-a','-i',bootstrap,data=secret+'\n',timeout=180)
    check('bootstrapSecretNotLogged',secret not in output)
    check('bootstrapExitZero',docker('inspect','--format','{{.State.ExitCode}}',bootstrap)=='0')
    cfg=docker('inspect','--format','{{json .Config.Env}} {{json .Config.Cmd}}',bootstrap)
    check('bootstrapSecretNotInDockerConfig',secret not in cfg)
    docker('start',kc); ready()
    check('originalUserAndMainClientPreserved',target_snapshot()==before)
    log('offline-recovery-complete-original-identities-preserved')
    stage='client-registration'
    token_path='/realms/master/protocol/openid-connect/token'
    token_request={'grant_type':'client_credentials','client_id':'local-recovery-admin','client_secret':secret}
    status,auth=api(token_path,'POST',token_request,form=True)
    REPORT['temporaryAdminTokenHttpStatus']=status
    check('temporaryAdminAuthenticated',status==200)
    token=auth['access_token']; expires=int(auth['expires_in']); issued=time.monotonic()
    admin='/admin/realms/'+REALM
    payload=json.loads((REPO/'apps/mobile/spikes/alipay-app-sdk/registration/staging-release-review.json').read_text(encoding='utf8'))['registration']['client']
    status,existing=api(admin+'/clients?clientId=ido-alipay-spike-release',token=token)
    check('targetInitiallyAbsent',status==200 and existing==[])
    check('createDisabledClient',api(admin+'/clients','POST',payload,token)[0]==201)
    status,rows=api(admin+'/clients?clientId=ido-alipay-spike-release',token=token)
    check('oneClientCreated',status==200 and len(rows)==1 and rows[0]['enabled'] is False)
    client_id=rows[0]['id']; payload['enabled']=True
    check('enableExactClient',api(admin+'/clients/'+client_id,'PUT',payload,token)[0]==204)
    status,export=api(admin+'/clients/'+client_id,token=token)
    check('clientReadback',status==200)
    # Local synthetic client export only; no credential-bearing fields may leave memory.
    check('publicExportHasNoSecret',not any(k in export for k in ['secret','registrationAccessToken','credentials','privateKey']))
    checker="const fs=require('node:fs');const c=require('./apps/mobile/spikes/alipay-app-sdk/registration/oidcRegistration.cjs');process.stdout.write(JSON.stringify(c.checkOidcRegistration('release-evidence',JSON.parse(fs.readFileSync(0,'utf8')))));"
    result=subprocess.run(['node','-e',checker],cwd=REPO,input=json.dumps(export),capture_output=True,text=True,timeout=15,check=True)
    validation=json.loads(result.stdout)
    REPORT['registrationIssues']=validation['issues']
    REPORT['syntheticClientAttributes']=export.get('attributes',{})
    REPORT['checks']['exactRegistrationCheckerPasses']=validation['configurationMatches']
    check('originalIdentitiesStillPreserved',target_snapshot()==before)
    stage='temporary-admin-revocation'
    status,admins=api('/admin/realms/master/clients?clientId=local-recovery-admin',token=token)
    check('oneTemporaryAdmin',status==200 and len(admins)==1)
    check('temporaryAdminDeleted',api('/admin/realms/master/clients/'+admins[0]['id'],'DELETE',token=token)[0]==204)
    check('noNewAdminTokens',api(token_path,'POST',token_request,form=True)[0] in (400,401))
    check('temporaryServiceUserRemoved',sql("SELECT count(*) FROM user_entity WHERE realm_id=(SELECT id FROM realm WHERE name='master');")=='0')
    status,_=api(admin+'/clients/'+client_id,token=token)
    REPORT['oldTokenStatusAfterDeletion']=status
    if status not in (401,403):
        check('boundedTokenLifetime',0<expires<=120)
        log('waiting-for-issued-management-token-expiry')
        while time.monotonic()<issued+expires+2: time.sleep(2)
        status,_=api(admin+'/clients/'+client_id,token=token)
    check('oldAdminTokenRejected',status in (401,403))
    token=secret=auth=token_request=None
    REPORT['status']='local-recovery-registration-revocation-passed' if validation['configurationMatches'] else 'local-registration-readback-rejected'
    log(REPORT['status'])
except Exception as error:
    REPORT['status']='local-rehearsal-failed'
    REPORT['failedStage']=stage
    REPORT['errorType']=type(error).__name__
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
    REPORT['allCreatedResourcesRemoved']=all(cleanup) and len(cleanup)==len(owned)+(1 if net else 0)
    REPORT['elapsedSeconds']=round(time.monotonic()-started,1)
    REPORT['observedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat()
    REPORT['rehearsalSourceSha256']=hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    REPORT['images']={'keycloak':KC,'postgres':PG}
    REPORT['limitations']=['synthetic realm, not a backup of staging','local PostgreSQL uses isolated trust authentication','no shared-supervisor maintenance/recovery rehearsal','no production credential injection or database backup/restore acceptance','no device login or payment acceptance']
    (BASE/'alipay-admin-local-rehearsal-result.json').write_text(json.dumps(REPORT,indent=2)+'\n',encoding='utf8')
    print(json.dumps(REPORT,indent=2),flush=True)
if REPORT['status']!='local-recovery-registration-revocation-passed' or not REPORT['allCreatedResourcesRemoved']:
    raise SystemExit(1)
