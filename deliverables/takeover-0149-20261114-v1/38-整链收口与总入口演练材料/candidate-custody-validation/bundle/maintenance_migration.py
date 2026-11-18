"""Once-only actual 0149 dispatch under the same formal maintenance owner.

Authenticated controller preconditions (all writers, custody, source pins) are
required. No production CLI and no replay/reconciliation-as-ownership shortcut.
The operator helper shares the existing DB network namespace, not its volumes.
"""
import copy
import json
import os
from pathlib import Path
import re
import uuid
from urllib.parse import quote

import maintenance_backup as B
require=B.require


class MigrationFailure(ValueError):
    def __init__(self,code,*,outcome,record,failure_record_confirmed):
        super().__init__(code);self.outcome=outcome;self.record=record;self.failureRecordConfirmed=failure_record_confirmed


def decode(raw):
    def unique(rows):
        value={}
        for k,v in rows:
            require(k not in value,'MIGRATION_TRANSPORT_DUPLICATE');value[k]=v
        return value
    require(type(raw) is bytes and 0<len(raw)<=65536,'MIGRATION_TRANSPORT_OUTPUT')
    value=json.loads(raw,object_pairs_hook=unique,parse_constant=lambda _:None)
    require(type(value) is dict,'MIGRATION_TRANSPORT_OUTPUT');return value


def node_transport(owner,command,image,source,mode,identity,installation,plan=None):
    require(mode in ('plan','apply','check') and callable(command),'MIGRATION_TRANSPORT_MODE')
    require(type(image) is str and re.fullmatch('sha256:[a-f0-9]{64}',image) is not None
        and type(source) is bytes and 0<len(source)<=32768,'MIGRATION_TRANSPORT_SOURCE')
    owner.external_guard('run');owner.guard()
    operation=owner.phase.operation;name='ido-launch0149-migration-'+uuid.UUID(operation).hex+'-'+mode
    credentials=None;frame=None;data=None
    try:
        credentials=owner.credentials.read_credentials(owner.journal.id);frame=credentials.frame('app-db')
        password=bytes(frame).decode('ascii').strip()
        require(re.fullmatch('[a-f0-9]{64}',password) is not None,'MIGRATION_TRANSPORT_CREDENTIAL')
        connection='postgresql://'+quote(identity['role'],safe='')+':'+password+'@127.0.0.1:5432/'+quote(identity['database'],safe='')
        data=B.canonical(dict(connection=connection,expectedIdentity=identity,mode=mode,operationId=operation,installation=installation,plan=plan))
        password=None;connection=None
        raw=command(['docker','--host','unix:///var/run/docker.sock','run','--rm','--pull=never','-i','--name',name,
            '--label','io.ido.launch0149.migration='+operation,'--network','container:'+owner.report()['databaseIds']['app-db'],
            '--read-only','--user','1000:1000','--cap-drop','ALL','--security-opt','no-new-privileges',
            '--memory','384m','--pids-limit','96','--log-driver','none','--entrypoint','node',image,
            '--input-type=module','-e',source.decode('utf8')],data,timeout=150,limit=65536)
        return decode(raw)
    finally:
        if frame is not None:frame[:]=b'\0'*len(frame)
        if credentials is not None:credentials.close()
        data=None


