"""Evidence-bound release and full controller composition; all host I/O synthetic."""
import copy
import importlib.util
import json
import sys
import types
from datetime import datetime
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE/name)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


A = load('saved-work-activation.py')
G = load('prepare-saved-work-activation.py')
RAW = G.REVIEW.read_bytes()
REVIEW = json.loads(RAW)
START = datetime.fromisoformat(REVIEW['reviewedAt'].replace('Z', '+00:00')).timestamp()
PREPARED = G.PREPARED.read_bytes()
T = load('saved-work-activation-template.py')
R = T.module(PREPARED, 'fixed_preparation')
PARTS = R.unpack()
COMPOSITION = load('test_saved_work_delivery.py')
IMAGE = COMPOSITION.IMAGE


@pytest.fixture(autouse=True)
def fresh_clock(monkeypatch):
    monkeypatch.setattr(A.time, 'time', lambda: START+60)


@pytest.mark.parametrize('delta', [-300, 0, 60, 84600])
def test_review_accepted_with_recovery_reserve(delta):
    assert A.evidence(RAW, START+delta) == REVIEW


@pytest.mark.parametrize('delta', [-301, 84601, 86400, float('nan'), float('inf')])
def test_stale_future_or_nonfinite_time_refused(delta):
    with pytest.raises(ValueError, match='REVIEW_EXPIRED'):
        A.evidence(RAW, START+delta)


@pytest.mark.parametrize('field,value', [('bucket','wrong'), ('consoleRuleList','not-empty'),
    ('automaticLifecycleReadVerified',True), ('historicalBackfill',True),
    ('consoleScreenshotSha256','0'*64)])
def test_changed_review_is_rejected_before_use(field,value):
    changed={**REVIEW,field:value}
    with pytest.raises(ValueError,match='REVIEW_CHANGED'):
        A.evidence(json.dumps(changed).encode())


def test_real_composed_scope_includes_review_inside_durable_flow(monkeypatch):
    original=COMPOSITION.D.controller
    def controller(*args):
        c,t=original(*args)
        A.bind_controller(c,RAW)
        return c,t
    monkeypatch.setattr(COMPOSITION.D,'controller',controller)
    u,_common,_c,t,d,files,s,f,staged,plan=COMPOSITION.composition()
    COMPOSITION.D.validate_plan(plan,u,t,IMAGE,staged)
    assert f.scope(d,staged['manifest'],staged['template'])==plan
    assert plan['storageEvidence']==REVIEW and plan['storageEvidenceSha256']==A.EVIDENCE_SHA
    assert plan['storageEvidence']['automaticLifecycleReadVerified'] is False
    assert plan['schemaActivation']=='after-compatible-api-ready'
    assert plan['rollbackAfterActivation']=='verify-compatible-runtime-or-stop-closed'
    cls=s.host_class(types.SimpleNamespace(Switch=type('Base',(),{})),d,files,None,
                    types.SimpleNamespace(status=lambda _:True,recovery_status=lambda _:True,idle=lambda _:True),b'')
    assert any('retention_claimed' in c.__dict__ for c in cls.__mro__)
    assert sum('verify_startup_tls' in c.__dict__ for c in cls.__mro__)==2


def test_storage_expiry_checked_before_stop_not_during_recovery():
    events=[]
    class Base:
        def record(self,name,value): events.append(name)
        def check(self):return {}
    switch=types.SimpleNamespace(scope=lambda *_:{},configure=lambda _f:None,host_class=lambda *_:Base)
    control=types.SimpleNamespace(module=lambda *_:switch)
    A.bind_controller(control,RAW)
    bound=control.module('switch',b'',Path('rollout-switch.py'))
    host=bound.host_class()()
    assert host.check()['storageEvidenceBound'] is True
    A.time.time=lambda:START+84601
    with pytest.raises(ValueError,match='REVIEW_EXPIRED'):host.record('stop-claim',{})
    assert events==[]
    host.record('failure',{})
    host.record('recovered-old',{})
    assert events==['failure','recovered-old']


def live_result(plan,schema,status='saved-work-live'):
    result={'status':status,'retentionEnabled':True,'admissionOpen':True,
        'schemaChecksum':schema,'automaticDatabaseRestore':False,'historicalImagesRecovered':0}
    if status=='saved-work-live':
        result.update(images=plan['images'],paidCalls=0,mobileBuilds=0,deviceAccepted=False)
    return result


@pytest.mark.parametrize('failure',[None,'target','trust','parent','used','build','stage',
    'preflight','scope','evidence-scope','apply','restored','postcheck','expired-after-build'])
