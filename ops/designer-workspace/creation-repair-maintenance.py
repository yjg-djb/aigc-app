"""Fixed successor-image read-only schema verification; no installation or recovery entrypoint."""
import contextlib
import hashlib
import ipaddress
import json
import os
import re
import secrets
import socket
import stat
import subprocess
import sys
import time
import types
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
IMAGE = 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43'
DB_IMAGE = 'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
NETWORK = 'ido-mobile-candidate-v1-' + ID + '-app-data'
DATABASE = 'ido_mobile_candidate_' + ID
SYSTEM, OID = '7683155203019587622', '16384'
CHECKSUM = 'ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32'
READER = Path('/srv/ido-mobile-candidate-v1/restriction-20261003-v1/runtime/linux-credentials.py')
READER_SHA = '124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3'
CIPHER = Path('/etc/ido-mobile-candidate-v1/runtime.cred')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
DOCKER = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']
DEADLINE = None
OWNER_LABEL = 'io.ido.output-review-maintenance'
DEPLOY_LABEL = 'io.ido.output-review-deployment'
BASE_LABEL = 'io.ido.mobile-candidate-'
OPERATOR_CODES = frozenset(('DATABASE_TARGET_MISMATCH', 'EXPECTED_SCHEMA_CHECKSUM_MISMATCH',
    'AI_OUTPUT_REVIEW_SCHEMA_REQUIRED', 'AI_OUTPUT_REVIEW_BASELINE_REQUIRED',
    'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED', 'DATABASE_PERMISSION_DENIED', 'DATABASE_UNAVAILABLE',
    'OUTPUT_REVIEW_OPERATION_REFUSED', 'BASELINE_SCHEMA_REQUIRED', 'BASELINE_CHECKSUM_CHANGED',
    'AI_DESIGNER_DRAFT_SCHEMA_REQUIRED', 'AI_DESIGNER_GENERATION_FLOW_SCHEMA_REQUIRED', 'SAVED_WORK_SCHEMA_REQUIRED',
    'INPUT_INVALID', 'INPUT_TIMEOUT', 'OPERATOR_TIMEOUT', 'OPERATOR_RECEIPT_INVALID', 'BASELINE_CLOSE_FAILED'))


class Refused(Exception):
    def __init__(self, stage, code):
        super().__init__(code)
        self.stage, self.code = stage, code


def require(ok, stage, code):
    if ok is not True:
        raise Refused(stage, code)


def protect():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'host', 'WRONG_HOST')
    import ctypes
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'host', 'PROCESS_PROTECTION_FAILED')


def read(path, limit):
    for parent in path.parents:
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                'credentials', 'CREDENTIAL_FILE_PROTECTION')
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= limit,
                'credentials', 'CREDENTIAL_FILE_PROTECTION')
        identity = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
                              s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        data = bytearray()
        while len(data) <= limit:
            part = os.read(fd, min(4096, limit + 1 - len(data)))
            if not part:
                break
            data.extend(part)
        require(len(data) == before.st_size and identity(before) == identity(os.fstat(fd))
                == identity(path.lstat()), 'credentials', 'CREDENTIAL_FILE_CHANGED')
        return data
    finally:
        os.close(fd)


def execute(args, *, stage, data=None, timeout=15, limit=16384, allow_failure=False):
    if DEADLINE is not None:
        timeout = min(timeout, DEADLINE - time.monotonic())
        require(timeout > 0, stage, 'COMMAND_TIMEOUT')
    try:
        result = subprocess.run(args, input=data, capture_output=True, check=False,
                                timeout=timeout, env=ENV)
    except subprocess.TimeoutExpired:
        raise Refused(stage, 'COMMAND_TIMEOUT') from None
    except OSError:
        raise Refused(stage, 'COMMAND_UNAVAILABLE') from None
    require(len(result.stdout) <= limit and len(result.stderr) <= limit, stage, 'COMMAND_OUTPUT_LIMIT')
    require(allow_failure or result.returncode == 0, stage, 'COMMAND_FAILED')
    return result


def docker(args, **kwargs):
    return execute(DOCKER + args, **kwargs)


def decoded(raw, stage):
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        raise Refused(stage, 'JSON_RECEIPT_INVALID') from None
    require(type(value) is dict, stage, 'JSON_RECEIPT_INVALID')
    return value


