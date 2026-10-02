"""Two-phase saved-work switch over the existing bounded runtime lifecycle.

No CLI: a sealed delivery must bind the image, runtime, TLS and audit evidence.
First start compatible code with legacy schema, then explicitly enable retention.
"""
import copy
import hashlib
import json
import re
import types

WORKSPACE = None
BASE_SCOPE = None
MAINTENANCE = None
MAINTENANCE_SHA = 'dc8a3c534fe1af655e5b1ccadac117a168a8c90cb14b948fda151082987e20ff'
OPERATION = 'saved-work-switch-20261002-v1'
SOURCE = 'e382c2f7df88f05ac2df09741f7b5e6f9d98eccb'
SCHEMA = '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'
ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/workspace-draft-race-20261002-v1'
AFTER = '/srv/ido-mobile-candidate-v1/saved-work-20261002-v1'
PARENT = '782cc7b5a193b784a136979fd6ea88dde3dea621067115a6234e2ecb7b5dc650'
OLD_API = 'sha256:ab7572bc75d3a87b5b67c251e0527c66b8807010b30e216bd492e960906ce9da'
PRESENT = "SELECT json_build_object('present',to_regnamespace('saved_work') IS NOT NULL);"
PINS = {'server/storage/postgres/agent-app-task-repository.ts': {'bytes': 21736, 'sha256': '157de7365706b0e70c0e7e4c0c0b7e1c776cc6a12c6f69dff968115542b24c5b'}, 'server/storage/postgres/ai-private-result-repository.ts': {'bytes': 4217, 'sha256': 'cec06bda350dfc9ed3687e6539fa7a05486aeea3ffc84eeeba3bc4a727da11c4'}, 'server/storage/postgres/confirmed-design-repository.ts': {'bytes': 8814, 'sha256': '2af30b29af809c33484d47ff9ef896ead840730c2d9a0faf19f1eed6746ec3bb'}, 'server/storage/postgres/display-try-on-repository.ts': {'bytes': 13798, 'sha256': 'd0c358cb92333bff52066c60200e21905b5a4acb3c053f7b853340f414b8a716'}, 'server/storage/postgres/designer-purchase-source.ts': {'bytes': 7273, 'sha256': '59dea00ce345316359455f1d452753590f624b459d29e1c4083a31a99faa5e16'}, 'server/storage/postgres/saved-work-retention-schema.ts': {'bytes': 12457, 'sha256': '499c2b505d778a1476aa08a12815266fc83fb71f03aeb0c7e119a45e84fec19e'}, 'ops/designer-workspace/saved-work-schema-operation.mjs': {'bytes': 3504, 'sha256': '4122b764e4e07d40e92982c286c44d406188ed3459a11d57b6c1d53c819d6bfe'}}


