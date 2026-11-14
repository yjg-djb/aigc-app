"""Real six-service handoff fixture; manager observations explicitly synthetic."""
import json
import os
from pathlib import Path
import types
import uuid
from unittest.mock import patch


def run(owner,B,config,helpers,identity,actor,source):
    import release_activation as A
    from test_real_services import API,LABEL,canonical,sha
    case=config['realServicesCase'];identifier=config['executionId'];ids=owner.report()['databaseIds']
    old_invocation=os.environ.get('INVOCATION_ID');os.environ['INVOCATION_ID']=uuid.uuid4().hex
    grant_path=Path('/external/runtime-grant.json');name='ido-staged-test-'+identifier+'-runtime-grant'
    helpers[name]=(LABEL,identifier);requests=[]
    process=A.process_identity()
    manager=dict(Id=A.MAIN,MainPID=str(process['pid']),InvocationID=process['invocationId'],Type='exec',
        NotifyAccess='main',WatchdogUSec='5min',RuntimeMaxUSec='infinity',ActiveState='active',SubState='running',Restart='no',
        NeedDaemonReload='no',KillMode='mixed',User='ecs-user',FragmentPath='/fixture/main.service',
        DropInPaths='/fixture/staged.conf',unitFilesSha256=sha(b'explicit-synthetic-manager-not-host-evidence'))
    def request(value):
        requests.append(value)
        program="""import fs from 'node:fs';const raw=fs.readFileSync(0);const d='/external';
const s=fs.lstatSync(d);if(!s.isDirectory()||s.uid!==0||(s.mode&0o022))throw Error('ROOT_GRANT_DIRECTORY');
const fd=fs.openSync(d+'/runtime-grant.json',fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o444);
try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
const parent=fs.openSync(d,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);fs.fsyncSync(parent);fs.closeSync(parent);"""
        B.command(B.DOCKER+['run','--rm','--pull=never','-i','--name',name,'--label',LABEL+'='+identifier,
            '--network','none','--read-only','--user','0:0','--cap-drop','ALL','--security-opt','no-new-privileges',
            '--mount','type=bind,src='+config['external']['paths']['external']+',dst=/external',
            '--entrypoint','node',API,'--input-type=module','-e',program],canonical(value),timeout=30,limit=4096)
        if case=='runtime-lost-ack':raise ValueError('FIXTURE_RUNTIME_GRANT_REPLY_LOST')
    try:
        try:
            result=A.handoff_runtime(owner,grant_path=grant_path,request_grant=request,observe_manager=lambda:dict(manager))
        except A.ActivationFailure as error:
            assert case=='runtime-lost-ack' and str(error)=='FIXTURE_RUNTIME_GRANT_REPLY_LOST'
            assert error.admissionClosed and error.stopConfirmed and owner.gate.verify() is False
            assert len(requests)==1 and owner.activation.runtime is None and grant_path.exists()
            return dict(status='runtime-lost-ack-closed-and-stopped',code=str(error),rootGrantRetained=True,
                stopConfirmed=True,automaticReplay=False,syntheticManager=True,productionSystemdVerified=False)
        assert case=='runtime-success' and len(requests)==1
        owner.check();assert owner.report()['sameProcessRuntimeHandoff'] is True
        # Actual authorized daily30 publisher creates a NEW release. The old
        # deployment's verify must reject that version; runtime health must pass.
        operation=str(uuid.uuid4())
        def guard(action):owner.external_guard(action);return True
        proxy=types.SimpleNamespace(guard=owner.guard,operation_guard=guard,credentials=owner.credentials,
            journal=owner.journal,phase=types.SimpleNamespace(operation=operation),report=owner.report)
        for mode in ('plan','apply','verify'):
            helpers['ido-launch0149-policy-'+uuid.UUID(operation).hex+'-'+mode]=('io.ido.launch0149.policy',operation)
        plan=A.transport(proxy,B.command,API,source,identity,actor,'隔离演练：交接后的合法政策发布','plan')['plan']
        published=A.transport(proxy,B.command,API,source,identity,actor,'隔离演练：交接后的合法政策发布','apply',plan)
        assert published['status']=='policy-applied' and published['replayed'] is False,published
        path=Path('/proc/self/fd/'+str(owner.phase.directory)).resolve()/('launch0149-activation-'+owner.phase.operation)
        original=json.loads((path/'plan.json').read_bytes())
        old=A.transport(proxy,B.command,API,source,identity,actor,'隔离演练：旧版本回读','verify',original)
        assert old['status']=='policy-failed' and old['code']=='DAILY30_CURRENT_POLICY_CHANGED',old
        after=A.transport(proxy,B.command,API,source,identity,actor,'隔离演练：新版本回读','verify',plan)
        assert after['status']=='policy-verified',after
        future=owner.phase.value['expiresAt']+1
        with patch.object(A.time,'time',lambda:future):
            owner.check();assert owner.report()['admissionOpen'] and owner.report()['databaseIds']==ids
        owner.stop();assert owner.gate.verify() is False and owner.phase.value['phase']=='stopped'
        return dict(status='runtime-handoff-and-post-release-policy-passed',handoff=result,
            actualLaterPolicyPublished=True,oldPolicyVerificationRefused=old['code'],newPolicyVerified=True,
            maintenanceExpirySimulated=True,thirtyMinuteSoak=False,realServiceHealthAfterExpiry=True,
            rootGrantMetadataVerified=True,sameProcessAndDatabaseIds=True,stoppedAndGateClosed=True,
            syntheticManager=True,productionSystemdVerified=False,coldStartVerified=False)
    finally:
        if old_invocation is None:os.environ.pop('INVOCATION_ID',None)
        else:os.environ['INVOCATION_ID']=old_invocation