def test_release_sequence_failures_do_not_report_success_or_retry(monkeypatch,failure):
    u,_common,_c,t,_d,_files,_s,_f,staged,base_plan=COMPOSITION.composition()
    plan={**base_plan,'storageEvidence':REVIEW,'storageEvidenceSha256':A.EVIDENCE_SHA}
    events=[]
    def step(name):
        events.append(name)
        if failure==name:raise ValueError('FIXTURE_REFUSED')
    common=types.SimpleNamespace(target=lambda:step('target'))
    pretrust=types.SimpleNamespace(verify_trust=lambda _:step('trust'),PRIVATE=Path('/unused'))
    delivery=types.SimpleNamespace(SAVED=COMPOSITION.D.SAVED,inputs=lambda *_:(u,common),
                                  validate_plan=COMPOSITION.D.validate_plan)
    def build(_):
        step('build')
        if failure=='expired-after-build':monkeypatch.setattr(A.time,'time',lambda:START+84601)
        return IMAGE
    monkeypatch.setattr(u,'build',build)
    monkeypatch.setattr(A.Path,'exists',lambda _:failure=='used')
    monkeypatch.setattr(A.Path,'is_symlink',lambda _:False)
    def run(mode,consent):
        step(mode)
        if mode=='stage':
            assert consent is None
            return staged
        if mode=='check':
            assert consent is None
            changed={**plan}
            if failure=='scope':changed['schemaChanged']=False
            if failure=='evidence-scope':changed['storageEvidenceSha256']='0'*64
            return {'scope':changed,'restartTlsVerified':True,'cachedImagesVerified':True,
                'retentionSourcesVerified':True,'storageEvidenceBound':failure!='preflight'}
        assert mode=='apply' and consent==A.sha(A.canonical(plan))
        if failure=='restored':return {'status':'saved-work-not-enabled-restored-old','retentionEnabled':False}
        return live_result(plan,delivery.SAVED)
    control=types.SimpleNamespace(run=run)
    delivery.controller=lambda *_:(control,t)
    def module(raw,name):
        if name=='saved_activation_delivery':return delivery
        if name=='saved_activation_pretrust':return pretrust
        return R.module(raw,name)
    sealed=types.SimpleNamespace(unpack=lambda:PARTS,module=module,verify_parent=lambda *_:step('parent'))
    monkeypatch.setattr(A,'bind_controller',lambda c,_:c)
    monkeypatch.setattr(A,'verify_live',lambda *_:step('postcheck') or {'status':'verified-fixture'})
    if failure:
        with pytest.raises(ValueError):A.run(sealed,RAW)
    else:
        result=A.run(sealed,RAW)
        assert result['status']=='saved-work-retention-live' and result['postcheck']['status']=='verified-fixture'
        assert events==['target','trust','parent','build','stage','check','apply','postcheck']
    assert events.count('build')<=1 and events.count('apply')<=1
    if failure not in (None,'apply','restored','postcheck'):assert 'apply' not in events


@pytest.mark.parametrize('failure',[None,'complete','retained','intent','manifest','image','mount',
    'schema','restarted','maintenance','gate'])
def test_independent_postcheck_only_reads_current_bound_service(monkeypatch,failure):
    u,_c,_control,t,_d,files,_s,_f,staged,base_plan=COMPOSITION.composition()
    plan={**base_plan,'storageEvidence':REVIEW,'storageEvidenceSha256':A.EVIDENCE_SHA}
    proof={'status':'saved-work-schema-verified','schemaChecksum':COMPOSITION.D.SAVED,
        'alreadyPresent':True,'historicalImagesRecovered':0,'historicalMigrationsRewritten':False,
        'runtimeSwitched':False,'paidCalls':0,'mobileBuilds':0}
    records={
        'complete.json':{'runtime':'after','manifestSha256':staged['manifest'],
            'servicesHealthy':True,'admissionOpen':True,
            'schema':{'present':True,'automaticDatabaseRestore':False},
            'paidCalls':0,'mobileBuilds':0,'deviceAccepted':False},
        'retention-verified.json':{'schemaChecksum':COMPOSITION.D.SAVED,
                                  'sourceCommit':u.SOURCE,'historicalImagesRecovered':0},
        'intent.json':{'scope':plan}}
    if failure=='complete':records['complete.json']['admissionOpen']=False
    if failure=='retained':records['retention-verified.json']['schemaChecksum']='0'*64
    if failure=='intent':records['intent.json']={'scope':{}}
    commands=[];counts={}
    def read(path,**_kw):
        if path.name=='open.json':
            return b'closed' if failure=='gate' else A.canonical({'executionId':A.ID,
                'format':'ido-ai-admission-v1','open':True})+b'\n'
        if path.name=='ai-deployment-manifest.json':
            return b'changed' if failure=='manifest' else files[path.name]
        return json.dumps(records[path.name]).encode()
    def inspect(kind,name):
        assert kind=='container'
        role='api' if name.endswith('-api') else 'agent'
        counts[role]=counts.get(role,0)+1
        source='api-start.mjs' if role=='api' else 'agent-start.py'
        return {'Id':('a' if role=='api' else 'b')*64,
            'Image':'wrong' if failure=='image' else plan['images'][role],
            'State':{'Running':True,'OOMKilled':False,'StartedAt':'same'},
            'RestartCount':counts[role] if failure=='restarted' else 0,
            'Config':{'Labels':{'io.ido.mobile-candidate-deployment':A.ID,'io.ido.mobile-candidate-role':role}},
            'Mounts':[{'Source':'wrong' if failure=='mount' else str(Path(u.AFTER)/'release'/A.ID/source),
                       'Destination':'/candidate-start.mjs' if role=='api' else '/candidate/agent-start.py'}]}
    def command(args,**_kw):
        commands.append(args)
        assert args[:4]==['/usr/bin/python3','-I','-B','-c'] and args[5]=='a'*64
        assert '"--operation", "check"' in args[6] and '"--apply"' not in args[6]
        return json.dumps({**proof,'alreadyPresent':False} if failure=='schema' else proof).encode()
    common=types.SimpleNamespace(read=read,inspect=inspect,command=command)
    parts={**PARTS,'saved-work-maintenance.py':b'changed'} if failure=='maintenance' else PARTS
    if failure:
        with pytest.raises(ValueError):A.verify_live(R,parts,u,common,t,plan)
    else:
        result=A.verify_live(R,parts,u,common,t,plan)
        assert result['databaseWrites']==result['servicesRestarted']==0
        assert result['status']=='saved-work-live-readonly-verified'
    assert len(commands)<=1


