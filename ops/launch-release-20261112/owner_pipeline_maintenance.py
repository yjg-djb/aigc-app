"""Selected adapter for UUID-isolated local rehearsal ONLY, never host rollout.

Existing backup/migration/service code runs on the object created by the original
runner. Only the root-owned capsule selects this adapter and its fixture inputs.
"""
import importlib.util
import json
import os
from pathlib import Path
import re
import sys


def prepare(package,client,inputs,plan):
    package.recheck()
    config=json.loads(package.sources['pipeline-config.json'])
    assert config['fixtureOnly'] is True and config['executionId']==plan['executionId']
    assert config['root']==str(inputs.root)
    root=package.path.parent
    sys.path.insert(0,str(root))  # This exact, sealed member set was authenticated.
    spec=importlib.util.spec_from_file_location('same_owner_backup_fixture',root/'test_maintenance_backup_linux.py')
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    class Continuation:
        def __init__(self):self.cleanups=[];self.called=False
        def __call__(self,owner):
            assert not self.called and owner.inputs is inputs and owner.phase.operation==plan['operationId']
            self.called=True
            client.request('continue',owner.journal.snapshot)
            record=Path(config['stateDirectory'])/'pipeline-result.json'
            def write(value):
                raw=json.dumps(value,sort_keys=True,separators=(',',':')).encode()
                fd=os.open(record,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o400)
                with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
            try:
                result=module.run(None,inputs,owner.journal,config,active_owner=owner,cleanup_later=self.cleanups.append)
                assert owner.phase.value['phase']=='services-ready'
                result.update(ownerPid=os.getpid(),ownerOperation=owner.phase.operation,
                    sameRunnerOwner=True,servicesReadyBeforeStop=True,fixtureOnly=True)
                package.recheck();write(result)
                client.request('completed',owner.journal.snapshot)
            except Exception as error:
                if not record.exists():
                    code=str(error) if re.fullmatch('[A-Z0-9_]{1,100}',str(error)) else type(error).__name__
                    write(dict(status='failed',code=code,ownerPid=os.getpid(),ownerOperation=owner.phase.operation,
                        fixtureOnly=True,automaticReplay=False,migrationEvidence=getattr(error,'migrationEvidence',None)))
                raise
        def close(self):
            for cleanup in reversed(self.cleanups):cleanup()
    return Continuation()
