"""First platform administrator: online app backup, isolated rehearsal, one transaction.

Receives the verified current-runtime account Host and reviewed backup helpers.
No service stop, identity mutation, password access, store takeover or package build.
"""
import hashlib
import json
import os
import re
import time
import uuid

ISSUER = 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-platform'
SUBJECT = '94670385-56ca-4dc5-bc53-879cb9130320'


def require(value):
    if value is not True:
        raise ValueError('PLATFORM_BOOTSTRAP_REFUSED')


def account_id(issuer, subject):
    # Same byte representation and UUID bits as managementAccountId in TypeScript.
    raw = bytearray(hashlib.sha256(json.dumps(['ido-account-domain-v1','platform',issuer.rstrip('/'),subject],separators=(',',':')).encode()).digest()[:16])
    raw[6] = (raw[6] & 15) | 80
    raw[8] = (raw[8] & 63) | 128
    return str(uuid.UUID(bytes=bytes(raw)))


def sqls(host):
    # E-string literals remain unknown SQL type until their target column is
    # resolved (uuid or text); the audit helper instead returns typed text.
    def literal(value):
        require(isinstance(value,str) and len(value)<=8192 and '\0' not in value)
        return "E'"+value.replace('\\','\\\\').replace("'","''")+"'"
    ident = account_id(ISSUER,SUBJECT)
    a,i,s,n = map(literal,(ident,ISSUER,SUBJECT,host.input['platformDisplayName']))
    event = 'management-bootstrap:platform-20260922:'+ident
    e = literal(event)
    state = literal(json.dumps({'id':ident,'account_domain':'platform','issuer':ISSUER,'subject':SUBJECT},separators=(',',':')))
    keys = sorted(['identity-profile:account:'+ident,'identity-profile:identity:'+json.dumps([ISSUER,SUBJECT],separators=(',',':'))])
    locks = ''.join("PERFORM pg_advisory_xact_lock(hashtextextended("+literal(k)+",0));" for k in keys)
    # Same four inserts as scripts/provision-platform-bootstrap.ts. Added shared
    # identity locks and a durable event key for authoritative uncertain-result reads.
    apply = """BEGIN; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s';
DO $bootstrap$ BEGIN
PERFORM pg_advisory_xact_lock(hashtextextended('management-platform-bootstrap',0));
"""+locks+"""
IF EXISTS(SELECT 1 FROM management_accounts a JOIN platform_admin_role_assignments r ON r.user_id=a.id
 WHERE a.account_domain='platform' AND r.role='super_admin' AND r.status='active')
 THEN RAISE EXCEPTION 'PLATFORM_ALREADY_BOOTSTRAPPED'; END IF;
END $bootstrap$;
INSERT INTO profiles(id,account_domain,identity_issuer,identity_subject,display_name)
 VALUES("""+a+",'platform',"+i+","+s+","+n+");\n"+"""
INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name)
 VALUES("""+a+",'platform',"+i+","+s+","+n+");\n"+"""
INSERT INTO platform_admin_role_assignments(user_id,role,status,assigned_by,reason)
 VALUES("""+a+",'super_admin','active',"+a+",'Explicit operator bootstrap of separate platform directory');\n"+"""
INSERT INTO platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state)
 VALUES("""+a+",'platform.roles.manage','management_account.bootstrap','management_account',"+a+","+e+",'Explicit operator bootstrap',"+state+"::jsonb);\nCOMMIT;"
    verify = """SELECT json_build_object('profiles',(SELECT count(*) FROM profiles WHERE id="""+a+" AND account_domain='platform' AND account_status='active' AND identity_issuer="+i+" AND identity_subject="+s+"),'accounts',(SELECT count(*) FROM management_accounts WHERE id="+a+" AND account_domain='platform' AND status='active' AND identity_issuer="+i+" AND identity_subject="+s+" AND store_id IS NULL),'roles',(SELECT count(*) FROM platform_admin_role_assignments WHERE user_id="+a+" AND role='super_admin' AND status='active'),'audit',(SELECT count(*) FROM platform_admin_audit_events WHERE source_event_key="+e+" AND actor_id="+a+" AND action='management_account.bootstrap' AND after_state="+state+"::jsonb));"
    return ident, apply, verify


