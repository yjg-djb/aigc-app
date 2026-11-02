"""Read-only diagnosis of the recorded 5b70d963327c installation failure.

No DDL, installer replay, service switch, account worker or business rows.
Private credentials use the existing sealed parser and stdin; raw errors/logs
are discarded after classification. The short-lived network probe is removed.
"""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import types

ID = '34bcd68236c945dcaa6c181b1d505867'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
UNIT = 'ido-account-erasure-switch-5b70d963327c.service'
ENTRY = PRIVATE / 'ido-account-erasure-switch-5b70d963327c/run.py'
JOURNAL = PRIVATE / 'account-erasure-switch-20261102-v1'
ENTRY_SHA = 'f8dc6444cd432b370c75395c910b06d62ae945528293101e1b4faeb89321b1f8'
ENTRY_BYTES = 162069
LOG_PATTERNS = {
    'passwordAuthenticationFailed': b'password authentication failed',
    'hostAuthenticationRejected': b'no pg_hba.conf entry',
    'lockTimeout': b'canceling statement due to lock timeout',
    'statementTimeout': b'canceling statement due to statement timeout',
    'deadlock': b'deadlock detected',
    'permissionDenied': b'permission denied',
    'missingRelation': b'does not exist',
    'existingObject': b'already exists',
    'connectionSlotsExhausted': b'too many clients already',
    'connectionSlotsReserved': b'remaining connection slots',
    'outOfMemory': b'out of memory',
}
PROBE_CODES = {'28P01', '28000', '3D000', '53300', '57P03', '08001', '08006',
               '42501', '57014', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT',
               'SOURCE', 'INPUT', 'IDENTITY', 'READ_ONLY', 'CONNECTION_TIMEOUT',
               'QUERY_TIMEOUT', 'UNKNOWN', 'DEADLINE', 'CLOSE_FAILED'}

PROBE = r"""
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
let client, phase='source', finished=false;
const codes=new Set(['28P01','28000','3D000','53300','57P03','08001','08006','42501','57014','ECONNREFUSED','ECONNRESET','ETIMEDOUT','SOURCE','INPUT','IDENTITY','READ_ONLY','DEADLINE']);
const code=e=>codes.has(String(e?.code))?String(e.code):e?.message==='timeout expired'?'CONNECTION_TIMEOUT':e?.message==='Query read timeout'?'QUERY_TIMEOUT':'UNKNOWN';
const fail=c=>{throw Object.assign(new Error(c),{code:c});};
const finish=(value,rc)=>{if(!finished){finished=true;console.log(JSON.stringify(value));process.exitCode=rc;}};
const deadline=setTimeout(()=>{finish({status:'connection-probe-refused',phase,code:'DEADLINE'},1);process.exit(1);},20000);
let result,rc=1;
try {
 const source=await readFile('/app/account-erasure-release-source.json');
 if(createHash('sha256').update(source).digest('hex')!=='1896fa9ed4a06c375ec8fe5e8dd99ba1f559dcd308b508557d28fe9e1ecca855')fail('SOURCE');
 phase='input';const chunks=[];let size=0;
 for await(const chunk of process.stdin){size+=chunk.length;if(size>16384)fail('INPUT');chunks.push(chunk);}
 const input=JSON.parse(Buffer.concat(chunks).toString());chunks.length=0;
 if(Object.keys(input).sort().join(',')!=='database,password'||input.database!=='ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'||typeof input.password!=='string'||!/^[a-f0-9]{64}$/.test(input.password))fail('INPUT');
 phase='connect';client=new pg.Client({host:'127.0.0.1',port:5432,user:'postgres',database:input.database,password:input.password,
   application_name:'ido-erasure-install-readonly-diagnosis',connectionTimeoutMillis:5000,query_timeout:5000});
 client.on('error',e=>{result={status:'connection-probe-refused',phase,code:code(e)};rc=1;});
 await client.connect();input.password='';phase='read-only-query';
 await client.query('begin read only');
 await client.query("set local statement_timeout='5s'");
 const v=(await client.query("select current_database() db,current_user role,current_setting('transaction_read_only') ro,(select system_identifier::text from pg_control_system()) sys,(select oid::text from pg_database where datname=current_database()) oid")).rows[0];
 if(v.db!==input.database||v.role!=='postgres'||v.sys!=='7683155203019587622'||v.oid!=='16384')fail('IDENTITY');
 if(v.ro!=='on')fail('READ_ONLY');
 await client.query('rollback');
 result={status:'connection-probe-passed',readOnly:true,identityMatched:true};rc=0;
} catch(e){result={status:'connection-probe-refused',phase,code:code(e)};rc=1;}
finally {
 if(client){try{await client.end();}catch{result={status:'connection-probe-refused',phase:'close',code:'CLOSE_FAILED'};rc=1;}}
 clearTimeout(deadline);finish(result,rc);
}
"""