@contextlib.contextmanager
def password_frame():
    source, cipher = read(READER, 65536), read(CIPHER, 16384)
    require(hashlib.sha256(source).hexdigest() == READER_SHA, 'credentials', 'CREDENTIAL_READER_CHANGED')
    require(stat.S_IMODE(CIPHER.lstat().st_mode) == 0o400, 'credentials', 'CREDENTIAL_FILE_PROTECTION')
    raw, frame, material = bytearray(), bytearray(), None
    try:
        result = execute(['/usr/bin/systemd-creds', 'decrypt', '--name=runtime', '--newline=no', '-', '-'],
                         stage='credentials', data=cipher, timeout=20, limit=4096)
        require(0 < len(result.stdout) <= 4096, 'credentials', 'CREDENTIAL_FRAME_INVALID')
        raw = bytearray(result.stdout)
        del result
        reader = types.ModuleType('pinned_output_review_credentials')
        exec(compile(source, str(READER), 'exec'), reader.__dict__)  # noqa: S102 - exact pinned owned credential reader
        material = reader.parse_credentials(raw, ID)
        frame = material.frame('app-db')
        require(re.fullmatch(b'[a-f0-9]{64}\n', frame) is not None, 'credentials', 'CREDENTIAL_FRAME_INVALID')
        require(read(CIPHER, 16384) == cipher and read(READER, 65536) == source,
                'credentials', 'CREDENTIAL_FILE_CHANGED')
        yield frame
        require(read(CIPHER, 16384) == cipher and read(READER, 65536) == source,
                'credentials', 'CREDENTIAL_FILE_CHANGED')
    finally:
        raw[:] = b'\0' * len(raw)
        frame[:] = b'\0' * len(frame)
        if material is not None:
            material.close()


def topology():
    network_format = ('{"id":{{json .Id}},"name":{{json .Name}},"driver":{{json .Driver}},'
        '"internal":{{json .Internal}},"labels":{{json .Labels}},"containers":{{json .Containers}}}')
    network = decoded(docker(['network', 'inspect', '--format', network_format, NETWORK], stage='network').stdout, 'network')
    require(re.fullmatch('[a-f0-9]{64}', network.get('id', '')) is not None
        and network.get('name') == NETWORK and network.get('driver') == 'bridge' and network.get('internal') is True
        and network.get('labels') == {BASE_LABEL + 'deployment': ID, BASE_LABEL + 'role': 'app-data',
                                    BASE_LABEL + 'runtime': 'linux-v1'}, 'network', 'CANDIDATE_NETWORK_CHANGED')
    image_format = '{"id":{{json .Id}},"labels":{{json .Config.Labels}}}'
    db_image = decoded(docker(['image', 'inspect', '--format', image_format, DB_IMAGE],
                             stage='database').stdout, 'database')
    image_labels = db_image.get('labels')
    require(db_image.get('id') == DB_IMAGE and 'labels' in db_image
        and (image_labels is None or (type(image_labels) is dict
            and all(type(key) is str and type(value) is str for key, value in image_labels.items()))),
        'database', 'CANDIDATE_DATABASE_IMAGE_CHANGED')
    # Docker inherits image labels; match the existing runtime's full merge.
    expected_labels = {**(image_labels or {}), BASE_LABEL + 'deployment': ID,
                       BASE_LABEL + 'role': 'app-db', BASE_LABEL + 'runtime': 'linux-v1'}
    db_format = ('{"id":{{json .Id}},"image":{{json .Image}},"running":{{json .State.Running}},'
        '"started":{{json .State.StartedAt}},"restarts":{{json .RestartCount}},'
        '"labels":{{json .Config.Labels}},"networks":{{json .NetworkSettings.Networks}}}')
    db = decoded(docker(['inspect', '--type', 'container', '--format', db_format,
                         'ido-mobile-candidate-v1-' + ID + '-app-db'], stage='database').stdout, 'database')
    require(re.fullmatch('[a-f0-9]{64}', db.get('id', '')) is not None and db.get('image') == DB_IMAGE
        and db.get('running') is True and db.get('labels') == expected_labels
        and set(db.get('networks', {})) == {NETWORK}, 'database', 'CANDIDATE_DATABASE_CHANGED')
    endpoint = db['networks'][NETWORK]
    member = network.get('containers', {}).get(db['id'], {})
    address = endpoint.get('IPAddress', '')
    try:
        valid_address = ipaddress.ip_address(address).version == 4
    except ValueError:
        valid_address = False
    require(valid_address and endpoint.get('NetworkID') == network['id']
        and member.get('Name') == 'ido-mobile-candidate-v1-' + ID + '-app-db'
        and member.get('IPv4Address', '').split('/')[0] == address,
        'database', 'DATABASE_NETWORK_BINDING_CHANGED')
    return {'network': network['id'], 'container': db['id'], 'address': address,
            'started': db['started'], 'restarts': db['restarts']}