def execute(host, backup, authorize):
    C = host.C
    ident, apply_sql, verify_sql = sqls(host)
    scope = {'operation':'first-platform-administrator-20260922','accountId':ident,
             'subject':SUBJECT,'issuer':ISSUER,'role':'super_admin',
             'sqlSha256':hashlib.sha256(apply_sql.encode()).hexdigest(),
             'onlineAppBackup':True,'isolatedRestore':True,'stopServices':False,
             'changeIdentityCredentials':False,'changeStores':False}
    require(authorize(scope) is True)
    require(host.assert_binding() is True and host.verify_ready(True) is True)
    state = host.reader.read()
    template = host.runtime['template']['compose']['services']
    env = template['api']['environment']
    require((env['PLATFORM_OIDC_ISSUER_URL'],env['PLATFORM_OIDC_AUDIENCE'],env['PLATFORM_OIDC_CLIENT_ID']) == (ISSUER,'ido-platform-api','ido-platform'))
    role,user,database,image = backup.SOURCES['app']
    require(image == template['app-db']['image'])
    require((user,database) == (template['app-db']['environment']['POSTGRES_USER'],template['app-db']['environment']['POSTGRES_DB']))
    cid = state['resources']['container']['app-db']
    identity = state['resources']['container']['identity-db']
    def query(sql, target=cid, db=database, pguser=user):
        return C.docker(['exec','-i',target,'psql','-X','--no-password','-U',pguser,'-d',db,'-qAt','-v','ON_ERROR_STOP=1'],sql.encode(),timeout=25,limit=16384)
    def ready_identity():
        l=host.account_audit.literal
        sql="SELECT count(*) FROM user_entity u JOIN realm r ON r.id=u.realm_id WHERE r.name='ido-platform' AND u.id="+l(SUBJECT)+" AND u.username="+l(host.input['platform'])+" AND u.enabled AND NOT EXISTS(SELECT 1 FROM user_required_action a WHERE a.user_id=u.id) AND (SELECT count(*) FROM credential c WHERE c.user_id=u.id AND c.type='otp')=1;"
        require(query('BEGIN READ ONLY; '+sql+' ROLLBACK;',identity,'keycloak','keycloak').strip()==b'1')
    ready_identity()
    directory=C.PRIVATE/'platform-bootstrap-20260922-v1'
    # A previous attempt must be inspected; it never dispatches a second write.
    require(not directory.exists())
    directory.mkdir(mode=0o700); C.fsync_directory(C.PRIVATE)
    deadline=time.time()+1800
    def guard():
        require(time.time()<deadline and host.assert_binding() is True)
        require(host.reader.read()['resources']['container']['app-db']==cid)
    C.write_new(directory/'intent.json',C.canonical({**scope,'deadline':deadline}),0o400)
    run=uuid.uuid4().hex
    key=os.urandom(32)
    sealed_key=C.command(['/usr/bin/systemd-creds','encrypt','--with-key=host','--name=platform-bootstrap-backup','-','-'],key)
    C.write_new(directory/'key.credential',sealed_key,0o400)
    aad=C.canonical({'format':'ido-platform-bootstrap-backup-v1','schema':'0138_designer_order_intents','run':run,'accountId':ident})
    C.write_new(directory/'aad.json',aad,0o400)
    guard()
    with backup.Snapshot(cid,user,database) as snap:
        require(0<int(snap.query('SELECT pg_database_size(current_database());'))<=backup.LIMIT)
        exported=snap.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+',exported) is not None)
        before=backup.fingerprint(snap)
        dump=backup.command(backup.DOCKER+['exec',cid,'pg_dump','--no-password','-U',user,'-d',database,'--format=custom','--snapshot='+exported])
    sealed=backup.encrypt(dump,key,aad); del dump
    C.write_new(directory/'app.dump.aesgcm',sealed,0o400)
    recovered=C.command(['/usr/bin/systemd-creds','decrypt','--newline=no','--name=platform-bootstrap-backup','-','-'],C.read(directory/'key.credential',16384,mode=0o400))
    require(recovered==key)
    def rehearse(name,pguser,db,restored):
        require(restored==before)
        cmd=backup.DOCKER+['exec','-i',name,'psql','-X','--no-password','-U',pguser,'-d',db,'-qAt','-v','ON_ERROR_STOP=1']
        backup.command(cmd,apply_sql.encode(),limit=4096)
        result=json.loads(backup.command(cmd,verify_sql.encode(),limit=4096))
        require(result=={'profiles':1,'accounts':1,'roles':1,'audit':1})
        # A duplicate must be rejected transactionally without altering records.
        rejected=False
        try: backup.command(cmd,apply_sql.encode(),limit=4096)
        except ValueError: rejected=True
        require(rejected and json.loads(backup.command(cmd,verify_sql.encode(),limit=4096))==result)
        return {'snapshot':restored,'accountVerified':result,'duplicateRejected':True}
    restored=backup.restore(C.read(directory/'app.dump.aesgcm',backup.LIMIT+28,mode=0o400),recovered,aad,'app',run,directory,verify_upgrade=rehearse)
    C.write_new(directory/'backup-verified.json',C.canonical({'sha256':backup.digest(sealed),'source':before,'restored':restored}),0o400)
    print(json.dumps({'status':'platform-bootstrap-backup-and-rehearsal-passed','tables':before['tables']}),flush=True)
    guard(); ready_identity()
    require(host.verify_ready(True) is True)
    C.write_new(directory/'apply-intent.json',C.canonical(scope),0o400)
    query(apply_sql)  # One transaction, never automatically retried.
    actual=json.loads(query('BEGIN READ ONLY; '+verify_sql+' ROLLBACK;'))
    require(actual=={'profiles':1,'accounts':1,'roles':1,'audit':1})
    require(host.verify_ready(True) is True)
    receipt={'status':'platform-administrator-registered','accountId':ident,'verified':actual,
             'authenticatedBrowserAcceptance':False,'backupDirectory':str(directory)}
    C.write_new(directory/'complete.json',C.canonical(receipt),0o400)
    return receipt