def require(ok, code='SAVED_WORK_SWITCH_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def configure(workspace, maintenance):
    global WORKSPACE, BASE_SCOPE, MAINTENANCE
    require(WORKSPACE is None and workspace.FLOW is not None, 'SAVED_WORK_FLOW_BINDING')
    require(hashlib.sha256(maintenance).hexdigest() == MAINTENANCE_SHA, 'SAVED_WORK_MAINTENANCE_SOURCE')
    MAINTENANCE = maintenance.decode('utf-8')
    WORKSPACE, BASE_SCOPE = workspace, workspace.FLOW.scope
    workspace.FLOW.FOLDER = OPERATION
    workspace.FLOW.scope = scope


def scope(derive, manifest, template):
    require(callable(BASE_SCOPE), 'SAVED_WORK_FLOW_BINDING')
    return {**BASE_SCOPE(derive, manifest, template), 'schema': 'saved_work',
            'workspaceSchemaChecksum': derive.SCHEMA, 'schemaChecksum': SCHEMA,
            'schemaActivation': 'after-compatible-api-ready',
            'rollbackBeforeActivation': 'legacy-runtime-only-while-schema-absent',
            'rollbackAfterActivation': 'verify-compatible-runtime-or-stop-closed',
            'retentionSourceCommit': SOURCE, 'retentionSources': PINS,
            'automaticDatabaseRestore': False, 'historicalBackfill': False}


SOURCE_CHECK = """
import {readFileSync,lstatSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
const root='/app';
const pins=__PINS_JSON__;
function verifySources(){
 for(const [name,pin] of Object.entries(pins)){
  const path=resolve(root,name);
  for(let p=path;;p=dirname(p)){if(lstatSync(p).isSymbolicLink())throw Error('SAVED_WORK_SOURCE_LINK');if(p===dirname(p))break;}
  const stat=lstatSync(path);
  if(!stat.isFile()||stat.size!==pin.bytes)throw Error('SAVED_WORK_SOURCE_SIZE');
  const raw=readFileSync(path);
  if(createHash('sha256').update(raw).digest('hex')!==pin.sha256)throw Error('SAVED_WORK_SOURCE_CHANGED');
 }
 return {status:'saved-work-api-sources-verified',sourceCommit:__SOURCE_JSON__,files:Object.keys(pins).length};
}
""".replace('__PINS_JSON__', json.dumps(PINS)).replace('__SOURCE_JSON__', json.dumps(SOURCE))

OPERATOR = r"""
import {spawnSync} from 'node:child_process';
verifySources();
const pieces=[]; let size=0;
const timer=setTimeout(()=>{process.stdin.destroy(Error('SAVED_WORK_INPUT_TIMEOUT'));},8000);
let password;
try{
 for await(const chunk of process.stdin){
  size+=chunk.length;if(size>65)throw Error('SAVED_WORK_INPUT_LIMIT');pieces.push(Buffer.from(chunk));
 }
 const raw=Buffer.concat(pieces);
 try{if(!/^[a-f0-9]{64}\n$/.test(raw.toString('ascii')))throw Error('SAVED_WORK_INPUT_INVALID');
  password=raw.subarray(0,64).toString('ascii');
 }finally{raw.fill(0);}
}finally{clearTimeout(timer);for(const p of pieces)p.fill(0);}
const databaseUrl='postgresql://postgres:'+password+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867';
password=undefined;
const command=__COMMAND_JSON__;
const result=spawnSync(process.execPath,command,{env:{...process.env,DATABASE_URL:databaseUrl},encoding:'utf8',timeout:45000,maxBuffer:8192});
if(result.status!==0||result.error)throw Error('SAVED_WORK_MAINTENANCE_REFUSED');
const proof=JSON.parse(result.stdout);
verifySources();
console.log(JSON.stringify(proof));
"""


def absent(host, database):
    database.identity(host)
    result = database.query(host, PRESENT)
    require(type(result) is dict and set(result) == {'present'} and result['present'] is False,
            'SAVED_WORK_LEGACY_ROLLBACK_UNSAFE')


def host_class(base, derive, expected, operations, database, workspace_sql):
    require(WORKSPACE is not None, 'SAVED_WORK_FLOW_BINDING')
    require(derive.SOURCE == SOURCE and derive.ID == ID and derive.BEFORE == BEFORE
            and derive.AFTER == AFTER and derive.PARENT == PARENT
            and derive.OLD_IMAGES['api'] == OLD_API
            and derive.OLD_IMAGES['agent'] == derive.IMAGES['agent']
            and re.fullmatch('sha256:[a-f0-9]{64}', derive.IMAGES['api']) is not None
            and derive.IMAGES['api'] != OLD_API, 'SAVED_WORK_DELIVERY_BINDING')
    # This adapter only backs up the existing workspace schema before switching.
    # Saved-work DDL is never sent through the legacy pre-stop install hook.
    def backup_only(host, _unused_sql):
        host.guard()
        require(database.status(host) is True, 'SAVED_WORK_WORKSPACE_REQUIRED')
        absent(host, database)
        require(callable(database.BACKUP), 'BACKUP_MODULE_REQUIRED')
        database.BACKUP(host)
        host.live_database()
        absent(host, database)
    preparation = types.SimpleNamespace(status=database.status, recovery_status=database.recovery_status,
                                        idle=database.idle, install=backup_only)
    parent = WORKSPACE.host_class(base, derive, expected, operations, preparation, b'')

    class Host(parent):
        def retention_claimed(self):
            path = self.folder / 'retention-install-claim.json'
            return path.exists() or path.is_symlink()

        def retention_record(self, name, value):
            path = self.folder / (name + '.json')
            if path.exists() or path.is_symlink():
                require(json.loads(self.C.read(path, mode=0o400)) == value, 'SAVED_WORK_RECEIPT_CHANGED')
            else:
                self.record(name, value)

        def check(self):
            result = super().check()
            require(database.status(self) is True, 'SAVED_WORK_WORKSPACE_REQUIRED')
            absent(self, database)
            raw = self.C.docker(['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
                '--security-opt=no-new-privileges', '--entrypoint', 'node', derive.IMAGES['api'],
                '--input-type=module', '-e', SOURCE_CHECK + '\nconsole.log(JSON.stringify(verifySources()));'],
                timeout=30, limit=4096)
            require(json.loads(raw) == {'status': 'saved-work-api-sources-verified',
                    'sourceCommit': SOURCE, 'files': len(PINS)}, 'SAVED_WORK_API_INCOMPATIBLE')
            absent(self, database)
            result['retentionSourcesVerified'] = True
            result['status'] = 'saved-work-preflight-passed'
            return result

        def schema_operation(self, mode):
            require(mode in ('check', 'install'), 'SAVED_WORK_OPERATION_INVALID')
            self.guard('finish')
            require(self.selected() == 'after', 'SAVED_WORK_COMPATIBLE_RUNTIME_REQUIRED')
            state = copy.deepcopy(self.reader.read())
            identifier = state['resources']['container']['api']
            require(type(identifier) is str and re.fullmatch('[a-f0-9]{64}', identifier) is not None)
            def bound():
                v = self.C.inspect('container', identifier)
                require(v['Id'] == identifier and v['Image'] == derive.IMAGES['api']
                        and v['State']['Running'] is True and v['State']['OOMKilled'] is False
                        and v['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID
                        and v['Config']['Labels'].get('io.ido.mobile-candidate-role') == 'api',
                        'SAVED_WORK_RUNTIME_BINDING')
                return v['RestartCount'], v['State']['StartedAt']
            before = bound()
            command = ['/app/ops/designer-workspace/saved-work-schema-operation.mjs',
                '--operation', mode, '--database-name', database.DATABASE,
                '--system-identifier', database.SYSTEM, '--database-oid', database.OID,
                '--expected-checksum', SCHEMA]
            if mode == 'install':
                require(self.retention_claimed(), 'SAVED_WORK_INSTALL_CLAIM_REQUIRED')
                require(all(g.verify() is False for g in self.gates.values()), 'SAVED_WORK_ADMISSION_OPEN')
                command.append('--apply')
            program = SOURCE_CHECK + OPERATOR.replace('__COMMAND_JSON__', json.dumps(command))
            raw = self.C.command(['/usr/bin/python3', '-I', '-B', '-c', MAINTENANCE, identifier, program],
                                 timeout=85, limit=4096)
            result = json.loads(raw)
            permitted = ('saved-work-schema-installed',) if mode == 'install' else (
                'saved-work-schema-not-installed', 'saved-work-schema-verified')
            require(type(result) is dict and result.get('status') in permitted
                and type(result.get('alreadyPresent')) is bool
                and result == {'status': result['status'], 'schemaChecksum': SCHEMA,
                    'alreadyPresent': result['alreadyPresent'], 'historicalImagesRecovered': 0,
                    'historicalMigrationsRewritten': False, 'runtimeSwitched': False,
                    'paidCalls': 0, 'mobileBuilds': 0}, 'SAVED_WORK_MAINTENANCE_PROOF')
            if mode == 'check':
                require(result['alreadyPresent'] == (result['status'] == 'saved-work-schema-verified'),
                        'SAVED_WORK_MAINTENANCE_PROOF')
            require(self.reader.read() == state and bound() == before, 'SAVED_WORK_RUNTIME_CHANGED')
            self.guard('finish')
            return result

        def reopen(self, key):
            if key == 'before':
                require(not self.retention_claimed(), 'SAVED_WORK_LEGACY_ROLLBACK_UNSAFE')
                absent(self, database)
            else:
                require(key == 'after' and all(g.verify() is False for g in self.gates.values()),
                        'SAVED_WORK_ADMISSION_OPEN')
                require(self.health.verify_ready('after', False) is True, 'SAVED_WORK_API_NOT_READY')
                self.template_health()
                if not self.retention_claimed():
                    require(self.schema_operation('check')['status'] == 'saved-work-schema-not-installed',
                            'SAVED_WORK_UNEXPECTED_ACTIVATION')
                    self.live_database()
                    # Durable before dispatch; unknown commit results must never
                    # permit legacy restart or an automatic repeat installation.
                    self.retention_record('retention-install-claim',
                        {'schemaChecksum': SCHEMA, 'sourceCommit': SOURCE, 'automaticRetry': False})
                    self.schema_operation('install')
                require(self.schema_operation('check')['status'] == 'saved-work-schema-verified',
                        'SAVED_WORK_ACTIVATION_UNCONFIRMED')
                self.retention_record('retention-verified',
                    {'schemaChecksum': SCHEMA, 'sourceCommit': SOURCE, 'historicalImagesRecovered': 0})
            return super().reopen(key)

        def start(self, key):
            if key == 'before':
                require(not self.retention_claimed(), 'SAVED_WORK_LEGACY_ROLLBACK_UNSAFE')
            return super().start(key)

        def restore_old(self):
            if not self.retention_claimed():
                return super().restore_old()
            # The new service is already running. Read back a possibly committed
            # transaction once; never dispatch DDL/start again. Failure goes to
            # the inherited safe_stop with gates closed and volumes retained.
            require(self.selected() == 'after', 'SAVED_WORK_COMPATIBLE_RUNTIME_REQUIRED')
            self.reopen('after')
            self._retention_verified_recovery = True

        def apply(self, authorize):
            result = super().apply(authorize)
            if result['status'] == 'workspace-restored-old':
                if not getattr(self, '_retention_verified_recovery', False):
                    return {**result, 'status': 'saved-work-not-enabled-restored-old',
                            'retentionEnabled': False}
                status = 'saved-work-live-after-verification'
            else:
                require(result['status'] == 'workspace-live', 'SAVED_WORK_SWITCH_RESULT')
                status = 'saved-work-live'
            return {**result, 'status': status, 'schemaChecksum': SCHEMA,
                    'retentionEnabled': True, 'historicalImagesRecovered': 0,
                    'automaticDatabaseRestore': False}

    return Host
