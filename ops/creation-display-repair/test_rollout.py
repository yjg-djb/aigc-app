import importlib.util
import json
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = ROOT / '.tmp/designer-flow-rollout-fcd6c91805fb/host-runtime'


def load(name, folder=HERE):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), folder / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D, S, DB = load('derive.py'), load('switch.py'), load('schema-check.py')


def derived(read=None):
    return D.derive(read or (lambda name: (PARENT / name).read_bytes()))


def test_runtime_only_changes_image_ids_and_relocated_paths():
    files = derived()
    old = json.loads((PARENT / 'runtime/linux-runtime-template.json').read_bytes())
    new = json.loads(files['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
    for role, image in D.IMAGES.items():
        assert new['compose']['services'][role]['image'] == image and len(image) == 71
        new['compose']['services'][role]['image'] = D.OLD_IMAGES[role]
    assert new == old
    manifest = json.loads(files['ai-deployment-manifest.json'])
    for name, pin in manifest['files'].items():
        assert D.pin(files[name]) == pin
        if name.startswith(('management-web/', 'release/')):
            assert files[name] == (PARENT / name).read_bytes()
    assert D.BEFORE.encode() not in files['runtime/linux-release.py']
    assert b"'creation-display-20260927-v1'" in files['runtime/linux-release.py']
    for image in D.OLD_IMAGES.values():
        assert image.encode() not in files['runtime/linux-runtime-template.json']


@pytest.mark.parametrize('name', ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json',
    'runtime/linux-runner.py', 'release/' + D.ID + '/remote-edge.mjs'])
def test_modified_parent_is_refused_before_staging(name):
    with pytest.raises(ValueError):
        derived(lambda key: (PARENT / key).read_bytes() + (b'\n' if key == name else b''))


@pytest.fixture
def lifecycle(tmp_path):
    def fixture(failure=None):
        base = load('switch-management-login-runtime.py', ROOT / 'ops/management')
        cls = S.host_class(base, D, derived(), None, DB)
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
        def idle():
            events.append('idle')
            if failure == 'busy':
                raise ValueError('DESIGNER_GENERATION_NOT_IDLE')
        host.live_database = idle
        host.systemctl = lambda *a, **kw: events.append('stop')
        host.stopped = lambda: events.append('stopped')
        host.select = lambda reverse=False: events.append('select-old' if reverse else 'select-new')
        def start(key):
            host.guard('start')
            events.append('start-' + key)
            if failure in (key, 'both'):
                raise ValueError('SYNTHETIC_START_FAILURE')
        host.start = start
        def reopen(key):
            if failure == 'health' and key == 'after':
                raise ValueError('SYNTHETIC_HEALTH_FAILURE')
            events.append('open-' + key)
        host.reopen = reopen
        return host, events
    return fixture


def test_success_switches_once_without_database_install(lifecycle):
    host, events = lifecycle()
    result = host.apply(lambda _: True)
    assert result['status'] == 'creation-display-live'
    assert result['schemaChanges'] == 0 and result['deviceAccepted'] is False
    assert events.count('start-after') == 1 and 'start-before' not in events
    assert events.index('idle') < events.index('stop') < events.index('select-new')
    assert events[-1] == 'open-after'


def test_newly_busy_work_reopens_original_without_stopping(lifecycle):
    host, events = lifecycle('busy')
    assert host.apply(lambda _: True)['status'] == 'creation-display-restored-old'
    assert 'stop' not in events and 'start-after' not in events
    assert events[-1] == 'open-before'


@pytest.mark.parametrize('failure', ['after', 'health'])
def test_start_or_health_failure_recovers_old_once(lifecycle, failure):
    host, events = lifecycle(failure)
    assert host.apply(lambda _: True)['status'] == 'creation-display-restored-old'
    assert events.count('start-after') == events.count('start-before') == 1
    assert events[-1] == 'open-before'


def test_double_failure_stops_without_looping(lifecycle):
    host, events = lifecycle('both')
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert events[-1] == 'cleanup-complete'
    assert 'open-after' not in events and 'open-before' not in events
    assert events.count('start-after') == events.count('start-before') == 1


def test_scope_refusal_precedes_mutation(lifecycle):
    host, events = lifecycle()
    with pytest.raises(ValueError):
        host.apply(lambda _: False)
    assert events == []


def test_cleanup_after_expiry_cannot_start_again(lifecycle):
    host, events = lifecycle()
    host.apply(lambda _: True)
    host.window.elapsed = lambda a, b: 1801
    with pytest.raises(ValueError):
        host.guard('start')
    host.safe_stop()
    assert events[-1] == 'cleanup-complete'
    with pytest.raises(ValueError):
        host.guard('start')


@pytest.mark.parametrize('present,checksum,pending,code', [
    (False, DB.CHECKSUM, 0, 'DESIGNER_SCHEMA_REQUIRED'),
    (True, 'changed', 0, 'DESIGNER_SCHEMA_CHECKSUM_MISMATCH'),
    (True, DB.CHECKSUM, 1, 'DESIGNER_GENERATION_NOT_IDLE'),
])
def test_schema_check_is_read_only_and_rejects_incompatible_or_busy(present, checksum, pending, code):
    queries = []
    def query(sql):
        assert sql.startswith('SELECT ')
        queries.append(sql)
        return {DB.PRESENT: {'present': present},
            DB.VERSION: {'versions': [{'version': 1, 'checksum': checksum}]},
            DB.IDLE: {'pendingIntents': pending}}[sql]
    host = types.SimpleNamespace(db=types.SimpleNamespace(allowed={}, database=query))
    with pytest.raises(ValueError, match=code):
        DB.idle(host)
    assert len(queries) <= 3


def test_schema_check_accepts_existing_idle_schema():
    host = types.SimpleNamespace(db=types.SimpleNamespace(allowed={}, database=lambda sql: {
        DB.PRESENT: {'present': True}, DB.VERSION: {'versions': [{'version': 1, 'checksum': DB.CHECKSUM}]},
        DB.IDLE: {'pendingIntents': 0}}[sql]))
    assert DB.idle(host) is True