PROGRAM = r"""
import {spawnSync} from 'node:child_process';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {readPostgresSchemaGate} from '/app/server/storage/postgres/runtime-schema-gate.ts';
import {designerOrderIntentsMigrations} from '/app/server/candidates/designer-order-intents-migrations.ts';
import {verifyDesignerGenerationSchema,designerGenerationChecksum} from '/app/server/storage/postgres/designer-generation-schema.ts';
import {verifyDesignerWorkspaceSchema,designerWorkspaceChecksum} from '/app/server/storage/postgres/designer-workspace-schema.ts';
import {verifySavedWorkRetentionSchema,savedWorkRetentionChecksum} from '/app/server/storage/postgres/saved-work-retention-schema.ts';
const options=__OPTIONS__;
const allowed=new Set(__CODES__);
let stage='input',database,password;
const fail=code=>{throw Object.assign(Error(code),{code});};
const timer=setTimeout(()=>{process.stdin.destroy(Error('INPUT_TIMEOUT'));},8000);
const pieces=[];let size=0;
try{
 try{
  for await(const chunk of process.stdin){size+=chunk.length;if(size>65)fail('INPUT_INVALID');pieces.push(Buffer.from(chunk));}
  const raw=Buffer.concat(pieces);
  try{if(!/^[a-f0-9]{64}\n$/.test(raw.toString('ascii')))fail('INPUT_INVALID');password=raw.subarray(0,64).toString('ascii');}
  finally{raw.fill(0);}
 }finally{clearTimeout(timer);for(const p of pieces)p.fill(0);}
 const databaseUrl='postgresql://postgres:'+password+'@'+options.address+':5432/'+options.database;
 password=undefined;
 database=createPostgresDatabase({connectionString:databaseUrl,applicationName:'ido-output-review-maintenance',maxConnections:1,connectionTimeoutMs:5000});
 const baseline=async()=>database.run(async tx=>{
  await tx.query("set transaction read only; set local statement_timeout='5s'; set local lock_timeout='2s'; set local search_path=public,pg_catalog");
  const row=(await tx.query("select current_database() name,system_identifier::text system,(select oid::text from pg_database where datname=current_database()) oid from pg_control_system()")).rows[0];
  if(!row||row.name!==options.database||row.system!==options.system||row.oid!==options.oid)fail('DATABASE_TARGET_MISMATCH');
  if(!(await readPostgresSchemaGate(tx,designerOrderIntentsMigrations,'0138_designer_order_intents')).compatible)fail('BASELINE_SCHEMA_REQUIRED');
  if(designerGenerationChecksum!==options.generation||designerWorkspaceChecksum!==options.workspace||savedWorkRetentionChecksum!==options.saved)fail('BASELINE_CHECKSUM_CHANGED');
  await verifyDesignerGenerationSchema(tx);await verifyDesignerWorkspaceSchema(tx);await verifySavedWorkRetentionSchema(tx);
 });
 stage='baseline-before';await baseline();
 stage='operator';
 const args=['/app/ops/designer-workspace/output-review-operation.mjs','--operation','check',
  '--database-name',options.database,'--system-identifier',options.system,'--database-oid',options.oid,'--expected-checksum',options.checksum];
 const child=spawnSync(process.execPath,args,{env:{PATH:process.env.PATH,NODE_ENV:'production',SKIP_LOCAL_ENV_FILE:'true',DATABASE_URL:databaseUrl,
  PGOPTIONS:'-c statement_timeout=20000 -c lock_timeout=2000 -c idle_in_transaction_session_timeout=25000'},
  encoding:'utf8',timeout:35000,killSignal:'SIGKILL',maxBuffer:8192});
 if(child.error){if(child.error.code==='ETIMEDOUT')fail('OPERATOR_TIMEOUT');fail('OPERATOR_RECEIPT_INVALID');}
 if(child.status!==0){
  let value;try{value=JSON.parse(child.stderr);}catch{fail('OPERATOR_RECEIPT_INVALID');}
  if(value?.status==='output-review-operation-refused'&&allowed.has(value.code))fail(value.code);
  fail('OPERATOR_RECEIPT_INVALID');
 }
 let result;try{result=JSON.parse(child.stdout);}catch{fail('OPERATOR_RECEIPT_INVALID');}
 if(child.stderr.trim()||!result||result.schemaChecksum!==options.checksum)fail('OPERATOR_RECEIPT_INVALID');
 stage='baseline-after';await baseline();
 await database.close();database=undefined;
 console.log(JSON.stringify({...result,preservedSchemasVerified:true}));
}catch(error){
 const code=allowed.has(error?.code)?error.code:allowed.has(error?.message)?error.message
  :error?.code==='42501'?'DATABASE_PERMISSION_DENIED'
  :['ECONNREFUSED','ENOTFOUND','ETIMEDOUT'].includes(error?.code)?'DATABASE_UNAVAILABLE':'OUTPUT_REVIEW_OPERATION_REFUSED';
 console.log(JSON.stringify({status:'output-review-maintenance-refused',stage,code}));process.exitCode=1;
}finally{clearTimeout(timer);password=undefined;if(database)try{await database.close();}catch{process.exitCode=1;}}
"""


