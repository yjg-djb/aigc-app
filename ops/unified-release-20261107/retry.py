"""Read-only binding to the exact failed attempt and successful operator recovery.
No local receipt creation and no mutation of historical operation files.
"""
import hashlib,json,re
from pathlib import Path
ATTEMPT='creation-review33-switch-20261107-v1'
ENTRY_SHA='f9c2b97ef6e727350e13b6c234552b9ca4dadefda1d932b181f00464b3d23273'
RECOVERY_SHA='5edd31e56172a5c606aee93ae728b9f797bf348775430e4d1d25c9e9e9c5b2bb'
ID='34bcd68236c945dcaa6c181b1d505867'
def require(ok,code='UNIFIED_RECOVERY_EVIDENCE_CHANGED'):
    if ok is not True:raise ValueError(code)
def sha(b):return hashlib.sha256(b).hexdigest()
def verify(host,expected_scope):
    C=host.C;host.lease();folder=C.PRIVATE/ATTEMPT;C.directory(folder)
    read=lambda n:C.read(folder/(n+'.json'),mode=0o400)
    value=lambda n:json.loads(read(n))
    require(sha(C.read(folder/'maintenance.py',mode=0o400))==ENTRY_SHA,'UNIFIED_FAILED_RUNNER_CHANGED')
    original=read('intent');intent=json.loads(original)
    require(intent['scope']=={**expected_scope,'operation':ATTEMPT} and intent['progressSha256']==sha(host.initial_raw))
    require(value('failure')==dict(phase='migrate-closed-database',code='UNIFIED_SCHEMA_HELPER_CHANGED',automaticRetry=False))
    require(all(not (folder/(n+'.json')).exists() and not (folder/(n+'.json')).is_symlink()
        for n in ('complete','schema-installed','schema-transaction-rolled-back','new-selected','after-start-claim','recovery-required','incident-recovery-failed')))
    require(value('before-start-claim')==dict(unit='ido-mobile-candidate-v1.service',runtime='before'))
    require(value('recovered-old')==host.complete_record('before'))
    require(value('incident-ledger-verified')==dict(schema='0138_designer_order_intents',fullLedgerVerified=True,readOnly=True))
    require(value('incident-recovery-complete')==dict(runtime='before',servicesHealthy=True,admissionOpen=True,
        schema='0138_designer_order_intents',fullLedgerVerified=True,migrationsExecuted=0,databasesRestored=False))
    removed=value('incident-helper-removed')
    require(set(removed)=={'container','started','volumeRemoved'} and re.fullmatch('[a-f0-9]{64}',removed['container']) is not None
        and removed['started'] is False and removed['volumeRemoved'] is False)
    recovery=value('incident-recovery-intent');host.window.validate_clock(recovery['started'])
    require(recovery==dict(format='unified-created-helper-recovery-v1',originalIntentSha256=sha(original),controllerSha256=RECOVERY_SHA,
        started=recovery['started'],windowSeconds=900,startLimit=1,onlyRuntime='before',helperId=removed['container'],migrationAllowed=False,databaseRestore=False))
    for name in ('ido-unified-schema-'+ID,'ido-unified-schema-'+ID+'-read-only-recovery'):
        require(not C.docker(['container','ls','-aq','--filter','name=^/'+name+'$']).strip(),'UNIFIED_RECOVERY_HELPER_REMAINS')
    return True
