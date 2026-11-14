"""Encrypted backup with isolated restore rehearsal, the bound crowdfunding side-table install (five tables, rehearsed in
the restore container and checked against their exact catalog before the production install), the checks that the
live viewing-history and recommendation tables are unchanged, and the daily retention prune of recommendation
sessions (30 days) and viewing history (90 days). No credential read, production restore, migration-ledger change
or arbitrary SQL.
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
VH_INSTALL = None   # viewing-history-install.sql (bytes)
VH_CATALOG = None   # viewing-history-catalog.sql
VH_EXPECTED = None  # viewing-history-catalog.json
VH_RESULT = b'viewing-history-installed'
VH_PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='viewing_history';"
CF_INSTALL = None   # crowdfunding-install.sql (bytes)
CF_CATALOG = None   # crowdfunding-catalog.sql
CF_EXPECTED = None  # crowdfunding-catalog.json
CF_RESULT = b'crowdfunding-installed'
CF_PRESENT = "SELECT json_build_object('count',count(*)) FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('community_settings','community_settings_events','crowdfunding_campaigns','crowdfunding_events','crowdfunding_reservations');"


def require(ok, code='MAINLINE_DATABASE_REFUSED'):
    if ok is not True: raise ValueError(code)


def query(host, sql):
    host.db.allowed[sql] = 'json'
    return host.db.database(sql)


def status(host):
    """The live recommendation schema must be present and exact; this release never changes it."""
    host.live_review()
    value = query(host, PRESENT)
    require(value in ({'count': 0}, {'count': 3}), 'MAINLINE_PARTIAL_RECOMMENDATION_SCHEMA')
    if value['count'] == 3: require(query(host, CATALOG) == EXPECTED, 'MAINLINE_RECOMMENDATION_SCHEMA_CHANGED')
    return value['count'] == 3


def viewing_status(host):
    """False before the install; afterwards the one table must match its exact catalog."""
    host.live_review()
    value = query(host, VH_PRESENT)
    require(value in ({'count': 0}, {'count': 1}), 'MAINLINE_VIEWING_HISTORY_PARTIAL')
    if value['count'] == 1: require(query(host, VH_CATALOG) == VH_EXPECTED, 'MAINLINE_VIEWING_HISTORY_SCHEMA_CHANGED')
    return value['count'] == 1


def crowdfunding_status(host):
    """False before the install; afterwards all five tables must match their exact catalog (never a partial set)."""
    host.live_review()
    value = query(host, CF_PRESENT)
    require(value in ({'count': 0}, {'count': 5}), 'MAINLINE_CROWDFUNDING_PARTIAL')
    if value['count'] == 5: require(query(host, CF_CATALOG) == CF_EXPECTED, 'MAINLINE_CROWDFUNDING_SCHEMA_CHANGED')
    return value['count'] == 5


def execute(C, container, sql, timeout=60):
    return C.docker(['exec', '-i', '--user', 'postgres', container, 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-U', 'postgres', '-d', DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'], sql, timeout=timeout, limit=65536)


def rehearse_upgrade(container, user, database, restored):
    """Inside the network-less restore container only: install, then compare the exact catalog."""
    require(user == 'postgres' and database == DATABASE, 'MAINLINE_REHEARSAL_SCOPE')
    class Transport:
        @staticmethod
        def docker(args, data=None, **kwargs): return B.command(B.DOCKER + args, data, **kwargs)
    require(execute(Transport, container, CF_INSTALL).strip() == CF_RESULT, 'MAINLINE_REHEARSAL_INSTALL')
    actual = json.loads(execute(Transport, container, ('SET search_path=pg_catalog,public;\n' + CF_CATALOG).encode()))
    require(actual == CF_EXPECTED, 'MAINLINE_REHEARSAL_SCHEMA_CHANGED')
    return restored


def fingerprint(snapshot):
    tables = json.loads(snapshot.query("SELECT coalesce(json_agg(json_build_array(schemaname,tablename) ORDER BY schemaname,tablename),'[]') FROM pg_tables WHERE schemaname NOT IN('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_toast%';"))
    require(0 < len(tables) <= 500 and all(len(t) == 2 and all(re.fullmatch('[a-z_][a-z0-9_]*', n) for n in t) for t in tables), 'MAINLINE_BACKUP_TABLE_SET_INVALID')
    parts = []
    for schema, table in tables:
        parts.append("SELECT '"+schema+"."+table+"' name,count(*) n,encode(sha256(convert_to(coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM (SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h FROM "+schema+'."'+table+'" r) rows')
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name)::text,chr(10),'') FROM ("+' UNION ALL '.join(parts)+') t;'))
    return dict(tables=len(rows), rows=sum(r['n'] for r in rows), sha256=hashlib.sha256(B.canonical(rows)).hexdigest())


def backup(host, upgrade=False):
    host.guard(); host.live_database()
    bound = host.db.binding(host.reader.read())
    require(B is not None and B.SOURCES['app'][3] == bound[1], 'MAINLINE_BACKUP_IMAGE_CHANGED')
    run = uuid.uuid4().hex; folder = host.folder/'backup'; folder.mkdir(mode=0o700)
    host.C.fsync_directory(host.folder)
    key = os.urandom(32)
    aad = host.C.canonical(dict(format='ido-mainline-backup-v1', deployment=ID, run=run, scope=host.intent['scope']))
    sealed_key = B.command(['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=mainline-backup-key', '-', '-'], key, limit=16384)
    host.C.write_new(folder/'key.credential', sealed_key, 0o400)
    recovered = B.command(['/usr/bin/systemd-creds', 'decrypt', '--name=mainline-backup-key', '-', '-'], host.C.read(folder/'key.credential', mode=0o400), limit=64)
    require(recovered == key, 'MAINLINE_BACKUP_KEY_UNCONFIRMED')
    with B.Snapshot(bound[0], 'postgres', DATABASE) as snapshot:
        size = int(snapshot.query('SELECT pg_database_size(current_database());'))
        require(0 < size <= B.LIMIT, 'MAINLINE_BACKUP_SIZE_REVIEW_REQUIRED')
        disk = os.statvfs(folder)
        require(disk.f_bavail*disk.f_frsize >= size*2+512*1024**2, 'MAINLINE_BACKUP_SPACE_REQUIRED')
        exported = snapshot.query('SELECT pg_export_snapshot();')
        require(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', exported) is not None)
        before = B.fingerprint(snapshot)
        dump = B.command(B.DOCKER+['exec', bound[0], 'pg_dump', '--no-password', '-U', 'postgres', '-d', DATABASE, '--format=custom', '--snapshot='+exported])
    envelope = B.encrypt(dump, key, aad); del dump
    host.C.write_new(folder/'app.dump.aesgcm', envelope, 0o400)
    host.C.write_new(folder/'scope.json', aad, 0o400)
    host.guard(); host.live_database()
    require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')
    # Restore into a network-less disposable container and compare every table fingerprint; never touches production.
    sealed = host.C.read(folder/'app.dump.aesgcm', B.LIMIT+28, mode=0o400)
    restored = (B.restore(sealed, recovered, aad, 'app', run, folder, verify_upgrade=rehearse_upgrade) if upgrade
                else B.restore(sealed, recovered, aad, 'app', run, folder))
    require(not B.command(B.DOCKER+['container', 'ls', '-aq', '--filter', 'name=^/ido-management-restore-'+run+'-app$'], limit=4096).strip(), 'MAINLINE_RESTORE_CLEANUP_REQUIRED')
    with B.Snapshot(bound[0], 'postgres', DATABASE) as snapshot: after = B.fingerprint(snapshot)
    require(before == restored == after, 'MAINLINE_RESTORE_FINGERPRINT_MISMATCH')
    require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')
    host.guard(); host.live_database()
    proof = dict(file='backup/app.dump.aesgcm', sha256=hashlib.sha256(envelope).hexdigest(), bytes=len(envelope),
        sourceFingerprint=hashlib.sha256(host.C.canonical(before)).hexdigest(), restoreRehearsed=True,
        restoreContainerRemoved=True, encrypted=True, automaticRestore=False, schemaChanges=0, unifiedSchemaInstallRehearsed=upgrade)
    host.record('database-backup', proof)
    return proof


def install(host):
    """Backup and rehearsal first; then the one bound additive DDL on production while admission is closed."""
    host.guard(); require(crowdfunding_status(host) is False, 'MAINLINE_CROWDFUNDING_ALREADY_PRESENT')
    require(viewing_status(host) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
    proof = backup(host, upgrade=True)
    host.guard(); host.live_database(); bound = host.db.binding(host.reader.read())
    host.record('crowdfunding-install-claim', dict(retry=False, sqlSha256=hashlib.sha256(CF_INSTALL).hexdigest()))
    require(execute(host.C, bound[0], CF_INSTALL).strip() == CF_RESULT, 'MAINLINE_CROWDFUNDING_INSTALL_UNCONFIRMED')
    require(host.db.binding(host.reader.read()) == bound, 'MAINLINE_DATABASE_CHANGED')
    require(crowdfunding_status(host) is True, 'MAINLINE_CROWDFUNDING_REQUIRED')
    host.record('crowdfunding-verified', dict(tables=5, keptOnRuntimeRollback=True, migrationLedgerChanged=False))
    return proof


def prune(host):
    host.lease(); require(status(host) is True, 'MAINLINE_RECOMMENDATION_SCHEMA_REQUIRED')
    require(viewing_status(host) is True, 'MAINLINE_VIEWING_HISTORY_REQUIRED')
    before = host.reader.read(); bound = host.db.binding(before)
    sql = """BEGIN;
SET LOCAL statement_timeout='45s';SET LOCAL lock_timeout='3s';SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' OR
 (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622' OR
 (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 THEN RAISE EXCEPTION 'MAINLINE_RETENTION_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('content-recommendations-prune-v1',0));
END$$;
WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1),
viewed AS (DELETE FROM public.viewing_history WHERE viewed_at<now()-interval '90 days' RETURNING 1)
SELECT json_build_object('pruned',(SELECT count(*) FROM expired),'viewingHistoryPruned',(SELECT count(*) FROM viewed));
COMMIT;
""".encode()
    result = json.loads(execute(host.C, bound[0], sql))
    require(set(result) == {'pruned', 'viewingHistoryPruned'} and all(type(result[k]) is int and result[k] >= 0 for k in result), 'MAINLINE_RETENTION_RESULT')
    host.lease(); require(host.reader.read() == before and host.db.binding(before) == bound, 'MAINLINE_DATABASE_CHANGED')
    return result