def program(operation, address):
    require(operation == 'check', 'arguments', 'OPERATION_REQUIRED')
    options = {'address': address, 'database': DATABASE, 'system': SYSTEM,
        'oid': OID, 'checksum': CHECKSUM,
        'generation': 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd',
        'workspace': '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3',
        'saved': '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'}
    return PROGRAM.replace('__OPTIONS__', json.dumps(options)).replace('__CODES__', json.dumps(sorted(OPERATOR_CODES)))


def own_container(reference, owner):
    fmt = ('{"id":{{json .Id}},"name":{{json .Name}},"image":{{json .Image}},'
        '"labels":{{json .Config.Labels}},"running":{{json .State.Running}},"exit":{{json .State.ExitCode}},'
        '"readOnly":{{json .HostConfig.ReadonlyRootfs}},"network":{{json .HostConfig.NetworkMode}},'
        '"mounts":{{json .Mounts}},"networks":{{json .NetworkSettings.Networks}}}')
    value = decoded(docker(['inspect', '--type', 'container', '--format', fmt, reference], stage='container').stdout, 'container')
    require(re.fullmatch('[a-f0-9]{64}', value.get('id', '')) is not None
        and value.get('name') == '/ido-output-review-' + owner and value.get('image') == IMAGE
        and value.get('labels', {}).get(OWNER_LABEL) == owner
        and value.get('labels', {}).get(DEPLOY_LABEL) == ID
        and not any(BASE_LABEL + key in value.get('labels', {}) for key in ('deployment', 'role', 'runtime')),
        'container', 'MAINTENANCE_OWNER_CHANGED')
    if re.fullmatch('[a-f0-9]{64}', reference):
        require(value['id'] == reference, 'container', 'MAINTENANCE_OWNER_CHANGED')
    return value


def cleanup(reference, owner):
    # A name lookup is only allowed for an uncertain create result. Ownership,
    # image and exact name must match before the returned immutable ID is removed.
    value = own_container(reference, owner)
    docker(['rm', '--force', value['id']], stage='cleanup', timeout=15)
    remaining = docker(['container', 'ls', '--all', '--filter', 'id=' + value['id'], '--format', '{{.ID}}'], stage='cleanup')
    require(not remaining.stdout.strip(), 'cleanup', 'MAINTENANCE_CLEANUP_UNCONFIRMED')


