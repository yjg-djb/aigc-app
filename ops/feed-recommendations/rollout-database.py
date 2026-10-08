"""Bound additive schema install with encrypted dump and isolated restore proof.
No credential read, no production restore, no arbitrary SQL entry point.
"""
import hashlib
import json
import os
import re
import uuid

ID='34bcd68236c945dcaa6c181b1d505867'
DATABASE='ido_mobile_candidate_'+ID
B=None
EXPECTED=None
CATALOG=None
INSTALL_SQL=None
PRESENT="SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals');"


def require(ok,code='FEED_DATABASE_REFUSED'):
    if ok is not True:raise ValueError(code)


def query(host,sql):
    host.db.allowed[sql]='json'
    return host.db.database(sql)


def status(host):
    host.live_review()
    value=query(host,PRESENT)
    require(value in ({'count':0},{'count':3}),'FEED_PARTIAL_SCHEMA')
    if value['count']==3:require(query(host,CATALOG)==EXPECTED,'FEED_SCHEMA_CHANGED')
    return value['count']==3


def execute(C,container,sql,timeout=60):
    return C.docker(['exec','-i','--user','postgres',container,'psql','-X','--no-password',
        '-h','/var/run/postgresql','-U','postgres','-d',DATABASE,'-qAt','-v','ON_ERROR_STOP=1'],sql,timeout=timeout,limit=65536)


def rehearse_upgrade(container,user,database,restored):
    require(user=='postgres' and database==DATABASE,'FEED_REHEARSAL_SCOPE')
    class Transport:
        @staticmethod
        def docker(args,data=None,**kwargs):return B.command(B.DOCKER+args,data,**kwargs)
    require(execute(Transport,container,INSTALL_SQL).strip()==b'feed-recommendations-installed','FEED_REHEARSAL_INSTALL')
    actual=json.loads(execute(Transport,container,('SET search_path=pg_catalog,public;\n'+CATALOG).encode()))
    require(actual==EXPECTED,'FEED_REHEARSAL_SCHEMA_CHANGED')
    return restored


