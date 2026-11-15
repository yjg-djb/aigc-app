"""Same-owner local activation fixture; no production writer authority."""
import ast
import hashlib
import http.client
import json
from pathlib import Path
import re
import socket
import time
import types
import uuid

ROUTES=('checkout_health','account_deletion_health','unified_route_health','material_edge_health',
    'recommendation_health','management_domain_health','mainline_route_health','customization_health',
    'photo_route_health','viewing_history_health','crowdfunding_health','model_card_edge_health')


def sources(root,modules):
    return {**{name:modules/name for name in ('release_activation.py','daily30-control.mjs','test_policy_admission.py','test_runtime_handoff_continuous.py')},
        'sealed-route-checks.py':root/'.tmp/creation-display-release-20261111-v1/sealed/switch.py'}


def run(owner,B,config,migration,helpers,read_journal,*,controls=None):
    import release_activation as A
    from test_real_services import API,LABEL,canonical,sha
    identifier=config['executionId'];case=config['realServicesCase'];actor=str(uuid.uuid4())
    ids=owner.report()['databaseIds'];env=owner.plan['compose']['services']['app-db']['environment']
    def sql(statement):
        return owner.D.bounded_command(['exec','-i',ids['app-db'],'psql','-X','-U',env['POSTGRES_USER'],
            '-d',env['POSTGRES_DB'],'-At','-v','ON_ERROR_STOP=1','-c',statement])
    # This fixture actor is a real active platform account with DB-backed roles;
    # not a production administrator or an authentication bypass in daily30.
    sql("INSERT INTO profiles(id,identity_issuer,identity_subject,display_name,account_domain) VALUES ('"+actor+"','https://synthetic.invalid','"+actor+"','Local activation fixture','platform');"
        "INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) VALUES ('"+actor+"','platform','https://synthetic.invalid','"+actor+"','Local activation fixture');"
        "INSERT INTO platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES ('"+actor+"','super_admin','active','"+actor+"','Isolated activation fixture');")
    identity=migration['result']['identity'];source=Path('/backup-inputs/daily30-control.mjs').read_bytes()
    calls=[];snapshots=[];observations=[];fault={};opened=0;closed=0;workers=0
    for mode in ('plan','apply','verify'):
        name='ido-launch0149-policy-'+uuid.UUID(owner.phase.operation).hex+'-'+mode
        helpers[name]=('io.ido.launch0149.policy',owner.phase.operation)
    def execute(mode,plan):
        calls.append(mode)
        def transport(argv,*args,**kwargs):
            assert argv[:3]==['docker','--host','unix:///var/run/docker.sock']
            return B.command(B.DOCKER+argv[3:],*args,**kwargs)
        result=A.transport(owner,transport,API,source,identity,actor,'本机隔离演练：每日30次政策',mode,plan)
        if mode=='apply' and case=='policy-lost-ack':
            assert result['status']=='policy-applied' and result['replayed'] is False,result
            raise ValueError('FIXTURE_POLICY_RESPONSE_LOST')
        if result.get('status')=='policy-failed':snapshots.append(dict(mode=mode,result=result))
        return result
    # A real denied platform actor must produce no publication before the main
    # single-use coordinator claim. No mutation is performed by its plan path.
    sql("UPDATE platform_admin_role_assignments SET status='revoked' WHERE user_id='"+actor+"';")
    denied=execute('plan',None)
    assert denied['status']=='policy-failed' and denied['code']=='DAILY30_PERMISSION_REQUIRED',denied
    sql("UPDATE platform_admin_role_assignments SET status='active' WHERE user_id='"+actor+"';")
    calls.clear()
    baseline=json.loads(sql("SELECT json_build_object('releases',(select count(*) from ai_experience_policy.releases),'audit',(select count(*) from platform_admin_audit_events));"))
    gate=owner.gate;gate_dir=config['root']+'/admission';gate_name='ido-staged-test-'+identifier+'-gate'
    helpers[gate_name]=(LABEL,identifier)
    def change_gate(opened_state):
        nonlocal opened,closed
        if controls is not None:
            controls['open' if opened_state else 'close']()
            assert gate.verify() is opened_state
            if opened_state:opened+=1
            else:closed+=1
            return
        current=gate.verify()
        if not opened_state and current is False:
            closed+=1;return
        assert current is (not opened_state)
        program="""import fs from 'node:fs';const v=JSON.parse(fs.readFileSync(0,'utf8'));const d='/admission';
const s=fs.lstatSync(d);if(!s.isDirectory()||s.uid!==0||(s.mode&0o022))throw Error('GATE_DIRECTORY');
const file=d+'/open.json',record=Buffer.from(v.record,'base64');
if(v.open){if(fs.readdirSync(d).length)throw Error('GATE_NOT_EMPTY');const fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o444);try{fs.writeFileSync(fd,record);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
else{const s=fs.lstatSync(file);if(!s.isFile()||s.uid!==0||s.nlink!==1||(s.mode&0o777)!==0o444||!fs.readFileSync(file).equals(record))throw Error('GATE_RECORD');fs.unlinkSync(file);}
const fd=fs.openSync(d,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY);fs.fsyncSync(fd);fs.closeSync(fd);
console.log(JSON.stringify({status:'gate-written',open:v.open}));"""
        import base64
        result=json.loads(B.command(B.DOCKER+['run','--rm','--pull=never','-i','--name',gate_name,'--label',LABEL+'='+identifier,
            '--network','none','--read-only','--user','0:0','--cap-drop','ALL','--security-opt','no-new-privileges',
            '--mount','type=bind,src='+gate_dir+',dst=/admission','--entrypoint','node',API,'--input-type=module','-e',program],
            canonical(dict(open=opened_state,record=base64.b64encode(gate.RECORD).decode())),timeout=30,limit=4096))
        assert result==dict(status='gate-written',open=opened_state) and gate.verify() is opened_state
        if opened_state:opened+=1
        else:closed+=1
    record=Path('/var/lib/ido-mobile-candidate-v1')/('launch0149-migration-'+owner.phase.operation)/'verified.json'
    raw=record.read_bytes()
    def authenticate(value):
        return record.read_bytes()==raw and {r:value['containers'][r]['id'] for r in ids}==ids
    def restore_workers():
        nonlocal workers
        workers+=1
        if case=='policy-stale':
            sql('UPDATE ai_experience_policy.state SET revision=revision+1 WHERE singleton=true;')
        # There are no production background units in this isolated fixture.
        return dict(evidenceSha256=sha(b'isolated-no-background-writers'),scope='empty-isolated-fixture',productionWorkersRestored=False)
    health_module=owner._promotion_modules()['linux-health']
    def request(method,path,headers=None,limit=65536):
        assert method in ('GET','POST') and path.startswith('/api/') and '\r' not in path and '\n' not in path
        deadline=time.monotonic()+5;connection=None;response=None
        try:
            raw=socket.create_connection(('127.0.0.1',18443),timeout=5)
            connection=owner.health.context.wrap_socket(raw,server_hostname='staging.fcztcx.com')
            assert sha(connection.getpeercert(binary_form=True))==owner.health.leaf
            entries={'Host':'staging.fcztcx.com','Connection':'close','Accept-Encoding':'identity',**(headers or {})}
            if method=='POST':entries['Content-Length']='0'
            connection.sendall((method+' /mobile-candidate/app-api'+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in entries.items())+'\r\n').encode('ascii'))
            wrapped=health_module.ResponseSocket(connection,deadline);response=http.client.HTTPResponse(wrapped,method=method)
            response.begin();wrapped.reader.headers=False
            body=response.read(limit+1);assert len(body)<=limit and not response.headers.defects
            observations.append(dict(method=method,path=path,headers=headers or {},status=response.status,bodySha256=sha(body)))
            return response.status,body,response.headers.get('cache-control')
        except (OSError,http.client.HTTPException) as error:
            observations.append(dict(method=method,path=path,headers=headers or {},transportFailure=type(error).__name__))
            raise ValueError('ACCEPTANCE_HTTP_TRANSPORT_FAILED') from None
        finally:
            if response:response.close()
            if connection:connection.close()
    def verify_routes():
        if case=='admission-route-failure':
            # Real service outage after opening; the unchanged HTTP checks must
            # reject it, and the coordinator must close the gate before stopping.
            owner.D.bounded_command(['container','stop','--time','2',owner.phase.value['containers']['agent']['id']])
            state=json.loads(owner.D.bounded_command(['container','inspect',owner.phase.value['containers']['agent']['id']]))[0]['State']
            assert state['Running'] is False and state['Status']=='exited' and state['ExitCode']==143
            fault.update(agentStopped=True,exitCode=state['ExitCode'])
        host=types.SimpleNamespace(runtimes={'after':{'manifest':{'apiSourceCommit':owner.plan['compose']['services']['api']['environment']['APP_RELEASE_SHA']}}})
        host.https=lambda *a,**k:request(*a,**k)[:2]
        host.https_cache=lambda *a,**k:(lambda v:(v[0],v[2]))(request(*a,**k))
        tree=ast.parse(Path('/backup-inputs/sealed-route-checks.py').read_bytes())
        factory=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='host_class')
        klass=next(n for n in factory.body if isinstance(n,ast.ClassDef))
        methods={n.name:n for n in klass.body if isinstance(n,ast.FunctionDef) and n.name in ROUTES}
        assert set(methods)==set(ROUTES)
        def require(ok,code):
            if not ok:raise ValueError(code)
        namespace=dict(require=require,json=json,re=re,D=types.SimpleNamespace(canonical=canonical),
            CAPABILITIES=dict(contract='commerce-checkout-v2',direct=True,cart=True,submissionIntents=True))
        done=[]
        for name in ROUTES:
            exec(compile(ast.Module(body=[methods[name]],type_ignores=[]),'original-sealed-route-checks','exec'),namespace)
            types.MethodType(namespace[name],host)();done.append(name)
        for family in ('wearable','vehicle-product'):
            for path,expected in [(f'/api/ai/{family}/sources/{kind}/00000000-0000-4000-8000-000000000000/content',401) for kind in ('work','favorite','cart')]+[(f'/api/ai/{family}/source-media/content',401),(f'/api/ai/{family}/source-media/content?access_token='+('A'*43),404)]:
                status,_,cache=request('GET',path);require(status==expected and cache=='private, no-store','PRIVATE_IMAGE_ACCEPTANCE_FAILED')
        status,body,_=request('GET','/api/agent-runtime/api/v1/mobile-contract/manifest');v=json.loads(body)
        require(status==200 and v['managed_service_admission']=={'mode':'internal-test'} and v['real_user_traffic_allowed'] is False,'INTERNAL_ADMISSION_CHANGED')
        for route,version in (('wearable-display','wearable_display_v1'),('vehicle-catalog-film','vehicle_catalog_film_v1')):
            status,body,_=request('GET','/api/agent-runtime/api/v1/mobile-contract/'+route)
            require(status==200 and json.loads(body)==dict(version=version,available=True),'AGENT_CAPABILITY_CHANGED')
        counts=json.loads(sql("select json_build_object('modelCalls',(select count(*) from agent_model_invocations),'generationJobs',(select count(*) from ai_generation_jobs),'ledgerRows',(select count(*) from app_schema_migrations));"))
        assert counts==dict(modelCalls=0,generationJobs=0,ledgerRows=137),counts
        return dict(status='all-required-routes-verified',originalGroups=done,http=observations,privateImagesChecked=10,
            internalTestAdmissionRetained=True,counts=counts)
    kwargs=dict(actor=actor,execute=execute,authenticate=authenticate,read_journal=read_journal,restore_workers=restore_workers,
        open_gate=lambda:change_gate(True),close_gate=lambda:change_gate(False),verify_routes=verify_routes)
    try:
        result=A.activate(owner,**kwargs)
        assert case in ('admission-success','runtime-success','runtime-lost-ack') and owner.report()['admissionOpen'] is True
        assert calls.count('apply')==1 and opened==1 and workers==1 and owner.report()['databaseIds']==ids
        owner.check()
        final=json.loads(sql("SELECT json_build_object('releases',(select count(*) from ai_experience_policy.releases),'audit',(select count(*) from platform_admin_audit_events));"))
        assert final['releases']==baseline['releases']+1 and final['audit']==baseline['audit']+3,(baseline,final)
        if case.startswith('runtime-'):
            if controls is not None:return dict(activation=result,runtime=controls['runtime'](owner))
            from test_runtime_handoff_continuous import run as run_handoff
            return dict(activation=result,runtime=run_handoff(owner,B,config,helpers,identity,actor,source))
        owner.stop();assert gate.verify() is False and owner.phase.value['phase']=='stopped'
        return dict(status='continuous-policy-admission-passed',result=result,deniedActor=denied,publicationDelta=1,auditDelta=3,
            stoppedAfterAcceptance=True,gateClosedBeforeStop=True,databaseIdsUnchanged=True,fixtureWorkersOnly=True)
    except A.ActivationFailure as error:
        assert case in ('admission-route-failure','policy-lost-ack','policy-stale'),dict(code=str(error),http=observations,policyRefusals=snapshots)
        assert error.stopConfirmed and error.admissionClosed and error.failureRecordConfirmed and gate.verify() is False
        folder=Path(error.record)
        assert (folder/'policy-dispatch.json').exists() and (folder/'failure.json').exists() and not (folder/'verified.json').exists()
        assert record.read_bytes()==raw and calls.count('apply')==1
        if case=='policy-lost-ack':assert opened==0 and workers==0 and str(error)=='FIXTURE_POLICY_RESPONSE_LOST'
        elif case=='policy-stale':
            assert opened==0 and workers==1 and str(error)=='ACTIVATION_POLICY_READBACK'
            assert any(row['result'].get('code')=='DAILY30_CURRENT_POLICY_CHANGED' for row in snapshots)
        else:
            assert opened==1 and workers==1 and fault==dict(agentStopped=True,exitCode=143)
            failed_http=any(row.get('status') in (502,503) for row in observations)
            transport_failed=(str(error)=='ACCEPTANCE_HTTP_TRANSPORT_FAILED' and any(
                row['path']=='/api/agent-runtime/api/v1/mobile-contract/manifest'
                and row.get('transportFailure') in ('TimeoutError','RemoteDisconnected','ConnectionResetError') for row in observations))
            assert failed_http or transport_failed,(str(error),observations)
        return dict(status='continuous-activation-failure-stopped',case=case,code=str(error),gateClosed=True,stopConfirmed=True,
            policyDispatchRetained=True,migrationRecordRetained=True,automaticReplay=False,http=observations,deniedActor=denied,
            publicationAttempts=calls.count('apply'),gateOpenAttempts=opened,policyRefusals=snapshots,fault=fault)
