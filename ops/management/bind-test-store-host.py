"""One explicitly authorized test-store grant; no login or payment impersonation.

Uses the verified onboarding-v2 host, encrypted online backup and isolated restore.
Only profiles, management_accounts and immutable admin audit receive inserts.
"""
import hashlib
import json
import os
import re
import time
import uuid

ISSUER = 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-store'
SUBJECT = '077d967a-2aa1-4a5b-bc60-2f40357db25a'
STORE = '2efaff24-4cd4-58a4-8401-06f2099347ff'
ACTOR = '05b0e247-e7ea-506c-8367-eefe111a0bbd'
KEY = '945edb8f-294f-485a-b989-63153c98963c'
INPUT = dict(domain='store', issuer=ISSUER, subject=SUBJECT,
             displayName='日常衣橱店铺管理员', storeId=STORE,
             reason='User explicitly authorized single-store test handoff on 2026-09-22; maintenance registration, not browser action', key=KEY)
EVENT = 'management-account:' + ACTOR + ':' + KEY


def require(value):
    if value is not True:
        raise ValueError('TEST_STORE_BINDING_REFUSED')


def literal(value):
    require(isinstance(value, str) and '\0' not in value and len(value) < 8192)
    return "E'" + value.replace('\\', '\\\\').replace("'", "''") + "'"


def account_id():
    raw = bytearray(hashlib.sha256(json.dumps(['ido-account-domain-v1', 'store', ISSUER, SUBJECT], separators=(',', ':')).encode()).digest()[:16])
    raw[6], raw[8] = (raw[6] & 15) | 80, (raw[8] & 63) | 128
    return str(uuid.UUID(bytes=bytes(raw)))


