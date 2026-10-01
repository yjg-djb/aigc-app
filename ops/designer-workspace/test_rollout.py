import importlib.util
import json
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = ROOT / '.tmp/native-admission-rollout-83e1f877adaf/host-runtime'


def load(name, folder=HERE):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), folder / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D = load('derive-runtime.py')
S = load('rollout-switch.py')
S.configure(load('rollout-switch.py', ROOT / 'ops/designer-flow'))


def derived(read=None):
    return D.derive(read or (lambda name: (PARENT / name).read_bytes()))


def test_runtime_changes_only_images_and_bound_paths():
    files = derived()
    original = json.loads((PARENT / 'runtime/linux-runtime-template.json').read_bytes())
    template = json.loads(files['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
    for role, image in D.IMAGES.items():
        assert template['compose']['services'][role]['image'] == image
        template['compose']['services'][role]['image'] = D.OLD_IMAGES[role]
    assert template == original
    manifest = json.loads(files['ai-deployment-manifest.json'])
    assert manifest['schema'] == '0138_designer_order_intents'
    assert manifest['workspaceDelivery']['imageSources'] == D.IMAGE_SOURCES
    for name, pin in manifest['files'].items():
        assert D.pin(files[name]) == pin
        if name.startswith('management-web/'):
            assert files[name] == (PARENT / name).read_bytes()
    for name in ['api-start.mjs','agent-start.py']:
        key = 'release/' + D.ID + '/' + name
        assert files[key] == (PARENT / key).read_bytes()


@pytest.mark.parametrize('name', ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json',
    'release/' + D.ID + '/remote-edge.mjs', 'release/' + D.ID + '/api-start.mjs'])
def test_changed_parent_rejected(name):
    with pytest.raises(ValueError):
        derived(lambda key: (PARENT / key).read_bytes() + (b'\n' if key == name else b''))


@pytest.fixture
def lifecycle(tmp_path):
    def fixture(failure=None):
        base = load('switch-management-login-runtime.py', ROOT / 'ops/management')
        database = types.SimpleNamespace(install=lambda *args: None, recovery_status=lambda h: {'present': True})
        cls = S.host_class(base, D, derived(), None, database, b'sql')
        host = cls.__new__(cls)
        host.folder = tmp_path / 'operation'
        host.initial_raw = b'progress'
        events = []
        host.C = types.SimpleNamespace(fsync_directory=lambda p: None, read=lambda p, **kw: p.read_bytes())
        host.check = lambda: events.append('check')
        host.lease = lambda: True
        host.live_review = lambda: {'unchanged': True}
        host.window = types.SimpleNamespace(clock=lambda: 1, elapsed=lambda a, b: 10)
        host.reader = types.SimpleNamespace(read=lambda: {'state': 'synthetic'})
        host.binding = types.SimpleNamespace(baseline_units=lambda: {'main': {'unit': b'unit'}})
        host.units = types.SimpleNamespace(UNITS=('main', 'recovery'), dropins=lambda p: {'main': b'old'})
        host.health = types.SimpleNamespace(verify_ready=lambda *args: True)
        def record(name, value):
            events.append(name)
            with (host.folder / (name + '.json')).open('x') as out:
                json.dump(value, out)
        host.record = record
        host.close_gates = lambda: events.append('close')
        host.live_database = lambda: events.append('idle')
        host.systemctl = lambda *a, **kw: events.append('stop')
        host.stopped = lambda: events.append('stopped')
        host.select = lambda reverse=False: events.append('select-old' if reverse else 'select-new')
        def install(*args):
            events.append('backup-and-schema')
            if failure == 'schema':
                raise ValueError('SYNTHETIC_SCHEMA_FAILURE')
        database.install = install
        def start(key):
            host.guard('start')
            events.append('start-' + key)
            if failure == key or failure == 'both':
                raise ValueError('SYNTHETIC_START_FAILURE')
        host.start = start
        host.reopen = lambda key: events.append('open-' + key)
        return host, events
    return fixture


def test_success_backs_up_and_installs_before_single_switch(lifecycle):
    host, events = lifecycle()
    result = host.apply(lambda _: True)
    assert result['status'] == 'workspace-live'
    assert events.index('backup-and-schema') < events.index('stop') < events.index('select-new')
    assert events.count('start-after') == 1 and 'start-before' not in events


def test_schema_failure_reopens_original_without_restarting(lifecycle):
    host, events = lifecycle('schema')
    result = host.apply(lambda _: True)
    assert result['status'] == 'workspace-restored-old'
    assert 'stop' not in events and 'start-after' not in events
    assert events[-1] == 'open-before'


def test_new_failure_restores_old_once(lifecycle):
    host, events = lifecycle('after')
    assert host.apply(lambda _: True)['status'] == 'workspace-restored-old'
    assert events.count('start-after') == events.count('start-before') == 1
    assert events[-1] == 'open-before'


def test_double_failure_leaves_closed_without_repeated_start(lifecycle):
    host, events = lifecycle('both')
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert events[-1] == 'cleanup-complete'
    assert 'open-before' not in events and 'open-after' not in events
    assert events.count('start-before') == events.count('start-after') == 1


def test_scope_refusal_precedes_mutation(lifecycle):
    host, events = lifecycle()
    with pytest.raises(ValueError):
        host.apply(lambda _: False)
    assert events == []


def test_cleanup_allowed_after_window_but_never_new_start(lifecycle):
    host, events = lifecycle()
    host.apply(lambda _: True)
    host.window.elapsed = lambda a, b: 1801
    with pytest.raises(ValueError):
        host.guard('start')
    host.safe_stop()
    assert events[-1] == 'cleanup-complete'
    with pytest.raises(ValueError):
        host.guard('start')


DB = load('rollout-database.py')
CONTROL = load('rollout-control-template.py')
IDENTITY = {'database': DB.DATABASE, 'systemIdentifier': DB.SYSTEM, 'databaseOid': DB.OID,
            'schemaHead': '0138_designer_order_intents', 'generationSchema': [{'version': 1, 'checksum': DB.GENERATION}]}


def database_host(present=False, override=None):
    values = {DB.IDENTITY: IDENTITY, DB.PRESENT: {'present': present}, DB.PENDING: {'pendingIntents': 0},
              DB.VERSION: {'versions': [{'version': 1, 'checksum': DB.CHECKSUM}]},
              DB.STRUCTURE: {'drafts': True, 'rls': True, 'ownerPolicy': True, 'ownerIndex': True}}
    values.update(override or {})
    return types.SimpleNamespace(db=types.SimpleNamespace(allowed={}, database=lambda sql: values[sql]))


@pytest.mark.parametrize('field,value', [('database','wrong'), ('systemIdentifier','wrong'),
    ('databaseOid','wrong'), ('schemaHead','wrong'), ('generationSchema',[])])
def test_wrong_database_or_parent_schema_rejected(field, value):
    with pytest.raises(ValueError, match='IDENTITY_CHANGED'):
        DB.status(database_host(override={DB.IDENTITY: {**IDENTITY, field: value}}))


@pytest.mark.parametrize('pending', [1, -1, True, '0'])
def test_pending_intents_rejected(pending):
    with pytest.raises(ValueError, match='PENDING_GENERATION'):
        DB.idle(database_host(override={DB.PENDING: {'pendingIntents': pending}}))


def test_schema_states_and_broken_schema():
    assert DB.status(database_host()) is False
    assert DB.status(database_host(True)) is True
    for sql, value in [(DB.VERSION, {'versions': [{'version':1,'checksum':'wrong'}]}),
        (DB.STRUCTURE, {'drafts': True, 'rls': False, 'ownerPolicy': True, 'ownerIndex': True})]:
        with pytest.raises(ValueError):
            DB.status(database_host(True, {sql:value}))


def test_backup_failure_never_dispatches_ddl(monkeypatch):
    host = database_host()
    events=[]
    host.guard=lambda: None
    host.live_database=lambda: events.append('idle')
    def fail(_):
        events.append('backup')
        raise ValueError('BACKUP_FAILED')
    monkeypatch.setattr(DB,'BACKUP',fail)
    with pytest.raises(ValueError, match='BACKUP_FAILED'):
        DB.install(host,b'sql')
    assert events==['backup']


def image_proof(role):
    proof={'status':'offline-image-verified','sourceCommit':D.IMAGE_SOURCES[role], 'role':role,
           'files':522 if role=='api' else 143,'runtimeStarted':False,'paidCalls':0}
    if role=='api': proof.update(schemaChecksum=D.GENERATION_SCHEMA,
        workspaceSchemaChecksum=D.SCHEMA,workspaceOperatorVerified=True)
    return proof


@pytest.mark.parametrize('role',['api','agent'])
def test_image_proof_exact_source_per_role(role):
    CONTROL.verify_image_proof(D,role,image_proof(role))
    for field,value in [('sourceCommit','wrong'),('files',0),('role','wrong'),('paidCalls',1),('runtimeStarted',True)]:
        with pytest.raises(ValueError):
            CONTROL.verify_image_proof(D,role,{**image_proof(role),field:value})


@pytest.mark.parametrize('field,value',[('schemaChecksum','wrong'),('workspaceSchemaChecksum','wrong'),('workspaceOperatorVerified',False)])
def test_workspace_image_schema_proof_required(field,value):
    with pytest.raises(ValueError):
        CONTROL.verify_image_proof(D,'api',{**image_proof('api'),field:value})


def test_template_probe_precedes_open_and_failure_rolls_back(lifecycle):
    host,events=lifecycle()
    def reopen(key):
        if key=='after':
            events.append('template-probe-failed')
            raise ValueError('WORKSPACE_TEMPLATE_HEALTH_FAILED')
        events.append('open-before')
    host.reopen=reopen
    result=host.apply(lambda _:True)
    assert result['status']=='workspace-restored-old'
    assert 'open-after' not in events
    assert events.count('start-before')==events.count('start-after')==1
    assert events[-1]=='open-before'


@pytest.mark.parametrize('failure',[None,'http','empty','image','restart'])
def test_actual_probe_binding_and_receipt(lifecycle,failure):
    host,events=lifecycle()
    host.guard=lambda *args: True
    identifier='a'*64
    state={'resources':{'container':{'api':identifier}}}
    host.reader.read=lambda: state
    inspected=[]
    def inspect(kind, value):
        assert kind=='container' and value==identifier
        inspected.append(value)
        return {'Id':identifier,'Image':'wrong' if failure=='image' else D.IMAGES['api'],
            'State':{'Running':True,'OOMKilled':False,'StartedAt':'synthetic'},
            'RestartCount':1 if failure=='restart' and len(inspected)>1 else 0,
            'Config':{'Labels':{'io.ido.mobile-candidate-deployment':D.ID,'io.ido.mobile-candidate-role':'api'}}}
    def docker(args, **kw):
        assert args[:5]==['exec',identifier,'node','--input-type=module','-e']
        assert '/api/ai/designer/sessions/templates?mode=recommended' in args[5]
        if failure=='http': raise ValueError('SYNTHETIC_HTTP_FAILED')
        return json.dumps({'status':'workspace-templates-read-verified','items':0 if failure=='empty' else 2,'paidCalls':0}).encode()
    host.C.inspect=inspect
    host.C.docker=docker
    host.record=lambda name,value: events.append(name)
    if failure:
        with pytest.raises(ValueError): host.template_health()
        assert 'templates-read-verified' not in events
    else:
        host.template_health()
        assert events==['templates-read-verified']


def test_tasks_arriving_during_backup_refuse_ddl(monkeypatch):
    host=database_host()
    events=[]
    host.guard=lambda: None
    monkeypatch.setattr(DB,'BACKUP',lambda h:events.append('backup'))
    def active():
        events.append('idle-recheck')
        raise ValueError('TASK_ARRIVED')
    host.live_database=active
    with pytest.raises(ValueError,match='TASK_ARRIVED'): DB.install(host,b'sql')
    assert events==['backup','idle-recheck']