def fingerprint(snapshot):
    tables=json.loads(snapshot.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname NOT IN('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%';"))
    require(0<len(tables)<=500 and all(len(t)==2 and all(re.fullmatch('[a-z_][a-z0-9_]*',n) for n in t) for t in tables),'FEED_BACKUP_TABLE_SET_INVALID')
    parts=[]
    for schema,table in tables:
        parts.append("SELECT '"+schema+"."+table+"' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM "+schema+'."'+table+'" r) rows')
    rows=json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM ("+' UNION ALL '.join(parts)+') t;'))
    return dict(tables=len(rows),rows=sum(r['n'] for r in rows),sha256=hashlib.sha256(B.canonical(rows)).hexdigest())


def backup(host):
    host.guard();host.live_database()
    bound=host.db.binding(host.reader.read())
    require(B is not None and B.SOURCES['app'][3]==bound[1],'FEED_BACKUP_IMAGE_CHANGED')
    run=uuid.uuid4().hex;folder=host.folder/'backup';folder.mkdir(mode=0o700)
    host.C.fsync_directory(host.folder)
    key=os.urandom(32)
    aad=host.C.canonical(dict(format='ido-feed-backup-v1',deployment=ID,run=run,scope=host.intent['scope']))
    sealed_key=B.command(['/usr/bin/systemd-creds','encrypt','--with-key=host','--name=feed-backup-key','-','-'],key,limit=16384)
    host.C.write_new(folder/'key.credential',sealed_key,0o400)
    recovered=B.command(['/usr/bin/systemd-creds','decrypt','--name=feed-backup-key','-','-'],host.C.read(folder/'key.credential',mode=0o400),limit=64)
    require(recovered==key,'FEED_BACKUP_KEY_UNCONFIRMED')
    with B.Snapshot(bound[0],'postgres',DATABASE) as snapshot:
        size=int(snapshot.query('SELECT pg_database_size(current_database());'))
        require(0<size<=B.LIMIT,'FEED_BACKUP_SIZE_REVIEW_REQUIRED')
        disk=os.statvfs(folder)
        require(disk.f_bavail*disk.f_frsize>=size*2+512*1024**2,'FEED_BACKUP_SPACE_REQUIRED')
        exported=snapshot.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+',exported) is not None)
        before=B.fingerprint(snapshot)
        dump=B.command(B.DOCKER+['exec',bound[0],'pg_dump','--no-password','-U','postgres','-d',DATABASE,'--format=custom','--snapshot='+exported])
    envelope=B.encrypt(dump,key,aad);del dump
    host.C.write_new(folder/'app.dump.aesgcm',envelope,0o400)
    host.C.write_new(folder/'scope.json',aad,0o400)
    host.guard();host.live_database()
    require(host.db.binding(host.reader.read())==bound,'FEED_DATABASE_CHANGED')
    restored=B.restore(host.C.read(folder/'app.dump.aesgcm',B.LIMIT+28,mode=0o400),recovered,aad,'app',run,folder,verify_upgrade=rehearse_upgrade)
    require(not B.command(B.DOCKER+['container','ls','-aq','--filter','name=^/ido-management-restore-'+run+'-app$'],limit=4096).strip(),'FEED_RESTORE_CLEANUP_REQUIRED')
    with B.Snapshot(bound[0],'postgres',DATABASE) as snapshot:after=B.fingerprint(snapshot)
    require(before==restored==after,'FEED_RESTORE_FINGERPRINT_MISMATCH')
    require(host.db.binding(host.reader.read())==bound,'FEED_DATABASE_CHANGED')
    host.guard();host.live_database()
    proof=dict(file='backup/app.dump.aesgcm',sha256=hashlib.sha256(envelope).hexdigest(),bytes=len(envelope),
        sourceFingerprint=hashlib.sha256(host.C.canonical(before)).hexdigest(),restoreRehearsed=True,
        restoreContainerRemoved=True,encrypted=True,automaticRestore=False,schemaInstallRehearsed=True)
    host.record('database-backup',proof)
    return proof


def install(host,sql):
    host.guard();require(sql==INSTALL_SQL and not status(host),'FEED_SCHEMA_ALREADY_PRESENT')
    backup(host)
    host.live_database();bound=host.db.binding(host.reader.read())
    host.record('schema-install-claim',dict(retry=False,sqlSha256=hashlib.sha256(sql).hexdigest()))
    require(execute(host.C,bound[0],sql).strip()==b'feed-recommendations-installed','FEED_SCHEMA_RESULT_UNCONFIRMED')
    require(host.db.binding(host.reader.read())==bound,'FEED_DATABASE_CHANGED')
    require(status(host),'FEED_SCHEMA_REQUIRED')
    host.record('schema-verified',dict(tables=3,extensionRetainedOnRuntimeRollback=True,historicalMigrationsRewritten=False))


def prune(host):
    host.lease();require(status(host),'FEED_SCHEMA_REQUIRED')
    before=host.reader.read();bound=host.db.binding(before)
    sql="""BEGIN;
SET LOCAL statement_timeout='45s';SET LOCAL lock_timeout='3s';SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' OR
 (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622' OR
 (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 THEN RAISE EXCEPTION 'FEED_RETENTION_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('content-recommendations-prune-v1',0));
END$$;
WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1)
SELECT json_build_object('pruned',count(*)) FROM expired;
COMMIT;
""".encode()
    result=json.loads(execute(host.C,bound[0],sql))
    require(set(result)=={'pruned'} and type(result['pruned']) is int and result['pruned']>=0,'FEED_RETENTION_RESULT')
    host.lease();require(host.reader.read()==before and host.db.binding(before)==bound,'FEED_DATABASE_CHANGED')
    return result
