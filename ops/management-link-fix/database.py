"""Encrypted backup with isolated restore rehearsal (no schema change) and the existing
recommendation-session retention prune. No credential read, production restore or arbitrary SQL.
"""
import hashlib
import json
import os
import re
import uuid

ID = '34bcd68236c945dcaa6c181b1d505867'
DATABASE = 'ido_mobile_candidate_' + ID
B = None         # management/backup-rehearsal.py, loaded by the sealed entry.
EXPECTED = None  # feed-recommendations schema-catalog.json
CATALOG = None   # feed-recommendations catalog.sql
PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('content_recommendation_sessions','content_recommendation_items','content_recommendation_dismissals');"


def require(ok, code='MANAGEMENT_LINK_DATABASE_REFUSED'):
    if ok is not True: raise ValueError(code)


def query(host, sql):
    host.db.allowed[sql] = 'json'
    return host.db.database(sql)


def status(host):
    """The live recommendation schema must be present and exact; this release never changes it."""
    host.live_review()
    value = query(host, PRESENT)
    require(value in ({'count': 0}, {'count': 3}), 'MANAGEMENT_LINK_PARTIAL_RECOMMENDATION_SCHEMA')
    if value['count'] == 3: require(query(host, CATALOG) == EXPECTED, 'MANAGEMENT_LINK_RECOMMENDATION_SCHEMA_CHANGED')
    return value['count'] == 3


def execute(C, container, sql, timeout=60):
    return C.docker(['exec', '-i', '--user', 'postgres', container, 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-U', 'postgres', '-d', DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'], sql, timeout=timeout, limit=65536)


def fingerprint(snapshot):
    tables = json.loads(snapshot.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname NOT IN('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%';"))
    require(0 < len(tables) <= 500 and all(len(t) == 2 and all(re.fullmatch('[a-z_][a-z0-9_]*', n) for n in t) for t in tables), 'MANAGEMENT_LINK_BACKUP_TABLE_SET_INVALID')
    parts = []
    for schema, table in tables:
        parts.append("SELECT '"+schema+"."+table+"' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM "+schema+'."'+table+'" r) rows')
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM ("+' UNION ALL '.join(parts)+') t;'))
    return dict(tables=len(rows), rows=sum(r['n'] for r in rows), sha256=hashlib.sha256(B.canonical(rows)).hexdigest())


def backup(host):
    host.guard(); host.live_database()
    bound = host.db.binding(host.reader.read())
    require(B is not None and B.SOURCES['app'][3] == bound[1], 'MANAGEMENT_LINK_BACKUP_IMAGE_CHANGED')
    run = uuid.uuid4().hex; folder = host.folder/'backup'; folder.mkdir(mode=0o700)
    host.C.fsync_directory(host.folder)
    key = os.urandom(32)
    aad = host.C.canonical(dict(format='ido-management-link-backup-v1', deployment=ID, run=run, scope=host.intent['scope']))
    sealed_key = B.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=management-link-backup-key', '-', '-'], key, limit=16384)
    host.C.write_new(folder/'key.credential', sealed_key, 0o400)
    recovered = B.command(['/usr/bin/systemd-creds', 'decrypt', '--name=management-link-backup-key', '-', '-'], host.C.read(folder/'key.credential', mode=0o400), limit=64)
    require(recovered == key, 'MANAGEMENT_LINK_BACKUP_KEY_UNCONFIRMED')
    with B.Snapshot(bound[0], 'postgres', DATABASE) as snapshot:
        size = int(snapshot.query('SELECT pg_database_size(current_database());'))
        require(0 < size <= B.LIMIT, 'MANAGEMENT_LINK_BACKUP_SIZE_REVIEW_REQUIRED')
        disk = os.statvfs(folder)
        require(disk.f_bavail*disk.f_frsize >= size*2+512*1024**2, 'MANAGEMENT_LINK_BACKUP_SPACE_REQUIRED')
        exported = snapshot.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported) is not None)
        before = B.fingerprint(snapshot)
        dump = B.command(B.DOCKER+['exec', bound[0], 'pg_dump', '--no-password', '-U', 'postgres', '-d', DATABASE, '--format=custom', '--snapshot='+exported])
    envelope = B.encrypt(dump, key, aad); del dump
    host.C.write_new(folder/'app.dump.aesgcm', envelope, 0o400)
    host.C.write_new(folder/'scope.json', aad, 0o400)
    host.guard(); host.live_database()
    require(host.db.binding(host.reader.read()) == bound, 'MANAGEMENT_LINK_DATABASE_CHANGED')
    # Restore into a network-less disposable container and compare every table fingerprint; never touches production.
    restored = B.restore(host.C.read(folder/'app.dump.aesgcm', B.LIMIT+28, mode=0o400), recovered, aad, 'app', run, folder)
    require(not B.command(B.DOCKER+['container', 'ls', '-aq', '--filter', 'name=^/ido-management-restore-'+run+'-app$'], limit=4096).strip(), 'MANAGEMENT_LINK_RESTORE_CLEANUP_REQUIRED')
    with B.Snapshot(bound[0], 'postgres', DATABASE) as snapshot: after = B.fingerprint(snapshot)
    require(before == restored == after, 'MANAGEMENT_LINK_RESTORE_FINGERPRINT_MISMATCH')
    require(host.db.binding(host.reader.read()) == bound, 'MANAGEMENT_LINK_DATABASE_CHANGED')
    host.guard(); host.live_database()
    proof = dict(file='backup/app.dump.aesgcm', sha256=hashlib.sha256(envelope).hexdigest(), bytes=len(envelope),
        sourceFingerprint=hashlib.sha256(host.C.canonical(before)).hexdigest(), restoreRehearsed=True,
        restoreContainerRemoved=True, encrypted=True, automaticRestore=False, schemaChanges=0)
    host.record('database-backup', proof)
    return proof


def prune(host):
    host.lease(); require(status(host) is True, 'MANAGEMENT_LINK_RECOMMENDATION_SCHEMA_REQUIRED')
    before = host.reader.read(); bound = host.db.binding(before)
    sql = """BEGIN;
SET LOCAL statement_timeout='45s';SET LOCAL lock_timeout='3s';SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' OR
 (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622' OR
 (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 THEN RAISE EXCEPTION 'MANAGEMENT_LINK_RETENTION_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('content-recommendations-prune-v1',0));
END$$;
WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1)
SELECT json_build_object('pruned',count(*)) FROM expired;
COMMIT;
""".encode()
    result = json.loads(execute(host.C, bound[0], sql))
    require(set(result) == {'pruned'} and type(result['pruned']) is int and result['pruned'] >= 0, 'MANAGEMENT_LINK_RETENTION_RESULT')
    host.lease(); require(host.reader.read() == before and host.db.binding(before) == bound, 'MANAGEMENT_LINK_DATABASE_CHANGED')
    return result