def sqls():
    ident = account_id()
    a, i, s, t, actor, event = map(literal, [ident, ISSUER, SUBJECT, STORE, ACTOR, EVENT])
    keys = sorted(['identity-profile:account:' + ident, 'identity-profile:identity:' + json.dumps([ISSUER, SUBJECT], separators=(',', ':'))])
    locks = ''.join('PERFORM pg_advisory_xact_lock(hashtextextended(' + literal(k) + ',0));' for k in keys)
    checks = f"""
IF NOT EXISTS(SELECT 1 FROM management_accounts a JOIN profiles p ON p.id=a.id
 JOIN platform_admin_role_assignments r ON r.user_id=a.id WHERE a.id={actor}
 AND a.account_domain='platform' AND a.status='active' AND p.account_status='active'
 AND r.role='super_admin' AND r.status='active') THEN RAISE EXCEPTION 'PLATFORM_AUTHORITY_REQUIRED'; END IF;
PERFORM id FROM stores WHERE id={t} AND status='active' AND owner_id IS NULL
 AND slug='experience-20260916-v1-daily' FOR SHARE;
IF NOT FOUND THEN RAISE EXCEPTION 'TEST_STORE_CHANGED'; END IF;
IF EXISTS(SELECT 1 FROM management_accounts WHERE store_id={t})
 OR EXISTS(SELECT 1 FROM profiles WHERE id={a} OR (identity_issuer={i} AND identity_subject={s}))
 OR EXISTS(SELECT 1 FROM platform_admin_audit_events WHERE source_event_key={event})
 THEN RAISE EXCEPTION 'IDENTITY_OR_STORE_ALREADY_REGISTERED'; END IF;
"""
    metadata = literal(json.dumps({'fingerprint': hashlib.sha256(json.dumps(INPUT, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest(), 'source': 'user-authorized-maintenance'}, separators=(',', ':')))
    apply = f"""BEGIN; SET LOCAL statement_timeout='15s'; SET LOCAL lock_timeout='5s';
DO $binding$ BEGIN
PERFORM pg_advisory_xact_lock(hashtextextended({event},0));
{locks}
{checks}
END $binding$;
INSERT INTO profiles(id,account_domain,identity_issuer,identity_subject,display_name)
 VALUES({a},'store',{i},{s},{literal(INPUT['displayName'])});
INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name,store_id)
 VALUES({a},'store',{i},{s},{literal(INPUT['displayName'])},{t});
INSERT INTO platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,after_state,metadata)
 SELECT {actor},'platform.roles.manage','management_account.update','management_account',id,{event},
 {literal(INPUT['reason'])},to_jsonb(m),{metadata}::jsonb FROM management_accounts m WHERE id={a};
COMMIT;
"""
    verify = f"""SELECT json_build_object(
'profile',(SELECT count(*) FROM profiles WHERE id={a} AND account_domain='store' AND identity_issuer={i} AND identity_subject={s} AND account_status='active'),
'account',(SELECT count(*) FROM management_accounts WHERE id={a} AND account_domain='store' AND identity_issuer={i} AND identity_subject={s} AND store_id={t} AND status='active'),
'audit',(SELECT count(*) FROM platform_admin_audit_events e JOIN management_accounts m ON m.id={a} WHERE e.source_event_key={event} AND e.actor_id={actor} AND e.after_state=to_jsonb(m) AND e.metadata={metadata}::jsonb),
'targetAllowed',management_store_can_access({a},{t}),
'otherStoresAllowed',(SELECT count(*) FROM stores WHERE id<>{t} AND management_store_can_access({a},id)),
'platformRoles',(SELECT count(*) FROM platform_admin_role_assignments WHERE user_id={a}),
'storeOwnerUnchanged',(SELECT owner_id IS NULL FROM stores WHERE id={t}));"""
    return apply, verify


EXPECTED = dict(profile=1, account=1, audit=1, targetAllowed=True,
                otherStoresAllowed=0, platformRoles=0, storeOwnerUnchanged=True)


def execute(op, backup, apply=False):
    C = op.C
    require(op.lease() is True and op.selected() == 'after')
    require(op.health.verify_ready('after', True) is True)
    op.live_database()
    state = op.reader.read()
    template = op.runtimes['after']['template']['compose']['services']
    require(template['api']['environment']['STORE_OIDC_ISSUER_URL'] == ISSUER)
    _, user, database, image = backup.SOURCES['app']
    require(image == template['app-db']['image'])
    require((user, database) == (template['app-db']['environment']['POSTGRES_USER'], template['app-db']['environment']['POSTGRES_DB']))
    cid = state['resources']['container']['app-db']
    identity = state['resources']['container']['identity-db']
    def query(sql, target=cid, pguser=user, db=database):
        return C.docker(['exec','-i',target,'psql','-X','--no-password','-U',pguser,'-d',db,'-qAt','-v','ON_ERROR_STOP=1'], sql.encode(), timeout=25, limit=16384)
    def identity_ready():
        sql = f"SELECT count(*) FROM user_entity u JOIN realm r ON r.id=u.realm_id WHERE r.name='ido-store' AND u.id={literal(SUBJECT)} AND u.username='+8619926587929' AND u.enabled AND NOT EXISTS(SELECT 1 FROM user_required_action a WHERE a.user_id=u.id) AND (SELECT count(*) FROM credential c WHERE c.user_id=u.id AND c.type='otp')=1;"
        require(query('BEGIN READ ONLY;' + sql + 'ROLLBACK;', identity, 'keycloak', 'keycloak').strip() == b'1')
    identity_ready()
    apply_sql, verify_sql = sqls()
    actual = json.loads(query('BEGIN READ ONLY;' + verify_sql + 'ROLLBACK;'))
    if not apply:
        return {'status':'test-store-binding-readonly', 'current':actual, 'accountId':account_id(), 'sqlSha256':hashlib.sha256(apply_sql.encode()).hexdigest()}
    require(actual == {**EXPECTED, 'profile':0, 'account':0, 'audit':0, 'targetAllowed':False})
    directory = C.PRIVATE / 'test-store-binding-20260922-v1'
    require(not directory.exists())
    directory.mkdir(mode=0o700); C.fsync_directory(C.PRIVATE)
    deadline = time.monotonic() + 1800
    scope = {'accountId':account_id(), 'storeId':STORE, 'actorId':ACTOR, 'sqlSha256':hashlib.sha256(apply_sql.encode()).hexdigest(), 'servicesStopped':False, 'credentialsChanged':False}
    C.write_new(directory/'intent.json', C.canonical({**scope, 'deadlineMonotonic':deadline}), 0o400)
    def guard():
        require(time.monotonic() < deadline and op.lease() is True and op.selected() == 'after')
        require(op.reader.read()['resources']['container']['app-db'] == cid)
    run, key = uuid.uuid4().hex, os.urandom(32)
    keyname = 'test-store-binding-backup'
    C.write_new(directory/'key.credential', C.command(['/usr/bin/systemd-creds','encrypt','--with-key=host','--name='+keyname,'-','-'],key), 0o400)
    aad = C.canonical({'format':'ido-test-store-binding-backup-v1','schema':'0138_designer_order_intents','run':run,'accountId':account_id()})
    C.write_new(directory/'aad.json', aad, 0o400)
    guard()
    with backup.Snapshot(cid, user, database) as snap:
        require(0 < int(snap.query('SELECT pg_database_size(current_database());')) <= backup.LIMIT)
        exported = snap.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported) is not None)
        before = backup.fingerprint(snap)
        dump = backup.command(backup.DOCKER+['exec',cid,'pg_dump','--no-password','-U',user,'-d',database,'--format=custom','--snapshot='+exported])
    sealed = backup.encrypt(dump,key,aad); del dump
    C.write_new(directory/'app.dump.aesgcm', sealed, 0o400)
    recovered = C.command(['/usr/bin/systemd-creds','decrypt','--newline=no','--name='+keyname,'-','-'],C.read(directory/'key.credential',16384,mode=0o400))
    require(recovered == key)
    def rehearse(name, pguser, db, restored):
        require(restored == before)
        cmd = backup.DOCKER+['exec','-i',name,'psql','-X','--no-password','-U',pguser,'-d',db,'-qAt','-v','ON_ERROR_STOP=1']
        def unaffected():
            # Compare every other table, not just aggregate counts. This includes
            # stores, products, stock, orders and platform role assignments.
            with backup.Snapshot(name,pguser,db) as snap:
                tables = json.loads(snap.query("SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('profiles','management_accounts','platform_admin_audit_events');"))
                require(all(re.fullmatch('[a-z_][a-z0-9_]*',t) is not None for t in tables))
                parts = ["SELECT '"+t+"' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM public.\""+t+'\" r) rows' for t in tables]
                return snap.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM ("+' UNION ALL '.join(parts)+') t;')
        untouched = unaffected()
        backup.command(cmd,apply_sql.encode(),limit=4096)
        result = json.loads(backup.command(cmd,verify_sql.encode(),limit=4096))
        require(result == EXPECTED)
        with backup.Snapshot(name,pguser,db) as snap:
            after = backup.fingerprint(snap)
        require(after['tables']==before['tables'] and after['rows']==before['rows']+3)
        require(unaffected() == untouched)
        rejected = False
        try: backup.command(cmd,apply_sql.encode(),limit=4096)
        except ValueError: rejected = True
        require(rejected and json.loads(backup.command(cmd,verify_sql.encode(),limit=4096)) == EXPECTED)
        with backup.Snapshot(name,pguser,db) as snap:
            require(backup.fingerprint(snap) == after)
        return {'snapshot':restored,'verified':result,'duplicateRejected':True,'insertedRows':3,'otherTablesUnchanged':True}
    restored = backup.restore(C.read(directory/'app.dump.aesgcm',backup.LIMIT+28,mode=0o400), recovered,aad,'app',run,directory,verify_upgrade=rehearse)
    C.write_new(directory/'backup-verified.json',C.canonical({'sha256':backup.digest(sealed),'source':before,'restored':restored}),0o400)
    print(json.dumps({'status':'test-store-backup-and-rehearsal-passed','tables':before['tables']}),flush=True)
    guard(); identity_ready()
    require(op.health.verify_ready('after',True) is True)
    C.write_new(directory/'apply-intent.json',C.canonical(scope),0o400)
    query(apply_sql)  # One dispatch only. Unknown outcome requires readback, never retry.
    actual = json.loads(query('BEGIN READ ONLY;'+verify_sql+'ROLLBACK;'))
    require(actual == EXPECTED and op.health.verify_ready('after',True) is True)
    receipt = {'status':'test-store-manager-registered',**scope,'verified':actual,'authenticatedBrowserAcceptance':False,'backupDirectory':str(directory)}
    C.write_new(directory/'complete.json',C.canonical(receipt),0o400)
    return receipt
