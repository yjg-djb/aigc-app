"""Bind the production v2 owner to root custody and independent completion.

The enclosing root controller must keep serving its channel and its existing
failure guardian. This is not a standalone deployment or automatic retry CLI.
"""
import copy
import ipaddress
import json
import os
from pathlib import Path
import re
import stat
import uuid

import maintenance_backup as B
import production_backup_custody as Q

SOURCE_MAP = {
    'selected_maintenance.py':'production_owner_maintenance.py',
    'production_release_finish.py':'production_release_finish.py',
    'production_http_acceptance.py':'production_http_acceptance.py',
    'release_activation.py':'release_activation.py',
    'root_runtime_control.py':'root_runtime_control.py',
    'deployment_lease.py':'deployment_lease.py',
    'staged-protocol.py':'staged-protocol.py',
    'daily30-control.mjs':'daily30-control.mjs',
    'sealed-route-checks.py':'control-source-inputs/sealed-route-checks.py',
    'production_business_continuation.py':'production_business_continuation.py',
    'production_backup_custody.py':'production_backup_custody.py',
    'maintenance_backup.py':'maintenance_backup.py',
    'maintenance_migration.py':'maintenance_migration.py',
    'recovery_recipient.py':'recovery_recipient.py',
    'daily-engine.py':'control-source-inputs/maintenance-daily-engine.py',
    'backup-engine.py':'control-source-inputs/maintenance-backup-engine.py',
    'migration-control.mjs':'migration-control.mjs',
}


def require(ok, code): B.require(ok, 'PRODUCTION_V2_' + code)


class OwnerEvidence:
    """Root reads only an exact selected owner's private evidence tree."""
    def __init__(self, root, uid):
        require(os.geteuid() == 0 and type(uid) is int and uid > 0, 'READER_IDENTITY')
        self.root, self.uid = Path(root), uid
        self.reads = {}; self.directories = {}
        require(self.root.is_absolute() and '..' not in self.root.parts, 'READER_PATH')

    def read(self, relative, limit=65536):
        parts = Path(relative).parts
        require(bool(parts) and not Path(relative).is_absolute() and all(p not in ('.','..') for p in parts), 'MEMBER')
        handles = []
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        identity = lambda s:(s.st_dev,s.st_ino,s.st_uid,s.st_gid,s.st_mode)
        file_identity = lambda s:identity(s)+(s.st_nlink,s.st_size,s.st_mtime_ns,s.st_ctime_ns)
        try:
            fd = os.open('/', flags); handles.append((fd,None,'/',identity(os.fstat(fd))))
            all_parts = self.root.parts[1:] + parts[:-1]
            for index, part in enumerate(all_parts):
                child = os.open(part, flags, dir_fd=fd)
                row = os.fstat(child); private = index >= len(self.root.parts)-2
                handles.append((child,fd,part,identity(row))); fd = child
                require(stat.S_ISDIR(row.st_mode) and row.st_uid == (self.uid if private else 0)
                        and not row.st_mode & 0o022 and (not private or stat.S_IMODE(row.st_mode)==0o700), 'DIRECTORY')
            file = os.open(parts[-1], os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC, dir_fd=fd)
            try:
                before = os.fstat(file)
                require(stat.S_ISREG(before.st_mode) and before.st_uid==self.uid and before.st_nlink==1
                        and stat.S_IMODE(before.st_mode)==0o400 and 0<before.st_size<=limit, 'FILE')
                with os.fdopen(file,'rb',closefd=False) as stream: raw=stream.read(limit+1)
                require(len(raw)==before.st_size and file_identity(before)==file_identity(os.fstat(file))
                        ==file_identity(os.stat(parts[-1],dir_fd=fd,follow_symlinks=False)), 'FILE_CHANGED')
                token=(file_identity(before),B.sha(raw))
                require(relative not in self.reads or self.reads[relative]==token, 'EVIDENCE_CHANGED')
                self.reads[relative]=token
            finally: os.close(file)
            for handle,parent,name,expected in handles:
                require(identity(os.fstat(handle))==expected==identity(os.stat(name,dir_fd=parent,follow_symlinks=False)), 'DIRECTORY_CHANGED')
                path=str(Path('/proc/self/fd/'+str(handle)).resolve(strict=True))
                require(path not in self.directories or self.directories[path]==expected, 'DIRECTORY_REPLACED')
                self.directories[path]=expected
            return raw
        finally:
            for handle,_,_,_ in reversed(handles): os.close(handle)