def test_sealed_command_is_exact_parent_and_review_and_not_legacy_activation():
    raw,command,parts=G.assemble()
    new=T.module(raw,'sealed_activation_test')
    assert new.unpack()==parts and parts['preparation.py']==PREPARED and parts['storage-review.json']==RAW
    assert A.sha(parts['preparation.py'])==A.PARENT_SHA
    assert command.startswith(b"sudo -n python3 -I -B - <<'IDO_SAVED_WORK_ACTIVATE'\n")
    assert command.endswith(b'IDO_SAVED_WORK_ACTIVATE\n')
    assert max(map(len,command.splitlines()))<=200
    assert parts['activation.py']==(HERE/'saved-work-activation.py').read_bytes().replace(b'\r\n',b'\n')


@pytest.mark.parametrize('part',['activation.py','preparation.py','storage-review.json'])
def test_sealed_tamper_refused_without_host_work(part):
    raw,_command,_parts=G.assemble()
    new=T.module(raw,'sealed_activation_tamper')
    new.SEALED=copy.deepcopy(new.SEALED)
    new.SEALED[part]['sha256']='0'*64
    with pytest.raises(ValueError,match='SOURCE_CHANGED'):new.unpack()


@pytest.mark.parametrize('arg',['apply','all','cleanup','--ignore-evidence'])
def test_entry_rejects_overrides_before_unpack(monkeypatch,capsys,arg):
    monkeypatch.setattr(T.sys,'argv',['script',arg])
    monkeypatch.setattr(T,'unpack',lambda:pytest.fail('must reject first'))
    assert T.main()==1
    assert json.loads(capsys.readouterr().out)['code']=='SAVED_ACTIVATION_ARGUMENTS'


def test_entry_redacts_private_exception(monkeypatch,capsys):
    monkeypatch.setattr(sys,'argv',['script'])
    monkeypatch.setattr(T,'unpack',lambda:(_ for _ in ()).throw(RuntimeError('private://credential/value')))
    assert T.main()==1
    result=json.loads(capsys.readouterr().out)
    assert result['code']=='RuntimeError' and result['automaticRetry'] is False
    assert 'private' not in json.dumps(result)

@pytest.mark.parametrize('field,value', [('admissionOpen',False),('retentionEnabled',False),
    ('schemaChecksum','wrong'),('automaticDatabaseRestore',True),('historicalImagesRecovered',11),
    ('images',{}),('paidCalls',1),('mobileBuilds',1),('deviceAccepted',True)])
def test_false_success_receipts_rejected(field,value):
    plan={'images':{'api':IMAGE}}
    result={**live_result(plan,COMPOSITION.D.SAVED),field:value}
    with pytest.raises(ValueError):A.verify_result(result,plan,COMPOSITION.D.SAVED)


def test_verified_install_reply_recovery_result_is_accepted():
    plan={'images':{'api':IMAGE}}
    A.verify_result(live_result(plan,COMPOSITION.D.SAVED,'saved-work-live-after-verification'),
                    plan,COMPOSITION.D.SAVED)
