"""Read only the failed activation's bound runtime and fixed aggregate database checks.
Never calls check/apply/stage, closes admission, starts services or changes business data.
The existing maintenance lock is acquired briefly; its bytes are not changed.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import types

SCRIPT=Path('/var/tmp/ido-materials-switch-427a178594a4/run.py')
SCRIPT_SHA='05af753d71d5df5167148eef8d630c35b35e82c591e39cea723c9e75bb94ebe1'
JOB='ido-materials-switch-427a178594a4.service'


def require(value,code='MATERIALS_DIAGNOSTIC_REFUSED'):
    if value is not True:raise ValueError(code)


def safe_code(error):
    value=str(error)
    return value if re.fullmatch('[A-Z0-9_]{1,100}',value) else type(error).__name__


def inspect_host(host,S,M):
    result=dict(status='materials-readonly-diagnostic',serviceActions=0,databaseWrites=0)
    def step(name,operation):
        try:result[name]=dict(ok=True,value=operation());return True
        except Exception as error:result[name]=dict(ok=False,code=safe_code(error));return False
    step('selectedRuntime',host.selected)
    step('admissionOpen',host.admission)
    # Existence flags only: do not read backups, keys or raw application logs.
    result['activationRecords']={name:(host.folder/(name+'.json')).exists() for name in
        ('intent','database-backup','schema-install-claim','schema-verified','stop-claim','complete','failure','recovered-old','recovery-required')}
    def bind():
        host.db.binding(host.reader.read());return True
    if not step('databaseBinding',bind):
        def binding_checks():
            state=host.reader.read()
            runtimes=[r for r in host.runtimes.values() if r['manifest']['newTemplateSha256']==state.get('runtimeTemplateSha256')]
            checks=dict(oneRuntime=len(runtimes)==1,ownerReady=state.get('status')=='ready',noPendingTransition=state.get('pending') is None)
            identifier=state.get('resources',{}).get('container',{}).get('app-db')
            checks['validContainerId']=type(identifier) is str and re.fullmatch('[a-f0-9]{64}',identifier) is not None
            if len(runtimes)==1 and checks['validContainerId']:
                v=host.C.inspect('container',identifier);r=runtimes[0]
                checks.update(idMatches=v['Id']==identifier,imageMatches=v['Image']==r['template']['compose']['services']['app-db']['image'],
                    running=v['State']['Running'] is True,notOomKilled=v['State']['OOMKilled'] is False,
                    deploymentMatches=v['Config']['Labels'].get('io.ido.mobile-candidate-deployment')==host.db_module.ID,
                    roleMatches=v['Config']['Labels'].get('io.ido.mobile-candidate-role')=='app-db',
                    validRestartCount=type(v['RestartCount']) is int and v['RestartCount']>=0,
                    validStartedAt=type(v['State']['StartedAt']) is str and bool(v['State']['StartedAt']))
            return checks
        step('databaseBindingChecks',binding_checks)
        return result
    if not step('databaseIdentity',host.live_review):return result
    def counters():
        value=host.db.database(host.db_module.IDLE_SQL)
        require(set(value)==host.db_module.IDLE_KEYS and all(type(n) is int and n>=0 for n in value.values()),'MATERIALS_DIAGNOSTIC_COUNTER_SHAPE')
        return value
    step('pendingWork',counters)
    def pending():
        value=host.db.database(S.PENDING_SQL)
        require(set(value)=={'pendingIntents'} and type(value['pendingIntents']) is int and value['pendingIntents']>=0,'MATERIALS_DIAGNOSTIC_COUNTER_SHAPE')
        return value
    step('generationIntents',pending)
    def overlays():
        value=M.query(host,M.PRESENT)
        require(set(value)=={'materials','receipts'} and all(type(v) is bool for v in value.values()),'MATERIALS_DIAGNOSTIC_SCHEMA_SHAPE')
        return value
    step('schemaPresence',overlays)
    host.lease()
    return result


def read_controller():
    require(os.geteuid()==0 and socket.gethostname().split('.')[0]=='ido-staging-app-01','MATERIALS_DIAGNOSTIC_WRONG_HOST')
    directory=SCRIPT.parent.lstat()
    require(stat.S_ISDIR(directory.st_mode) and directory.st_uid==0 and stat.S_IMODE(directory.st_mode)==0o700,'MATERIALS_DIAGNOSTIC_DIRECTORY')
    fd=os.open(SCRIPT,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
    try:
        meta=os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and meta.st_uid==0 and stat.S_IMODE(meta.st_mode)==0o400 and meta.st_nlink==1 and meta.st_size==107073,'MATERIALS_DIAGNOSTIC_SCRIPT')
        with os.fdopen(fd,'rb',closefd=False) as stream:raw=stream.read(107074)
        require(hashlib.sha256(raw).hexdigest()==SCRIPT_SHA,'MATERIALS_DIAGNOSTIC_SCRIPT_CHANGED')
        return raw
    finally:os.close(fd)


def main():
    raw=read_controller()
    P=types.ModuleType('sealed_materials_readonly');P.__file__=str(SCRIPT)
    exec(compile(raw,str(SCRIPT),'exec'),P.__dict__)
    value,files=P.payload()
    D=P.load('diag_derive',files['derive-runtime.py'],'/sealed-materials/derive-runtime.py')
    derive=D.derive;D.derive=lambda read:derive(read,files['edge-material-response.mjs'])
    C=P.load('diag_common',files['deployment-common.py'],Path(D.BEFORE)/'operations/deployment-common.py')
    C.target();C.directory(C.PRIVATE)
    lock=(C.PRIVATE/'lock').lstat()
    require(stat.S_ISREG(lock.st_mode) and lock.st_uid==0 and lock.st_size==0 and stat.S_IMODE(lock.st_mode)==0o600,'MATERIALS_DIAGNOSTIC_LOCK_REQUIRED')
    expected=D.derive(lambda n:C.read(Path(D.BEFORE)/n))
    require(D.sha(expected['ai-deployment-manifest.json'])==value['runtimeManifestSha256'],'MATERIALS_DIAGNOSTIC_RUNTIME_CHANGED')
    S=P.load('diag_switch',files['switch.py'],'/sealed-materials/switch.py')
    M=P.load('diag_database',files['rollout-database.py'],'/sealed-materials/rollout-database.py')
    M.CHECKSUMS=value['schemaChecksums'];S.DATABASE=M
    base=P.load('diag_base',files['management/switch-management-login-runtime.py'],'/sealed-materials/base.py')
    host=S.host_class(base,D,expected,files,C,None,None)()
    try:
        print(json.dumps(inspect_host(host,S,M),sort_keys=True))
    finally:host.close()


if __name__=='__main__':
    try:main()
    except Exception as error:print(json.dumps(dict(status='materials-diagnostic-failed',code=safe_code(error),serviceActions=0,databaseWrites=0)))