def live(context):
    import production_release_context as A
    import production_owner_start as S
    require(type(context) is A.ReleaseContext and type(context.owner_start) is S.MaintenanceOwnerStart,
            'CONTEXT')
    owner=context.owner_start
    require(owner.server.custody is context.backup_custody and context.backup_custody.journal_recovery
            is context.journal_recovery and context.journal.plan['operationId']==owner.s['operationId'], 'CUSTODY_BINDING')
    owner.server.guard()
    require(owner.server.continuation and owner.server.ready is not None and owner.server.completed is None,
            'BUSINESS_PHASE')
    state=owner.resources.read_state(context.newer)
    require(owner.verify_ready(state)==owner.server.ready, 'DATABASES_CHANGED')
    return owner,state


def _finish(steps):
    while True:
        try: next(steps)
        except StopIteration as done: return done.value


def recovery_request(context):
    return _finish(recovery_request_steps(context))


def recovery_request_steps(context):
    """Export only exact encrypted backup/journal materials; never private keys."""
    owner,state=live(context)
    require(set(state['resources']['container'])=={'app-db','identity-db'}, 'RECOVERY_DATABASE_PHASE')
    yield 'export-source-verified'
    e=OwnerEvidence(owner.resources.root,owner.s['uid'])
    folder='launch0149-backup-'+str(uuid.UUID(owner.s['operationId']))+'/'
    request=Q.decode(e.read(folder+'recovery-request.json'))
    receipt=e.read(folder+'receipt.json');backup=Q.backup_receipt(receipt,owner.s['operationId'])
    envelope=e.read(folder+'backup-envelope.json');journal=e.read(folder+'journal-envelope.json')
    require(request==dict(format='ido-launch0149-recovery-request-v1',operationId=owner.s['operationId'],
        backupReceiptSha256=B.sha(receipt),backupEnvelopeSha256=B.sha(envelope),journalEnvelopeSha256=B.sha(journal)), 'RECOVERY_REQUEST')
    custody=context.backup_custody;custody.check()
    require(custody.receipt==receipt and custody.envelope==envelope
            and custody.journal_recovery.envelope==journal, 'ROOT_EXPORT_BINDING')
    files={}
    for role,row in backup['databases'].items():
        for suffix,limit,digest in (('.binding.json',65536,row['bindingSha256']),
                                 ('.dump.aesgcm',Q.LIMIT+28,row['sealedSha256'])):
            name=role+suffix;files[name]=e.read(folder+name,limit)
            require(B.sha(files[name])==digest,'RECOVERY_FILE')
    yield 'export-materials-verified'
    live(context)
    return dict(operationId=owner.s['operationId'],receipt=receipt,backupEnvelope=envelope,
                journalEnvelope=journal,files=files)


def accept_recovery(context, signed):
    return _finish(accept_recovery_steps(context, signed))


def accept_recovery_steps(context, signed):
    owner,state=live(context)
    require(set(state['resources']['container'])=={'app-db','identity-db'}, 'RECOVERY_DATABASE_PHASE')
    yield 'accept-source-verified'
    # The same root implementation performs signature/context verification; an
    # external JSON "success" flag never becomes migration permission.
    answer=context.backup_custody.handle(dict(mode='recovery-verify',data=Q.R.b64(signed)),
                                        owner.server.ready['databaseIds'])
    # Do not yield after custody publishes its proof until the final live check
    # succeeds. Otherwise recovery-status could authorize migration too early.
    live(context)
    require(Q.R.un64(answer)==b'VERIFIED', 'RECOVERY_REFUSED')
    return dict(status='independent-recovery-accepted',operationId=owner.s['operationId'],deploymentReady=False)