def migrate(owner,backup_directory,*,read_journal,authenticate_preconditions,execute,installation):
    require(all(callable(x) for x in (read_journal,authenticate_preconditions,execute)), 'MIGRATION_LIVE_ADAPTERS_REQUIRED')
    require(installation in ('require-installed','install-missing'),'MIGRATION_INSTALLATION_EXPLICIT')
    require(owner.phase.value['phase']=='db-ready','MIGRATION_OWNER_PHASE')
    observation=owner.observe_database_quiescence()
    backup=B.Directory(backup_directory,fresh=False);record=None;claimed=False;dispatched=False;record_path=None
    try:
        raw=backup.read('receipt.json',65536);receipt=decode(raw)
        require(raw==B.canonical(receipt) and receipt.get('format')==B.FORMAT and receipt.get('status')=='dual-backup-restored'
            and receipt.get('operationId')==owner.phase.operation
            and receipt.get('runtimeStateSha256')==observation['runtimeStateSha256']
            and receipt.get('snapshotCoverageBound') is True,'MIGRATION_BACKUP_BINDING')
        require(set(receipt['databases'])=={'app','identity'},'MIGRATION_BACKUP_BINDING')
        for name,role in B.ROLES:
            row=receipt['databases'][name];actual=observation['databases'][role]
            require(all(row[key]==actual[key] for key in ('containerId','systemIdentifier','databaseOid'))
                and row['restoreVerified'] is True,'MIGRATION_BACKUP_DATABASE_CHANGED')
            require(row['dumpFile']==name+'.dump.aesgcm'
                and B.sha(backup.read(row['dumpFile'],128*1024*1024+28))==row['sealedSha256']
                and B.sha(backup.read(name+'.binding.json',65536))==row['bindingSha256'],'MIGRATION_BACKUP_BYTES_CHANGED')
        expected=observation['databases']['app-db']
        identity=dict(database=expected['database'],oid=int(expected['databaseOid']),systemIdentifier=expected['systemIdentifier'],
            role=owner.plan['compose']['services']['app-db']['environment']['POSTGRES_USER'])
        def guard():
            owner.external_guard('run');current=owner.check();backup.check()
            require(current['runtimeStateSha256']==observation['runtimeStateSha256']
                and current['databaseIds']=={role:row['containerId'] for role,row in observation['databases'].items()},'MIGRATION_OWNER_CHANGED')
            require(backup.read('receipt.json',65536)==raw and read_journal()==receipt['journal'],'MIGRATION_BASELINE_CHANGED')
            require(authenticate_preconditions(raw,copy.deepcopy(observation)) is True,'MIGRATION_PRECONDITIONS_UNVERIFIED')
            final=owner.check()
            require(owner.phase.value['phase']=='db-ready' and final['runtimeStateSha256']==observation['runtimeStateSha256']
                and final['databaseIds']==current['databaseIds'],'MIGRATION_OWNER_CHANGED')
        guard();owner.journal.recheck()
        name='launch0149-migration-'+str(uuid.UUID(owner.phase.operation))
        parent=owner.phase.directory
        root=Path('/proc/self/fd/'+str(parent)).resolve(strict=True);record_path=root/name
        try:os.mkdir(name,mode=0o700,dir_fd=parent)
        except FileExistsError:raise ValueError('MIGRATION_ALREADY_ATTEMPTED_NO_REPLAY') from None
        claimed=True;os.fsync(parent);record=B.Directory(record_path)
        record.write('intent.json',B.canonical(dict(format='ido-launch0149-migration-attempt-v1',operationId=owner.phase.operation,
            backupReceiptSha256=B.sha(raw),runtimeStateSha256=observation['runtimeStateSha256'],identity=identity,installation=installation)))
        guard();planned=execute('plan',identity,installation,None)
        require(type(planned) is dict and planned.get('status')=='migration-plan-ready'
            and planned.get('cleanupFailed') is not True,'MIGRATION_PLAN_REFUSED')
        plan=planned['plan']
        require(plan['operationId']==owner.phase.operation and plan['identity']==identity and plan['installation']==installation,
            'MIGRATION_PLAN_BINDING')
        record.write('plan.json',B.canonical(plan));guard()
        record.write('dispatch.json',B.canonical(dict(operationId=owner.phase.operation,planSha256=plan['planSha256'])))
        dispatched=True;applied=execute('apply',identity,installation,plan)
        record.write('response.json',B.canonical(applied))
        require(applied.get('status')=='migration-result' and applied.get('cleanupFailed') is not True
            and applied['result']['status']=='migration0149-applied'
            and applied['result']['operationId']==owner.phase.operation
            and applied['result']['planSha256']==plan['planSha256']
            and applied['result']['identity']==identity,'MIGRATION_APPLY_UNCONFIRMED')
        guard();checked=execute('check',identity,installation,None)
        require(checked.get('status')=='migration-readback-verified' and checked.get('cleanupFailed') is not True
            and checked['identity']==identity and checked['ledgerRows']==137
            and checked['ledgerSha256']==plan['toLedgerSha256'] and checked['readOnly'] is True,'MIGRATION_READBACK_UNCONFIRMED')
        guard();after=owner.observe_database_quiescence()
        require(all(after['databases'][role]['containerId']==row['containerId'] for role,row in observation['databases'].items()),
            'MIGRATION_OWNER_CHANGED')
        result=dict(format='ido-launch0149-maintenance-migration-v1',status='migration-applied-and-readback-verified',
            operationId=owner.phase.operation,backupReceiptSha256=B.sha(raw),planSha256=plan['planSha256'],
            result=applied['result'],readback=checked,databaseIds=owner.report()['databaseIds'],
            automaticRetry=False,admissionOpened=False,policyPublished=False,deploymentReady=False)
        record.write('verified.json',B.canonical(result));return result
    except Exception as error:
        if not claimed:raise
        outcome='unknown' if dispatched else 'not-dispatched'
        code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else 'MIGRATION_ATTEMPT_FAILED'
        failure_record_confirmed=False
        if record is not None:
            try:
                record.write('failure.json',B.canonical(dict(outcome=outcome,code=code,automaticRetry=False)))
                failure_record_confirmed=True
            except Exception:
                failure_record_confirmed=False
        raise MigrationFailure(code,outcome=outcome,record=str(record_path),failure_record_confirmed=failure_record_confirmed) from None
    finally:
        backup.close()
        if record is not None:record.close()
