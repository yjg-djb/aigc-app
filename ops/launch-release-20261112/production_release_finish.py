"""Mandatory same-owner policy/HTTP/runtime continuation after root DB acceptance.

The root guardian supplies the real platform actor and restores authenticated
workers. Missing callbacks refuse; no empty worker receipt or test actor exists.
"""
import copy
import json
import os
from pathlib import Path
import re
import uuid

import maintenance_backup as B
import production_http_acceptance as HTTP
import release_activation as A
import root_runtime_control as ROOT

REASON='上线启用创作与展示共用每日30次'


def require(ok,code):B.require(ok,'RELEASE_FINISH_'+code)


def endpoint(operation):return Path('/run')/('ido-launch0149-runtime-'+uuid.UUID(operation).hex)


def configuration(value,operation):
    require(type(value) is dict and set(value)=={'status','operationId','actor','reason'}
        and value['status']=='release-configuration' and value['operationId']==operation
        and str(uuid.UUID(value['actor']))==value['actor'] and value['reason']==REASON,'CONFIGURATION')
    return copy.deepcopy(value)


def workers(value,operation,pins):
    require(type(value) is dict and set(value)=={'status','operationId','runtimePins','evidenceSha256',
        'actualUnitsVerified','legacyRetentionSuppressed'} and value['status']=='release-workers-restored'
        and value['operationId']==operation and value['runtimePins']==pins
        and re.fullmatch('[a-f0-9]{64}',value['evidenceSha256']) is not None
        and value['actualUnitsVerified'] is True and value['legacyRetentionSuppressed'] is True,'WORKERS')
    return copy.deepcopy(value)


def live_journal(owner,engine):
    # Runs --check inside the selected real API. This never initializes coverage
    # or requests a key from the now-completed backup custody protocol.
    owner.inputs.recheck();owner.external_guard('run')
    identifier=owner.journal.snapshot['resources']['container']['api']
    require(re.fullmatch('[a-f0-9]{64}',identifier) is not None,'API_ID')
    source=owner.inputs.files['operations/deletion-journal-control.mjs']
    program=source.decode('utf8')+'\nconsole.log(JSON.stringify(await controlJournal("--check")));'
    raw=engine.command(engine.DOCKER+['container','exec','--user','1000:1000',identifier,
        'node','--input-type=module','-e',program],timeout=15,limit=65536)
    value=json.loads(raw)
    require(value['status']=='deletion-journal-verified' and value['initialized'] is False
        and value['keyIncluded'] is False,'JOURNAL_CHECK')
    scope=owner.plan['compose']['services']['api']['environment']['ACCOUNT_DELETION_JOURNAL_SCOPE']
    result=B.coverage(dict(coverage=value['coverage'],checkpoint=value['checkpoint']),scope)
    owner.inputs.recheck();owner.external_guard('run');return result


def counts(owner,engine):
    owner.inputs.recheck();owner.external_guard('run')
    env=owner.plan['compose']['services']['app-db']['environment']
    sql="BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SELECT json_build_object('modelCalls',(select count(*) from agent_model_invocations),'generationJobs',(select count(*) from ai_generation_jobs),'ledgerRows',(select count(*) from app_schema_migrations)); COMMIT;"
    raw=engine.command(engine.DOCKER+['container','exec',owner.report()['databaseIds']['app-db'],
        'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',sql],timeout=15,limit=4096)
    value=json.loads(raw)
    require(type(value) is dict and set(value)=={'modelCalls','generationJobs','ledgerRows'}
        and all(type(n) is int and n>=0 for n in value.values()) and value['ledgerRows']==137,'COUNTS')
    owner.external_guard('run');return value


def finish(continuation,owner,engine,business):
    package=continuation.package;package.recheck();owner.check()
    require(continuation.release_root is None and owner.phase.value['phase']=='services-ready','PHASE')
    operation=owner.phase.operation
    require(business['migration']['operationId']==operation and business['sameOwner'] is True,'BUSINESS')
    root=ROOT.Client(endpoint(operation),operation,expires_at=owner.phase.value['expiresAt']);continuation.release_root=root
    cfg=configuration(root.request('release-config'),operation)
    pins=json.loads(package.raw)['sources']
    for name in ('daily30-control.mjs','sealed-route-checks.py'):
        require(B.sha(package.sources[name])==pins[name]['sha256'],'SOURCE_PIN')
    identity=copy.deepcopy(business['migration']['result']['identity'])
    image=owner.plan['compose']['services']['api']['image']
    def command(argv,*args,**kwargs):
        require(argv[:3]==['docker','--host','unix:///var/run/docker.sock'],'TRANSPORT')
        return engine.command(engine.DOCKER+argv[3:],*args,**kwargs)
    def execute(mode,plan):
        package.recheck();owner.inputs.recheck()
        require(owner.plan['compose']['services']['api']['image']==image,'IMAGE_CHANGED')
        return A.transport(owner,command,image,package.sources['daily30-control.mjs'],identity,
            cfg['actor'],cfg['reason'],mode,plan)
    state=Path('/proc/self/fd/'+str(owner.phase.directory)).resolve(strict=True)
    record=B.Directory(state,fresh=False)
    raw=record.read('launch0149-business-'+operation+'.json',65536)
    record.close()
    require(json.loads(raw)['result']==business,'BUSINESS_RECORD')
    def authenticate(value):
        package.recheck()
        with_record=B.Directory(state,fresh=False)
        try:require(with_record.read('launch0149-business-'+operation+'.json',65536)==raw,'BUSINESS_CHANGED')
        finally:with_record.close()
        require({r:value['containers'][r]['id'] for r in business['migration']['databaseIds']}
            ==business['migration']['databaseIds'],'DATABASES_CHANGED')
        return True
    def verify_routes():
        before=counts(owner,engine)
        result=HTTP.Acceptance(owner,package.sources['sealed-route-checks.py'],pins['sealed-route-checks.py']['sha256']).run()
        after=counts(owner,engine)
        require(after==before,'HTTP_CREATED_WORK')
        return dict(result,countsBefore=before,countsAfter=after,noModelOrGenerationDelta=True)
    result=A.activate(owner,actor=cfg['actor'],execute=execute,authenticate=authenticate,
        read_journal=lambda:live_journal(owner,engine),
        restore_workers=lambda:workers(root.request('restore-workers'),operation,owner.inputs.pins),
        open_gate=lambda:root.request('open'),close_gate=lambda:root.close_admission(owner.gate),verify_routes=verify_routes)
    handoff=root.handoff(owner)
    package.recheck();owner.check()
    out=B.Directory(state,fresh=False)
    try:out.write('launch0149-release-'+operation+'.json',B.canonical(dict(
        format='ido-launch0149-release-result-v1',operationId=operation,ownerPid=os.getpid(),
        runtimePins=owner.inputs.pins,activation=result,runtime=handoff,deploymentReady=False)))
    finally:out.close()
    return dict(activation=result,runtime=handoff)


if __name__=='__main__':raise SystemExit('LAUNCH0149_COMPLETE_SEALED_CONTROLLER_REQUIRED')