def verify_completed(context, state, command):
    """Re-read owner evidence and actual six-service/137-row ledger state."""
    owner,current=live(context)
    require(current==state and callable(command), 'COMPLETION_STATE')
    operation=owner.s['operationId'];e=OwnerEvidence(owner.resources.root,owner.s['uid'])
    token=str(uuid.UUID(operation));folder='launch0149-backup-'+token+'/'
    result=Q.decode(e.read('launch0149-business-'+token+'.json'))
    require(set(result)=={'format','operationId','ownerPid','runtimePins','result'}
        and result['format']=='ido-launch0149-business-result-v1' and result['operationId']==operation
        and result['ownerPid']==int(owner.server.ready['mainPid']) and result['runtimePins']==context.newer.pins,
        'RESULT_BINDING')
    receipt=e.read(folder+'receipt.json');backup=Q.backup_receipt(receipt,operation)
    context.backup_custody.check()
    require(context.backup_custody.proof is not None and context.backup_custody.receipt==receipt,
            'BACKUP_RECOVERY')
    require(context.journal_recovery.verified(receipt) is True, 'JOURNAL_RECOVERY')
    migration=e.read('launch0149-migration-'+token+'/verified.json');m=Q.decode(migration)
    require(result['result']['backup']==backup and result['result']['migration']==m
        and m['status']=='migration-applied-and-readback-verified' and m['operationId']==operation
        and m['backupReceiptSha256']==B.sha(receipt) and m['databaseIds']==owner.server.ready['databaseIds']
        and m['readback']['readOnly'] is True and m['readback']['ledgerRows']==137
        and result['result']['admissionOpened'] is False and result['result']['daily30Published'] is False,
        'MIGRATION_BINDING')
    service=result['result']['services']
    require(result['result']['sameOwner'] is True and result['result']['automaticReplay'] is False
        and service['status']=='real-six-services-ready-after-backup-and-migration'
        and service['databaseIdsUnchanged'] is True and service['admissionOpened'] is False
        and service['daily30Published'] is False, 'SERVICES_RECEIPT')
    for role,row in backup['databases'].items():
        require(row['containerId']==owner.server.ready['databaseIds'][role+'-db'], 'BACKUP_DATABASE')
        require(B.sha(e.read(folder+role+'.dump.aesgcm',Q.LIMIT+28))==row['sealedSha256']
                and B.sha(e.read(folder+role+'.binding.json'))==row['bindingSha256'], 'BACKUP_BYTES')
    D=context.newer.modules['linux-docker']
    plan=D.RUNTIME.render_template(owner.s['executionId'],owner.s['authoritySha256'])
    require(state['status']=='ready' and state['pending'] is None
        and set(state['resources']['container'])==set(plan['compose']['services'])
        and set(state['resources']['network'])==set(plan['networks'])
        and set(state['resources']['volume'])==set(plan['volumes']), 'RESOURCE_SET')
    import old_runtime_resources as resources
    def inspect_many(kind, identifiers):
        ids=resources.inspection_ids(identifiers)
        value=json.loads(command([kind,'inspect',*ids],seconds=15,limit=1048576))
        return resources.inspection_rows(value,kind,ids)
    observed={kind:inspect_many(kind,list(state['resources'][kind].values()))
              for kind in ('network','volume','container')}
    networks={r:observed['network'][i] for r,i in state['resources']['network'].items()}
    volumes={r:observed['volume'][i] for r,i in state['resources']['volume'].items()}
    containers={r:observed['container'][i] for r,i in state['resources']['container'].items()}
    network=networks['backend'];edge=containers['edge']
    endpoint=edge['NetworkSettings']['Networks'][network['Name']]
    proxy=D.RUNTIME.proxy_address(endpoint['IPAddress']);member=network['Containers'][edge['Id']]
    subnet=ipaddress.IPv4Network(network['IPAM']['Config'][0]['Subnet'])
    require(member['Name']==plan['compose']['services']['edge']['container_name']
        and member['IPv4Address']==proxy+'/'+str(endpoint['IPPrefixLen'])
        and ipaddress.IPv4Address(proxy) in subnet and endpoint['IPPrefixLen']==subnet.prefixlen,'EDGE_NETWORK')
    plan=D.RUNTIME.build_runtime_plan(owner.s['executionId'],proxy,owner.s['authoritySha256'])
    for role,value in networks.items():
        members={i:plan['compose']['services'][s]['container_name'] for s,i in state['resources']['container'].items()
                 if role in plan['compose']['services'][s]['networks']}
        D.verify_network(value,plan['networks'][role],members)
    for role,value in volumes.items():D.verify_volume(value,plan['volumes'][role])
    images=inspect_many('image',list(dict.fromkeys(s['image'] for s in plan['compose']['services'].values())))
    for role,value in containers.items():
        image=images[plan['compose']['services'][role]['image']]
        require(value['Id']==state['resources']['container'][role], 'CONTAINER_ID')
        require(image['Id']==plan['compose']['services'][role]['image'], 'IMAGE_ID')
        D.verify_container(value,plan,role,image,networks,volumes,running=True)
        if role.endswith('-db'):require(value['State']['Health']['Status']=='healthy','DATABASE_HEALTH')
    expected=json.loads(context.newer.files['operations/launch0149-ledger.json'])['ledger']
    require(len(expected)==137 and B.sha(B.canonical(expected))==m['readback']['ledgerSha256'], 'LEDGER_BINDING')
    env=plan['compose']['services']['app-db']['environment']
    sql="BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SELECT coalesce(json_agg(t ORDER BY id),'[]'::json) FROM (SELECT id,checksum FROM app_schema_migrations) t; COMMIT;"
    raw=command(['container','exec',state['resources']['container']['app-db'],'psql','-X','-qAt',
        '-v','ON_ERROR_STOP=1','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',sql],seconds=15,limit=65536)
    require(json.loads(raw)==expected, 'LIVE_LEDGER')
    live(context);require(owner.resources.read_state(context.newer)==state,'STATE_CHANGED')
    return dict(maintenanceVerified=True,operationId=operation,backupReceiptSha256=B.sha(receipt),
        migrationReceiptSha256=B.sha(migration),databaseIds=copy.deepcopy(owner.server.ready['databaseIds']),
        containerIds=copy.deepcopy(state['resources']['container']),actualLedgerRows=len(expected),
        independentRecoveryVerified=True,admissionOpened=False,daily30Published=False,deploymentReady=False)


def prepare_start(context, public_raw, authenticate_recipient, command, *, authenticate_release):
    """After handoff, initialize journal, attach custody and prepare one owner."""
    import production_owner_start as S
    import production_journal_recovery as J
    require(not hasattr(context,'owner_start') and hasattr(context,'owner_package'), 'START_ONCE')
    require(json.loads(context.owner_package['sources']['capsule.json'])['format']=='ido-launch0149-owner-entry-v2', 'V2_PACKAGE')
    # The enclosing root controller must already have the reviewed guardian,
    # platform actor and worker-restoration adapters, before any journal write.
    require(callable(authenticate_release) and authenticate_release(context) is True,'RELEASE_CONTROLLER_REQUIRED')
    provision=S.H.read(Path(__file__).with_name('host-journal-provision.py'))
    J.prepare(context,public_raw,authenticate_recipient,command,provision)
    custody=S.prepare_backup_custody(context,public_raw,authenticate_recipient)
    require(authenticate_release(context) is True,'RELEASE_CONTROLLER_CHANGED')
    context.owner_start=S.prepared_start(context,
        verify_completed=lambda state:verify_completed(context,state,command),custody=custody)
    return context.owner_start


if __name__ == '__main__': raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
