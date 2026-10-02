"""Exact sealed preparation, source proof and runtime composition; synthetic host transports."""
import copy
import importlib.util
import json
import os
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FIXTURE = ROOT / '.tmp/saved-work-delivery-rehearsal-20261002'
PARENT = ROOT / '.tmp/workspace-draft-race-live-20261002/host-runtime'


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


T = load('saved-work-delivery-template.py')
RAW = Path(os.environ.get('SAVED_DELIVERY_SEALED', FIXTURE / 'sealed.py')).read_bytes()
R = T.module(RAW, 'sealed_saved_delivery')
PARTS = R.unpack()
D = R.module(PARTS['saved-work-delivery.py'], 'saved_delivery')
IMAGE = 'sha256:' + 'a' * 64


def composition():
    update, common = D.inputs(PARTS, R.module)
    update._saved_parts = PARTS
    control, trust = D.controller(update, PARTS, IMAGE, R.module, R.verify_parent)
    derive = control.module('derive', PARTS['runtime/derive-runtime.py'], Path('derive-runtime.py'))
    files = derive.derive(lambda n: (PARENT/n).read_bytes())
    switch = control.module('switch', PARTS['runtime/rollout-switch.py'], Path('rollout-switch.py'))
    flow = R.module(PARTS['runtime/legacy-flow.py'], 'legacy_flow')
    switch.configure(flow)
    staged = {'manifest':R.sha(files['ai-deployment-manifest.json']),
              'template':R.sha(files['runtime/linux-runtime-template.json'])}
    plan = switch.scope(derive, staged['manifest'], staged['template'])
    return update, common, control, trust, derive, files, switch, flow, staged, plan


def proof(role='api', retained=True):
    return {'status':'offline-image-verified','role':role,'sourceCommit':'f'*40,
            'files': (523 if retained else 522) if role=='api' else 143,
            'schemaChecksum':D.GENERATION,'workspaceSchemaChecksum':D.WORKSPACE,
            'workspaceOperatorVerified':True,'savedWorkSchemaChecksum':D.SAVED,
            'savedWorkOperatorVerified':True,'databaseWrites':0,'paidCalls':0,'runtimeStarted':False}


def test_exact_seal_and_complete_source_inventory():
    baseline=json.loads((ROOT/'.tmp/draft-race-api-source-rehearsal-20261002/designer-flow-source.json').read_bytes())
    current=json.loads(PARTS['build/api/designer-flow-source.json'])
    adapter=R.module(PARTS['saved-work-rollout.py'],'pins')
    server={n for n in adapter.PINS if n.startswith('server/')}
    assert {n for n in current['patches'] if current['patches'][n]!=baseline['patches'].get(n)}==server
    original=json.loads((ROOT/'.tmp/draft-race-api-source-rehearsal-20261002/ai-operations-source.json').read_bytes())
    old_files={v['path'] for v in original['files']} | set(baseline['patches'])
    assert set(current['patches'])-old_files=={'server/storage/postgres/saved-work-retention-schema.ts'}
    for name,pin in adapter.PINS.items():
        raw=PARTS['build/api/'+name]
        assert {'bytes':len(raw),'sha256':R.sha(raw)}==pin
    delivery=json.loads(PARTS['build/delivery.json'])
    assert delivery['roles']['api']['productionChanges']==7
    assert len(delivery['files'])==10 and set(delivery['roles'])=={'api'}
    assert all({'bytes':len(PARTS['build/'+n]),'sha256':R.sha(PARTS['build/'+n])}==pin
               for n,pin in delivery['files'].items())
    assert b'RUN node /app/verify-api.mjs' in PARTS['build/api/Dockerfile']
    assert all(x not in PARTS['build/api/Dockerfile'] for x in (b'curl',b'npm ',b'https:',b'--apply'))
    assert len(max(RAW.splitlines(),key=len))<600


@pytest.mark.parametrize('part',['saved-work-delivery.py','saved-work-rollout.py','saved-work-maintenance.py',
    'build/api/verify-api.mjs','build/api/server/storage/postgres/saved-work-retention-schema.ts',
    'build/api/ops/designer-workspace/saved-work-schema-operation.mjs'])
