"""Local fixture ONLY: same original owner through activation and real root grant."""
import json
import os
from pathlib import Path
import sys

def prepare(package,client,inputs,plan):
    package.recheck();config=json.loads(package.sources['pipeline-config.json'])
    assert config['fixtureOnly'] is True and config['executionId']==plan['executionId'] and config['root']==str(inputs.root)
    sys.path.insert(0,str(package.path.parent))
    import test_maintenance_backup_linux as B
    import test_policy_admission as P
    import release_activation as A
    import root_runtime_control as C
    A.MAIN=config['release']['ownerUnit'];A.SERVICE_USER=config['release']['user']
    directory=Path(config['stateDirectory'])
    def write(name,value):
        raw=A.B.canonical(value)
        fd=os.open(directory/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o400)
        with os.fdopen(fd,'wb') as out:out.write(raw);out.flush();os.fsync(out.fileno())
    class Continuation:
        def __init__(self):self.cleanups=[];self.owner=None;self.root=None
        def runtime_guard(self,state):
            package.recheck();owner=self.owner
            if owner is None or owner.activation is None or owner.activation.runtime is None:return False
            assert state==owner.journal.snapshot and owner.phase.operation==plan['operationId']
            owner.activation.runtime.guard();return True
        def __call__(self,owner):
            assert self.owner is None and owner.inputs is inputs
            self.owner=owner;client.request('continue',owner.journal.snapshot)
            def after(active,backup_module,cfg,backup,migration,services,helpers,read_journal):
                assert active is owner and owner.phase.value['phase']=='services-ready'
                write('pipeline-result.json',dict(status='passed',backup=backup,migration=migration,services=services,
                    ownerPid=os.getpid(),ownerOperation=owner.phase.operation,sameRunnerOwner=True,
                    servicesReadyBeforeStop=True,fixtureOnly=True))
                client.request('completed',owner.journal.snapshot)
                self.root=C.Client(config['release']['endpoint'],owner.phase.operation)
                def handoff(active):
                    result=self.root.handoff(active)
                    write('release-handoff.json',result)
                    return result
                value=P.run(owner,backup_module,dict(cfg,realServicesCase='runtime-success'),migration,helpers,read_journal,
                    controls=dict(open=lambda:self.root.request('open'),close=lambda:self.root.close_admission(owner.gate),runtime=handoff))
                write('release-result.json',value);return services
            try:
                B.run(None,inputs,owner.journal,config,active_owner=owner,cleanup_later=self.cleanups.append,after_services=after)
            except BaseException as error:
                import re,traceback
                code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else type(error).__name__
                value=dict(status='failed',code=code,automaticReplay=False,
                    frames=[dict(file=Path(f.filename).name,line=f.lineno,function=f.name) for f in traceback.extract_tb(error.__traceback__)])
                if type(error) is AssertionError and len(error.args)==1 and type(error.args[0]) is dict:
                    detail=error.args[0]
                    if set(detail)<={'code','frames','diagnostics','mismatches'}:value['serviceRefusal']=detail
                    if set(detail)<={'code','http','policyRefusals'} and type(detail.get('code')) is str and re.fullmatch('[A-Z0-9_]{1,100}',detail['code']):
                        value['code']=detail['code']
                write('release-failure.json',value)
                raise
        def close(self):
            if self.root is not None:self.root.close()
            for cleanup in reversed(self.cleanups):cleanup()
    return Continuation()
