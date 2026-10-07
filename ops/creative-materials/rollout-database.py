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
CHECKSUMS=None
PRESENT="SELECT json_build_object('materials',to_regnamespace('creative_material_internal') IS NOT NULL,'receipts',to_regnamespace('content_mutation_receipts') IS NOT NULL);"
VERSION="""SELECT json_build_object(
 'materials',(SELECT json_agg(json_build_object('version',version,'checksum',checksum)) FROM creative_material_internal.schema_version),
 'receipts',(SELECT json_agg(json_build_object('version',version,'checksum',checksum)) FROM content_mutation_receipts.schema_version),
 'guardMatches',(SELECT guard_sha256=encode(sha256(convert_to(pg_get_functiondef('guard_agent_routed_submission()'::regprocedure),'UTF8')),'hex') FROM creative_material_internal.schema_version WHERE version=1),
 'tables',(SELECT count(*)=4 FROM pg_class WHERE oid IN(to_regclass('creative_materials'),to_regclass('platform_ip_materials'),to_regclass('creative_material_previews'),to_regclass('content_mutation_receipts.receipts')) AND relkind='r' AND relrowsecurity),
 'receiptGuard',(SELECT count(*)=1 FROM pg_trigger WHERE tgrelid='content_mutation_receipts.receipts'::regclass AND NOT tgisinternal AND tgname='receipt_guard' AND tgenabled='O'));
"""


def require(ok,code='MATERIALS_DATABASE_REFUSED'):
    if ok is not True:raise ValueError(code)


def query(host,sql):
    host.db.allowed[sql]='json'
    return host.db.database(sql)


def status(host):
    host.live_review()
    value=query(host,PRESENT)
    require(value in ({'materials':False,'receipts':False},{'materials':True,'receipts':True}), 'MATERIALS_PARTIAL_SCHEMA')
    if value['materials']:
        expected={k:[dict(version=1,checksum=CHECKSUMS[k])] for k in ['materials','receipts']}
        require(query(host,VERSION)==dict(**expected,guardMatches=True,tables=True,receiptGuard=True),'MATERIALS_SCHEMA_CHANGED')
    return value['materials']


def fingerprint(snapshot):
    tables=json.loads(snapshot.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname NOT IN('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%';"))
    require(0<len(tables)<=500 and all(len(t)==2 and all(re.fullmatch('[a-z_][a-z0-9_]*',n) for n in t) for t in tables),'MATERIALS_BACKUP_TABLE_SET_INVALID')
    parts=[]
    for schema,table in tables:
        parts.append("SELECT '"+schema+"."+table+"' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM "+schema+'."'+table+'" r) rows')
    rows=json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM ("+' UNION ALL '.join(parts)+') t;'))
    return dict(tables=len(rows),rows=sum(r['n'] for r in rows),sha256=hashlib.sha256(B.canonical(rows)).hexdigest())


def backup(host):
    host.guard();host.live_database()
    bound=host.db.binding(host.reader.read())
    require(B is not None and B.SOURCES['app'][3]==bound[1],'MATERIALS_BACKUP_IMAGE_CHANGED')
    run=uuid.uuid4().hex;folder=host.folder/'backup';folder.mkdir(mode=0o700)
    host.C.fsync_directory(host.folder)
    key=os.urandom(32)
    aad=host.C.canonical(dict(format='ido-materials-backup-v1',deployment=ID,run=run,scope=host.intent['scope']))
    sealed_key=B.command(['/usr/bin/systemd-creds','encrypt','--with-key=host','--name=materials-backup-key','-','-'],key,limit=16384)
    host.C.write_new(folder/'key.credential',sealed_key,0o400)
    recovered=B.command(['/usr/bin/systemd-creds','decrypt','--name=materials-backup-key','-','-'],host.C.read(folder/'key.credential',mode=0o400),limit=64)
    require(recovered==key,'MATERIALS_BACKUP_KEY_UNCONFIRMED')
    with B.Snapshot(bound[0],'postgres',DATABASE) as snapshot:
        size=int(snapshot.query('SELECT pg_database_size(current_database());'))
        require(0<size<=B.LIMIT,'MATERIALS_BACKUP_SIZE_REVIEW_REQUIRED')
        disk=os.statvfs(folder)
        require(disk.f_bavail*disk.f_frsize>=size*2+512*1024**2,'MATERIALS_BACKUP_SPACE_REQUIRED')
        exported=snapshot.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+',exported) is not None)
        before=B.fingerprint(snapshot)
        dump=B.command(B.DOCKER+['exec',bound[0],'pg_dump','--no-password','-U','postgres','-d',DATABASE,'--format=custom','--snapshot='+exported])
    envelope=B.encrypt(dump,key,aad);del dump
    host.C.write_new(folder/'app.dump.aesgcm',envelope,0o400)
    host.C.write_new(folder/'scope.json',aad,0o400)
    host.guard();host.live_database()
    require(host.db.binding(host.reader.read())==bound,'MATERIALS_DATABASE_CHANGED')
    restored=B.restore(host.C.read(folder/'app.dump.aesgcm',B.LIMIT+28,mode=0o400),recovered,aad,'app',run,folder)
    require(not B.command(B.DOCKER+['container','ls','-aq','--filter','name=^/ido-management-restore-'+run+'-app$'],limit=4096).strip(),'MATERIALS_RESTORE_CLEANUP_REQUIRED')
    with B.Snapshot(bound[0],'postgres',DATABASE) as snapshot:after=B.fingerprint(snapshot)
    require(before==restored==after,'MATERIALS_RESTORE_FINGERPRINT_MISMATCH')
    require(host.db.binding(host.reader.read())==bound,'MATERIALS_DATABASE_CHANGED')
    host.guard();host.live_database()
    proof=dict(file='backup/app.dump.aesgcm',sha256=hashlib.sha256(envelope).hexdigest(),bytes=len(envelope),
        sourceFingerprint=hashlib.sha256(host.C.canonical(before)).hexdigest(),restoreRehearsed=True,
        restoreContainerRemoved=True,encrypted=True,automaticRestore=False)
    host.record('database-backup',proof)
    return proof


def install(host,sql):
    host.guard();require(not status(host),'MATERIALS_SCHEMA_ALREADY_PRESENT')
    backup(host)
    host.live_database()
    bound=host.db.binding(host.reader.read())
    host.record('schema-install-claim',dict(checksums=CHECKSUMS,retry=False,sqlSha256=hashlib.sha256(sql).hexdigest()))
    result=host.C.docker(['exec','-i','--user','postgres',bound[0],'psql','-X','--no-password',
        '-h','/var/run/postgresql','-U','postgres','-d',DATABASE,'-qAt','-v','ON_ERROR_STOP=1'],sql,timeout=60,limit=8192)
    require(result.strip()==b'publication-materials-installed','MATERIALS_SCHEMA_RESULT_UNCONFIRMED')
    require(host.db.binding(host.reader.read())==bound,'MATERIALS_DATABASE_CHANGED')
    require(status(host),'MATERIALS_SCHEMA_REQUIRED')
    host.record('schema-verified',dict(checksums=CHECKSUMS,extensionRetainedOnRuntimeRollback=True,historicalMigrationsRewritten=False))
