"""Read-only diagnosis of the v2 MAINLINE_RESTORE_FINGERPRINT_MISMATCH (2026-11-02).

The failed assertion was `before == restored == after` and did not say which side
differed. This repeats the same online procedure with per-table and per-column
results instead of one aggregate digest:

1. one REPEATABLE READ snapshot of the live database: per-table/per-column digests,
   then pg_dump --snapshot of exactly that snapshot;
2. pg_restore into a network-less disposable container of the same image, with the
   same password-free NOLOGIN roles the v2 prepare hook creates; same digests;
3. after WAIT seconds, a new live snapshot plus pg_stat_user_tables deltas.

So "live S vs clone" isolates backup/restore fidelity (or serialization drift) and
"live S vs live later" isolates concurrent writers. Production is only read; the
APP stays open. Output is table/column/type names and counts only: no row values,
no row digests, no credentials. The dump streams container to container and is
never written to the host. The disposable container is removed in all cases.
"""
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import threading
import time
import uuid

ID = '34bcd68236c945dcaa6c181b1d505867'
DATABASE = 'ido_mobile_candidate_' + ID
SOURCE = 'ido-mobile-candidate-v1-' + ID + '-app-db'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
UNITS = ('ido-account-erasure-switch-80a35e2870ee.service', 'ido-account-erasure-switch-5b70d963327c.service')
JOURNALS = ('account-erasure-switch-20261102-v2', 'account-erasure-switch-20261102-v1')
DOCKER = ['docker', '--host', 'unix:///var/run/docker.sock']
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
LABEL = 'io.ido.erasure-restore-diagnosis'
WAIT = 240
SIZE_LIMIT = 320 * 1024 * 1024
LIST_LIMIT = 60
HOST = 'ido-staging-app-01'
SETTINGS = ('TimeZone', 'DateStyle', 'IntervalStyle', 'extra_float_digits', 'bytea_output',
            'server_version_num', 'server_encoding', 'standard_conforming_strings')
ROLES = ("select replace(json_build_object('roles',(select coalesce(json_agg(json_build_object('name',rolname,'super',rolsuper,"
         "'inherit',rolinherit,'createdb',rolcreatedb,'createrole',rolcreaterole,'replication',rolreplication,'bypassrls',rolbypassrls) "
         "order by rolname),'[]') from pg_roles where rolname<>'postgres' and left(rolname,3)<>'pg_'),'members',(select "
         "coalesce(json_agg(json_build_array(pg_get_userbyid(roleid),pg_get_userbyid(member),admin_option,inherit_option,set_option) "
         "order by roleid,member),'[]') from pg_auth_members where left(pg_get_userbyid(member),3)<>'pg_' or "
         "left(pg_get_userbyid(roleid),3)<>'pg_'))::text,chr(10),'');")
ERASURE = ("select json_build_object('schemaHead',(select max(id) from public.app_schema_migrations),'erasureSchema',"
           "to_regnamespace('account_erasure') is not null,'erasureRoles',exists(select 1 from pg_roles where rolname like "
           "'ido_account_%erasure%' or rolname in('ido_account_proof_retention_worker','ido_account_case_retention_worker',"
           "'ido_account_operational_retention_worker')));")
TABLES = ("select replace(coalesce(json_agg(json_build_array(n.nspname,c.relname,(select json_agg(json_build_array(a.attname,"
          "format_type(a.atttypid,a.atttypmod)) order by a.attnum) from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and "
          "not a.attisdropped)) order by n.nspname,c.relname),'[]')::text,chr(10),'') from pg_class c join pg_namespace n on "
          "n.oid=c.relnamespace where c.relkind in('r','p') and n.nspname not in('pg_catalog','information_schema') and "
          "n.nspname not like 'pg_toast%' and n.nspname not like 'pg_temp_%';")
STATS = ("select replace(coalesce(json_agg(json_build_array(schemaname||'.'||relname,n_tup_ins,n_tup_upd,n_tup_del) order by "
         "schemaname,relname),'[]')::text,chr(10),'') from pg_stat_user_tables;")
ACTIVITY = ("select replace(coalesce(json_agg(x),'[]')::text,chr(10),'') from (select coalesce(usename,'') usename,"
            "coalesce(application_name,'') app,coalesce(state,'') state,count(*) n,max(extract(epoch from now()-xact_start))::int "
            "longest_xact_s from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid() group by 1,2,3 "
            "order by 1,2,3) x;")


class Diagnosis(Exception):
    pass


def need(ok, code):
    if not ok:
        raise Diagnosis(code)


def quote(name):
    return '"' + name.replace('"', '""') + '"'