def receipt(raw, operation):
    require(operation == 'check', 'arguments', 'OPERATION_REQUIRED')
    value = decoded(raw, 'operator')
    if value.get('status') == 'output-review-maintenance-refused':
        stage = value.get('stage')
        require(stage in ('input', 'baseline-before', 'operator', 'baseline-after')
                and value.get('code') in OPERATOR_CODES, 'operator', 'OPERATOR_RECEIPT_INVALID')
        raise Refused(stage, value['code'])
    statuses = ('output-review-schema-not-installed', 'output-review-schema-verified')
    require(value.get('status') in statuses and type(value.get('alreadyPresent')) is bool
        and value.get('preservedSchemasVerified') is True and value.get('historicalMigrationsRewritten') is False
        and value.get('runtimeSwitched') is False and type(value.get('paidCalls')) is int
        and type(value.get('mobileBuilds')) is int
        and value == {'status': value['status'], 'alreadyPresent': value['alreadyPresent'],
            'schemaChecksum': CHECKSUM, 'preservedSchemasVerified': True,
            'historicalMigrationsRewritten': False, 'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0},
        'operator', 'OPERATOR_RECEIPT_INVALID')
    require(value['alreadyPresent'] == (value['status'] == 'output-review-schema-verified'),
            'operator', 'OPERATOR_RECEIPT_INVALID')
    require(value['alreadyPresent'] is True, 'operator', 'AI_OUTPUT_REVIEW_SCHEMA_REQUIRED')
    return value


def _operate(operation):
    global DEADLINE
    require(operation == 'check', 'arguments', 'OPERATION_REQUIRED')
    protect()
    before = topology()
    image = decoded(docker(['image', 'inspect', '--format', '{"id":{{json .Id}},"volumes":{{json (index .Config "Volumes")}}}', IMAGE],
                           stage='image').stdout, 'image')
    require(image.get('id') == IMAGE and set(image) == {'id', 'volumes'}
        and image['volumes'] in (None, {}), 'image', 'MAINTENANCE_IMAGE_CHANGED')
    owner = secrets.token_hex(16)
    name = 'ido-output-review-' + owner
    reference, attempted = name, False
    failure, result = None, None
    try:
        with password_frame() as frame:
            attempted = True
            # Share only the verified app-db network namespace. A separate network
            # endpoint would violate the live supervisor's fixed membership check.
            created = docker(['create', '--pull=never', '--platform=linux/amd64', '--name', name,
                '--network', 'container:' + before['container'], '--read-only', '--user=1000:1000', '--cap-drop=ALL',
                '--security-opt=no-new-privileges:true', '--pids-limit=64', '--memory=256m', '--cpus=0.5',
                '--restart=no', '--log-driver=none', '--interactive', '--init',
                '--label', OWNER_LABEL + '=' + owner, '--label', DEPLOY_LABEL + '=' + ID,
                '--entrypoint=node', IMAGE, '--input-type=module', '-e', program(operation, '127.0.0.1')], stage='create', timeout=20)
            candidate = created.stdout.decode('ascii').strip()
            require(re.fullmatch('[a-f0-9]{64}', candidate) is not None, 'create', 'CREATE_RECEIPT_INVALID')
            reference = candidate
            own = own_container(reference, owner)
            require(own['readOnly'] is True and own['mounts'] == [] and own['network'] == 'container:' + before['container']
                    and (own['networks'] or {}) == {} and own['running'] is False,
                    'container', 'MAINTENANCE_SANDBOX_CHANGED')
            require(topology() == before, 'database', 'DATABASE_BINDING_CHANGED')
            started = docker(['start', '--attach', '--interactive', reference], stage='operator', data=frame,
                             timeout=65, limit=8192, allow_failure=True)
            result = receipt(started.stdout, operation)
            require(started.returncode == 0 and not started.stderr.strip(), 'operator', 'OPERATOR_EXIT_FAILED')
            own = own_container(reference, owner)
            require(own['running'] is False and own['exit'] == 0, 'operator', 'OPERATOR_EXIT_FAILED')
            require(topology() == before, 'database', 'DATABASE_BINDING_CHANGED')
    except BaseException as error:  # noqa: BLE001 - interruptions must clean the owned helper too
        failure = error if isinstance(error, Refused) else Refused('maintenance', 'MAINTENANCE_REFUSED')
    finally:
        if attempted:
            DEADLINE = time.monotonic() + 30
            try:
                cleanup(reference, owner)
            except BaseException:  # noqa: BLE001 - cleanup uncertainty must fail closed
                # No result can be reported successful when a helper may still be running.
                failure = Refused('cleanup', 'MAINTENANCE_CLEANUP_UNCONFIRMED')
    if failure is not None:
        raise failure from None
    return {**result, 'maintenanceContainerRemoved': True}


def operate(operation):
    global DEADLINE
    previous = DEADLINE
    DEADLINE = time.monotonic() + 90
    try:
        return _operate(operation)
    finally:
        DEADLINE = previous


def main():
    try:
        require(len(sys.argv) == 2 and sys.argv[1] == 'check', 'arguments', 'OPERATION_REQUIRED')
        result = operate('check')
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - only sanitized failure codes cross this boundary
        value = error if isinstance(error, Refused) else Refused('maintenance', 'MAINTENANCE_REFUSED')
        print(json.dumps({'status': 'output-review-maintenance-refused', 'stage': value.stage,
            'code': value.code, 'automaticRetry': False}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