def test_modified_sealed_part_is_refused(monkeypatch,part):
    changed=copy.deepcopy(R.SEALED);changed[part]['sha256']='0'*64
    monkeypatch.setattr(R,'SEALED',changed)
    with pytest.raises(ValueError,match='SEALED_SOURCE_CHANGED'):R.unpack()


@pytest.mark.parametrize('role,retained',[('api',True),('api',False),('agent',False)])
def test_parent_and_successor_have_separate_verification_contracts(role,retained):
    assert D.verify_proof(role,'f'*40,proof(role,retained),retained=retained)['role']==role


@pytest.mark.parametrize('field,value',[('files',522),('savedWorkSchemaChecksum','0'*64),
    ('savedWorkOperatorVerified',False),('workspaceOperatorVerified',False),
    ('sourceCommit','0'*40),('runtimeStarted',True),('databaseWrites',1)])
def test_invalid_new_image_proof_rejected(field,value):
    with pytest.raises(ValueError):
        D.verify_proof('api','f'*40,{**proof(),field:value},retained=True)


def test_fully_composed_scope_and_manifest_retain_tls_and_two_phase_rules():
    u,_,c,t,d,files,_s,f,staged,plan=composition()
    D.validate_plan(plan,u,t,IMAGE,staged)
    assert len(files)==90 and c.AUTHORITY==t.PIN
    assert f.scope(d,staged['manifest'],staged['template'])==plan
    assert f.FOLDER==u.OPERATION=='saved-work-switch-20261002-v1'
    manifest=json.loads(files['ai-deployment-manifest.json'])
    entry=manifest['workspaceDelivery']
    assert entry['schemaChecksum']==D.SAVED and entry['schemaChanged'] is True
    assert entry['workspaceSchemaChecksum']==D.WORKSPACE and entry['historicalBackfill'] is False
    assert d.SCHEMA==D.WORKSPACE
    # No mobile/web assets or runtime service settings change, other than API ID and relocated paths.
    old=json.loads((PARENT/'runtime/linux-runtime-template.json').read_bytes().replace(u.BEFORE.encode(),u.AFTER.encode()))
    new=json.loads(files['runtime/linux-runtime-template.json'])
    new['compose']['services']['api']['image']=u.IMAGES['api']
    assert new==old
    for n in files:
        if n.startswith('management-web/'): assert files[n]==(PARENT/n).read_bytes()


@pytest.mark.parametrize('field,value',[('schemaChanged',False),('additiveSchema',False),
    ('schemaChecksum',D.WORKSPACE),('rollbackAfterActivation','restore-old'),('retentionSources',{}),
    ('authorityPin','0'*64),('sourceCommit','0'*40),('newStarts',2)])
def test_plan_drift_refused(field,value):
    u,_,_,t,_,_,_,_,staged,plan=composition()
    with pytest.raises(ValueError):
        D.validate_plan({**plan,field:value},u,t,IMAGE,staged)


@pytest.mark.parametrize('mode',['apply','all','cleanup','install','invalid'])
def test_entry_refuses_activation_before_unpack_or_host_access(monkeypatch,capsys,mode):
    monkeypatch.setattr(R,'unpack',lambda:pytest.fail('must refuse before any host work'))
    assert R.main(mode)==1
    out=json.loads(capsys.readouterr().out)
    assert out['code']=='SAVED_WORK_AUDIT_REQUIRED_BEFORE_ACTIVATION'