def need(ok, code):
    if not ok: raise ValueError('ERASURE_DIAG_' + code)


def load(name, raw):
    m = types.ModuleType(name)
    exec(compile(raw, '<verified-' + name + '>', 'exec'), m.__dict__)
    return m


def entry():
    for path in (ENTRY.parent, *ENTRY.parent.parents):
        m = path.lstat()
        need(stat.S_ISDIR(m.st_mode) and m.st_uid == 0 and not m.st_mode & 0o022, 'ENTRY_DIRECTORY')
    fd = os.open(ENTRY, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        need(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == 0
             and stat.S_IMODE(before.st_mode) == 0o400 and before.st_size == ENTRY_BYTES, 'ENTRY_FILE')
        with os.fdopen(fd, 'rb', closefd=False) as stream: raw = stream.read(ENTRY_BYTES + 1)
        sig = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        need(sig(before) == sig(os.fstat(fd)) == sig(ENTRY.lstat()), 'ENTRY_CHANGED')
    finally: os.close(fd)
    need(len(raw) == ENTRY_BYTES and hashlib.sha256(raw).hexdigest() == ENTRY_SHA, 'ENTRY_CONTENT')
    return load('switch_entry_definitions_only', raw)


def log_counts(raw):
    # Log text can contain SQL/user data. Only fixed category counts leave memory.
    lowered = raw.lower()
    return {key: lowered.count(pattern) for key, pattern in LOG_PATTERNS.items()}


def probe_result(raw, rc):
    need(len(raw) <= 4096, 'PROBE_OUTPUT_LIMIT')
    v = json.loads(raw)
    if rc == 0:
        need(v == dict(status='connection-probe-passed', readOnly=True, identityMatched=True), 'PROBE_SUCCESS_SHAPE')
    else:
        need(type(v) is dict and set(v) == {'status', 'phase', 'code'} and v['status'] == 'connection-probe-refused'
             and v['phase'] in ('source', 'input', 'connect', 'read-only-query', 'close') and v['code'] in PROBE_CODES, 'PROBE_FAILURE_SHAPE')
    return v


def connect_probe(C, E, db_id):
    """Capture this one known probe's result without changing other command handling."""
    original = C.command
    outcome = {}
    class ProbeRefused(Exception): pass
    def capture(args, raw=None, timeout=60, limit=65536):
        if args[:1] != ['/usr/bin/docker'] or args[5:7] != ['run', '--rm']:
            return original(args, raw, timeout, limit)
        need(args[-3:] == ['--input-type=module', '-e', PROBE], 'PROBE_COMMAND')
        try: p = subprocess.run(args, input=raw, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=C.ENV, timeout=timeout)
        except subprocess.TimeoutExpired:
            outcome.update(status='connection-probe-incomplete', code='TRANSPORT_TIMEOUT')
            raise ProbeRefused() from None
        outcome.update(probe_result(p.stdout, p.returncode))
        if p.returncode: raise ProbeRefused()
        return p.stdout
    password = E.database_password(C)
    frame = json.dumps(dict(database=E.DB_NAME, password=password.decode('ascii'))).encode()
    try:
        C.command = capture
        C.transient(['run', '--rm', '-i', '--pull=never', '--network=container:' + db_id,
            '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user=1000:1000',
            '--memory=256m', '--pids-limit=64', '--log-driver=none', '--workdir=/app',
            '--label', 'io.ido.ai-maintenance-execution=' + ID, '--entrypoint=node', E.D.IMAGE,
            '--input-type=module', '-e', PROBE], E.D.IMAGE, frame, timeout=30, limit=4096)
    except ProbeRefused:
        # The probe's negative result is explicit; no install or retry follows it.
        need(bool(outcome), 'PROBE_MISSING_FAILURE')
    finally:
        C.command = original
        password[:] = b'\0' * len(password)
        del frame
    return outcome


def main():
    need(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'HOST')
    R = entry(); value, files = R.payload()
    C = load('common', files['deployment-common.py']); C.target()
    E = load('database_install', files['database-install.py'])
    E.D = load('derive', files['derive-runtime.py'])
    E.CREDS = load('credentials', files['runtime-credentials.py'])
    unit = dict(line.split('=', 1) for line in C.command(['/usr/bin/systemctl', 'show', UNIT, '--no-pager',
        '--property=ActiveState,SubState,MainPID,ControlPID,ExecMainStatus']).decode().splitlines())
    need(unit == dict(ActiveState='failed', SubState='failed', MainPID='0', ControlPID='0', ExecMainStatus='2'), 'SWITCH_NOT_FINISHED')
    def read(name): return json.loads(C.read(JOURNAL / (name + '.json'), mode=0o400))
    recovered = read('recovered-old')
    need(recovered.get('runtime') == 'before' and recovered.get('manifestSha256') == E.D.PARENT
         and recovered.get('admissionOpen') is True and recovered.get('erasureWorkerStarted') is False, 'RECOVERY_UNCONFIRMED')
    need(not (JOURNAL/'recovery-required.json').exists() and not (JOURNAL/'complete.json').exists(), 'JOURNAL_CHANGED')
    claim = read('erasure-install-claim')
    need(claim.get('restoreRehearsed') is True and claim.get('sourceCommit') == E.D.IMAGE_SOURCE, 'INSTALL_CLAIM')
    read('failure')
    start = (JOURNAL/'erasure-install-claim.json').stat().st_mtime - 2
    end = (JOURNAL/'failure.json').stat().st_mtime + 2
    need(0 <= end - start <= 600, 'FAILURE_TIME_RANGE')
    db = E.container(C, 'app-db', E.DB_IMAGE)
    api = E.container(C, 'api', E.D.OLD_IMAGE)
    identity = E.identity(C, db['Id'])
    if identity['installed']:
        closed = E.query(C, db['Id'], E.CLOSED)
    else: closed = None
    live = E.query(C, db['Id'], "select json_build_object('waitingLocks',(select count(*) from pg_locks where not granted),'blockingTransactions',(select count(*) from pg_stat_activity where datname=current_database() and cardinality(pg_blocking_pids(pid))>0),'loopbackListening',current_setting('listen_addresses') in('*','0.0.0.0','127.0.0.1','localhost'),'loggingCollector',current_setting('logging_collector'),'logDestination',current_setting('log_destination'));")
    # Time-bounded logs from the database bound to this deployment; no raw lines output.
    ts = lambda t: datetime.datetime.fromtimestamp(t, datetime.timezone.utc).isoformat()
    try:
        p = subprocess.run(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', 'logs', '--timestamps',
            '--since', ts(start), '--until', ts(end), '--tail', '600', db['Id']],
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=C.ENV, timeout=10)
        raw_logs = p.stdout + p.stderr
        logs = dict(available=p.returncode == 0, returnedLines=raw_logs.count(b'\n'),
            failureWindowSeconds=round(end-start, 1), timeCorrelationOnly=True,
            possiblyTruncated=raw_logs.count(b'\n') >= 600,
            categories=log_counts(raw_logs) if p.returncode == 0 else {})
        del raw_logs
    except subprocess.TimeoutExpired: logs = dict(available=False, code='LOG_READ_TIMEOUT')
    connection = connect_probe(C, E, db['Id'])
    need(E.container(C, 'app-db', E.DB_IMAGE)['Id'] == db['Id'] and
         E.container(C, 'api', E.D.OLD_IMAGE)['Id'] == api['Id'], 'BINDING_CHANGED')
    print(json.dumps(dict(status='erasure-install-failure-observed', historicalLogs=logs,
        currentConnection=connection, schemaPresent=identity['installed'], erasureRolesPresent=identity['roles'],
        schemaClosedState=closed, currentDatabaseMetadata=live, oldApiStillRunning=True,
        failedSwitchStopped=True, databaseWrites=0, servicesChanged=False, erasureWorkerStarted=False,
        rawLogsEmitted=False, rawDatabaseRowsEmitted=False, automaticRetry=False, readyToRetry=False), indent=2, sort_keys=True))


if __name__ == '__main__':
    try: main()
    except Exception as error:
        code = str(error)
        if not re.fullmatch(r'(?:ERASURE_DIAG|ERASURE_DEPLOY|AI_DEPLOY)_[A-Z0-9_]{1,100}', code): code = 'DIAGNOSTIC_INCOMPLETE'
        print(json.dumps(dict(status='erasure-install-diagnosis-incomplete', code=code,
            automaticRetry=False, readyToRetry=False, databaseWrites=0, servicesChanged=False)))
        raise SystemExit(1) from None