def run(args, data=None, timeout=60, limit=1024 * 1024):
    try:
        result = subprocess.run(args, input=data, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=ENV, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise Diagnosis('COMMAND_TIMEOUT') from None
    need(result.returncode == 0, 'COMMAND_FAILED')
    need(len(result.stdout) <= limit, 'COMMAND_OUTPUT_LIMIT')
    return result.stdout


def redact(text):
    """Keep the shape of a PostgreSQL/pg_restore error, never quoted values or COPY line contents."""
    text = re.sub(r"'(?:[^']|'')*'", "'?'", text)
    text = re.sub(r'(line|column|row) \d+.*', r'\1 ?', text)
    return text[:240]


class Session:
    """One psql session; each query returns exactly one line (json_agg newlines are stripped in SQL)."""
    def __init__(self, container, read_only=True):
        self.process = subprocess.Popen(DOCKER + ['exec', '-i', container, 'psql', '-X', '--no-password', '-U', 'postgres',
            '-d', DATABASE, '-qAt', '-v', 'ON_ERROR_STOP=1'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, env=ENV, bufsize=0)
        if read_only:
            self.query("begin isolation level repeatable read read only;set local statement_timeout='60s';"
                       "set local idle_in_transaction_session_timeout='600s';select 1;")

    def query(self, sql, timeout=90):
        self.process.stdin.write((sql + '\n').encode())
        box = {}
        reader = threading.Thread(target=lambda: box.setdefault('line', self.process.stdout.readline()), daemon=True)
        reader.start()
        reader.join(timeout)
        if reader.is_alive():
            self.process.kill()
            raise Diagnosis('SQL_TIMEOUT')
        line = box.get('line', b'')
        need(line.endswith(b'\n'), 'SQL_FAILED')
        return line.decode().rstrip('\n')

    def json(self, sql):
        return json.loads(self.query(sql))

    def close(self):
        try:
            self.process.stdin.close()  # EOF rolls back the read-only transaction.
            self.process.wait(timeout=10)
        except (OSError, subprocess.TimeoutExpired):
            self.process.kill()
            self.process.wait(timeout=10)
        self.process.stdout.close()


def settings(session):
    return session.json("select json_build_object(" + ','.join("'" + name + "',current_setting('" + name + "',true)" for name in SETTINGS)
                        + ",'collate',(select datcollate from pg_database where datname=current_database()),'ctype',"
                        "(select datctype from pg_database where datname=current_database()));")


def database_settings(session):
    """Names (and values of the serialization-relevant keys) of ALTER DATABASE/ROLE SET entries; pg_dump does not carry them."""
    rows = session.json("select replace(coalesce(json_agg(json_build_array(setdatabase<>0,setrole<>0,setconfig)),'[]')::text,"
                        "chr(10),'') from pg_db_role_setting where setdatabase in(0,(select oid from pg_database where "
                        "datname=current_database()));")
    shown = []
    for database_level, role_level, config in rows:
        for item in config or []:
            key, _, value = item.partition('=')
            shown.append(dict(database=database_level, role=role_level, key=key,
                              value=value if key.lower() in {s.lower() for s in SETTINGS} else None))
    return shown


def digests(session, tables):
    """Per table: row count, whole-row digest and one digest per column (to_json, i.e. the same serializer as row_to_json)."""
    result = {}
    for schema, table, columns in tables:
        name = schema + '.' + table
        hashed = ["encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h"]
        outer = ["'n',count(*)", "'h',encode(sha256(convert_to(coalesce(string_agg(h,'' order by h),''),'UTF8')),'hex')"]
        for index, (column, _type) in enumerate(columns or []):
            hashed.append("md5(coalesce(to_json(r." + quote(column) + ")::text,'<null>')) c" + str(index))
            outer.append("'" + str(index) + "',md5(coalesce(string_agg(c" + str(index) + ",'' order by c" + str(index) + "),''))")
        # json_build_object takes at most 100 arguments; nest per 40 columns.
        chunks = [outer[i:i + 40] for i in range(0, len(outer), 40)]
        select = ' || '.join("jsonb_build_object(" + ','.join(chunk) + ')' for chunk in chunks)
        value = session.json("select (" + select + ")::text from (select " + ','.join(hashed) + " from " + quote(schema) + '.'
                             + quote(table) + " r) x;")
        result[name] = dict(n=value['n'], h=value['h'], columns={c: value[str(i)] for i, (c, _t) in enumerate(columns or [])},
                            types={c: t for c, t in (columns or [])})
    return result


def compare(left, right):
    only_left = sorted(set(left) - set(right))
    only_right = sorted(set(right) - set(left))
    differing = []
    for name in sorted(set(left) & set(right)):
        a, b = left[name], right[name]
        if a['h'] == b['h'] and a['n'] == b['n']:
            continue
        columns = [dict(column=c, type=a['types'].get(c)) for c in a['columns'] if a['columns'][c] != b['columns'].get(c)]
        differing.append(dict(table=name, rows=[a['n'], b['n']], columns=columns[:12]))
    return dict(sameTables=len(set(left) & set(right)) - len(differing), differing=differing[:LIST_LIMIT],
                differingCount=len(differing), onlyFirst=only_left[:LIST_LIMIT], onlySecond=only_right[:LIST_LIMIT])


def role_sql(value):
    """Same NOLOGIN reconstruction as database-install.role_sql (the v2 prepare hook)."""
    need(type(value) is dict and set(value) == {'roles', 'members'}, 'ROLE_SHAPE')
    lines, seen = [], set()
    for role in value['roles']:
        need(re.fullmatch('[A-Za-z_][A-Za-z0-9_]{0,62}', role['name']) is not None, 'ROLE_NAME')
        seen.add(role['name'])
        flags = [('' if role[k] else 'NO') + flag for k, flag in (('super', 'SUPERUSER'), ('inherit', 'INHERIT'),
                 ('createdb', 'CREATEDB'), ('createrole', 'CREATEROLE'), ('replication', 'REPLICATION'), ('bypassrls', 'BYPASSRLS'))]
        lines.append('create role ' + quote(role['name']) + ' nologin ' + ' '.join(flags) + ';')
    for granted, member, admin, inherit, settable in value['members']:
        need(granted in seen or granted.startswith('pg_'), 'MEMBERSHIP_ROLE')
        need(member in seen or member == 'postgres' or member.startswith('pg_'), 'MEMBERSHIP_MEMBER')
        lines.append('grant ' + quote(granted) + ' to ' + quote(member) + ' with admin ' + str(admin).lower() + ', inherit '
                     + str(inherit).lower() + ', set ' + str(settable).lower() + ';')
    return ('\n'.join(lines) + '\n').encode()


def inspect(name):
    value = json.loads(run(DOCKER + ['inspect', name], limit=256 * 1024))
    need(len(value) == 1, 'INSPECT')
    return value[0]


def stats_delta(first, second):
    before = {name: (ins, upd, dele) for name, ins, upd, dele in first}
    changed = []
    for name, ins, upd, dele in second:
        old = before.get(name, (0, 0, 0))
        delta = [ins - old[0], upd - old[1], dele - old[2]]
        if any(delta):
            changed.append(dict(table=name, inserted=delta[0], updated=delta[1], deleted=delta[2]))
    return changed[:LIST_LIMIT]


def journals():
    found = {}
    for unit in UNITS:
        out = run(['/usr/bin/systemctl', 'show', unit, '--no-pager', '--property=ActiveState,SubState,ExecMainStatus'], timeout=15)
        found[unit] = dict(line.split('=', 1) for line in out.decode().splitlines() if '=' in line)
    for folder in JOURNALS:
        path = PRIVATE / folder
        if not path.is_dir():
            found[folder] = None
            continue
        entries = {}
        for item in sorted(path.iterdir()):
            if item.is_dir() and not item.is_symlink():
                entries[item.name + '/'] = sorted(child.name for child in item.iterdir())
            else:
                entries[item.name] = item.lstat().st_size
        failure = path / 'failure.json'
        found[folder] = dict(files=entries, failure=json.loads(failure.read_bytes()) if failure.is_file() else None)
    return found


def wait_ready(name):
    deadline = time.monotonic() + 60
    while True:
        probe = subprocess.run(DOCKER + ['exec', name, 'pg_isready', '-U', 'postgres', '-d', DATABASE],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, env=ENV)
        settled = subprocess.run(DOCKER + ['exec', name, '/bin/sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10, env=ENV)
        if probe.returncode == 0 and settled.returncode == 0:
            return
        need(time.monotonic() < deadline, 'CLONE_START_TIMEOUT')
        time.sleep(0.5)


def stream_restore(snapshot_id, clone):
    dump = subprocess.Popen(DOCKER + ['exec', SOURCE, 'pg_dump', '--no-password', '-U', 'postgres', '-d', DATABASE,
        '--format=custom', '--snapshot=' + snapshot_id], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=ENV)
    restore = subprocess.Popen(DOCKER + ['exec', '-i', clone, 'pg_restore', '--no-password', '--exit-on-error',
        '--single-transaction', '-U', 'postgres', '-d', DATABASE], stdin=dump.stdout, stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE, env=ENV)
    dump.stdout.close()
    try:
        restore_error = restore.communicate(timeout=600)[1]
        dump_error = dump.communicate(timeout=60)[1]
    except subprocess.TimeoutExpired:
        dump.kill()
        restore.kill()
        raise Diagnosis('DUMP_RESTORE_TIMEOUT') from None
    if dump.returncode or restore.returncode:
        lines = [redact(line) for line in (dump_error + restore_error).decode(errors='replace').splitlines() if 'error' in line.lower()]
        return dict(ok=False, dumpExit=dump.returncode, restoreExit=restore.returncode, errors=lines[:6])
    return dict(ok=True)


def main(checks=True):
    report = dict(status='erasure-restore-diagnosis', productionWrites=0, appAdmissionChanged=False)
    if checks:
        need(os.geteuid() == 0 and socket.gethostname().split('.')[0] == HOST, 'WRONG_HOST')
        report['attempts'] = journals()
    source = inspect(SOURCE)
    need(source['State']['Running'] is True, 'SOURCE_NOT_RUNNING')
    image = source['Image']
    run_id = uuid.uuid4().hex
    clone = 'ido-erasure-restore-diagnosis-' + run_id
    plain = Session(SOURCE, read_only=False)
    try:
        plain.query("set statement_timeout='60s';select 1;")
        report['erasure'] = plain.json(ERASURE)
        report['activity'] = plain.json(ACTIVITY)
        roles = plain.json(ROLES)
        stats_first = plain.json(STATS)
    finally:
        plain.close()
    report['roles'] = dict(count=len(roles['roles']), memberships=len(roles['members']))
    stamp_first = time.monotonic()
    live = Session(SOURCE)
    created = False
    try:
        size = int(live.query('select pg_database_size(current_database());'))
        report['databaseBytes'] = size
        need(size <= SIZE_LIMIT, 'DATABASE_TOO_LARGE_FOR_DIAGNOSIS')
        report['liveSettings'] = settings(live)
        report['liveDatabaseSettings'] = database_settings(live)
        snapshot_id = live.query('select pg_export_snapshot();')
        need(re.fullmatch('[0-9A-F]+-[0-9A-F]+-[0-9]+', snapshot_id) is not None, 'SNAPSHOT_ID')
        tables = live.json(TABLES)
        need(0 < len(tables) <= 500, 'TABLE_SET')
        report['tables'] = len(tables)
        live_first = digests(live, tables)
        run(DOCKER + ['create', '--name', clone, '--label', LABEL + '=' + run_id, '--network', 'none', '--restart', 'no',
            '--log-driver', 'none', '--memory', '768m', '--pids-limit', '128', '--security-opt', 'no-new-privileges',
            '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,size=512m', '--tmpfs', '/var/run/postgresql:rw,nosuid,nodev,size=16m',
            '--tmpfs', '/tmp:rw,nosuid,nodev,size=32m', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_USER=postgres',
            '-e', 'POSTGRES_DB=' + DATABASE, '-e', 'PGDATA=/var/lib/postgresql/data/pgdata', image, 'postgres', '-c',
            'listen_addresses='], limit=4096)
        created = True
        run(DOCKER + ['start', clone], limit=4096)
        wait_ready(clone)
        run(DOCKER + ['exec', '-i', clone, 'psql', '-X', '--no-password', '-U', 'postgres', '-d', DATABASE, '-qAt', '-v',
            'ON_ERROR_STOP=1'], role_sql(roles), timeout=60)
        report['restore'] = stream_restore(snapshot_id, clone)
    finally:
        live.close()
    try:
        if report['restore']['ok']:
            restored = Session(clone)
            try:
                report['cloneSettings'] = settings(restored)
                clone_tables = restored.json(TABLES)
                report['schemaShapeEqual'] = clone_tables == tables
                clone_digests = digests(restored, clone_tables)
            finally:
                restored.close()
            report['liveSnapshotVsRestored'] = compare(live_first, clone_digests)
    finally:
        if created:
            need(inspect(clone)['Config']['Labels'].get(LABEL) == run_id, 'CLONE_OWNERSHIP')
            run(DOCKER + ['rm', '-f', clone], limit=4096)
            report['cloneRemoved'] = not run(DOCKER + ['container', 'ls', '-aq', '--filter', 'name=^/' + clone + '$'],
                                            limit=4096).strip()
    time.sleep(max(0, WAIT - (time.monotonic() - stamp_first)))
    later = Session(SOURCE)
    try:
        live_second = digests(later, later.json(TABLES))
    finally:
        later.close()
    plain = Session(SOURCE, read_only=False)
    try:
        plain.query("set statement_timeout='60s';select 1;")
        stats_second = plain.json(STATS)
    finally:
        plain.close()
    report['secondsBetweenLiveSnapshots'] = int(time.monotonic() - stamp_first)
    report['liveSnapshotVsLiveLater'] = compare(live_first, live_second)
    report['writeCountersDuringWindow'] = stats_delta(stats_first, stats_second)
    return report


if __name__ == '__main__':
    try:
        # One compact line per section keeps the result readable in a screenshot.
        for key, value in main().items():
            print(key + ': ' + json.dumps(value, ensure_ascii=False, separators=(',', ':')))
    except Diagnosis as error:
        print(json.dumps(dict(status='erasure-restore-diagnosis-stopped', code=str(error)), ensure_ascii=False))
        raise SystemExit(2)