@pytest.mark.parametrize('failure',[None,'trust','parent','used','preflight','scope'])
def test_prepare_can_build_stage_check_but_never_apply(monkeypatch,failure):
    u,_,_,t,_,_,_,_,staged,plan=composition()
    events=[]
    def check(name):
        events.append(name)
        if name==failure: raise ValueError('FIXTURE_REFUSED')
    common=types.SimpleNamespace(target=lambda:check('target'))
    pretrust=types.SimpleNamespace(verify_trust=lambda _:check('trust'),PRIVATE=Path('/unused'))
    monkeypatch.setattr(D,'inputs',lambda *_:(u,common))
    monkeypatch.setattr(u,'build',lambda *_:events.append('build') or IMAGE)
    monkeypatch.setattr(D.Path,'exists',lambda _:failure=='used')
    monkeypatch.setattr(D.Path,'is_symlink',lambda _:False)
    def run(step,consent):
        assert consent is None and step in ('stage','check')
        events.append(step)
        if step=='stage':return staged
        return {'restartTlsVerified':True,'cachedImagesVerified':True,
                'retentionSourcesVerified':failure!='preflight',
                'scope':{**plan,'schemaChanged':False} if failure=='scope' else plan}
    monkeypatch.setattr(D,'controller',lambda *_:(types.SimpleNamespace(run=run),t))
    module=lambda raw,name:pretrust if name=='saved_preparation_trust' else R.module(raw,name)
    if failure:
        with pytest.raises(ValueError):D.prepare(PARTS,module,lambda *_:check('parent'),'prepare')
    else:
        result=D.prepare(PARTS,module,lambda *_:check('parent'),'prepare')
        assert result['retentionEnabled'] is False and result['servicesRestarted']==0
        assert events==['target','trust','parent','build','stage','check']
    assert ('build' in events)==(failure not in ('trust','parent','used'))
    assert 'apply' not in events


def test_check_never_builds_stages_or_applies(monkeypatch):
    u,_,_,t,d,_files,_,_,_,plan=composition()
    events=[]
    common=types.SimpleNamespace(target=lambda:None)
    monkeypatch.setattr(D,'inputs',lambda *_:(u,common))
    monkeypatch.setattr(u,'read_image',lambda _:IMAGE)
    monkeypatch.setattr(u,'build',lambda _:pytest.fail('unexpected build'))
    original=d.derive; d.derive=lambda read:original(lambda n:(PARENT/n).read_bytes())
    fake=types.SimpleNamespace(module=lambda *_:d,
        run=lambda mode,consent:events.append(mode) or {'restartTlsVerified':True,
            'cachedImagesVerified':True,'retentionSourcesVerified':True,'scope':plan})
    monkeypatch.setattr(D,'controller',lambda *_:(fake,t))
    module=lambda raw,name:types.SimpleNamespace(verify_trust=lambda _:None) if name=='saved_preparation_trust' else R.module(raw,name)
    result=D.prepare(PARTS,module,lambda *_:None,'check')
    assert events==['check'] and result['retentionEnabled'] is False


def test_real_controller_factory_keeps_maintenance_safety_and_tls_wrappers():
    _,_,_,_,d,files,s,_,_,_=composition()
    base=types.SimpleNamespace(Switch=type('Base',(),{}))
    database=types.SimpleNamespace(status=lambda _:True,recovery_status=lambda _:True,idle=lambda _:True)
    cls=s.host_class(base,d,files,None,database,b'NO PRESTOP DDL')
    dictionaries=[c.__dict__ for c in cls.__mro__]
    assert sum('verify_startup_tls' in v for v in dictionaries)==2
    assert any('retention_claimed' in v and 'schema_operation' in v for v in dictionaries)
    assert any('restore_old' in v and 'retention_record' in v for v in dictionaries)
    assert any('check' in v and 'verify_delivery' in v and 'verify_startup_tls' in v for v in dictionaries)


def test_builder_requires_new_proof_not_inherited_522(monkeypatch):
    u,_=D.inputs(PARTS,R.module);b=u.builder(PARTS)
    value=proof();value['sourceCommit']=u.SOURCE
    calls=[]
    def docker(args,**kw):
        calls.append(args);return types.SimpleNamespace(stdout=json.dumps(value))
    monkeypatch.setattr(b,'docker',docker)
    assert b.proof('api',IMAGE,u.SOURCE,True)['files']==523
    value['files']=522
    with pytest.raises(ValueError,match='FILE_COUNT'):b.proof('api',IMAGE,u.SOURCE,True)
    assert all('--network=none' in a and '--pull=never' in a and '--read-only' in a for a in calls)
