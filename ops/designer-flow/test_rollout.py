import importlib.util
import json
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PARENT = ROOT / '.tmp/display-repair-20260923-v1/host-runtime'
EDGE = ROOT / '.tmp/designer-flow-d4b3d7894265/source/edge-source-patch'


def load(name, folder=HERE):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), folder / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D = load('derive-runtime.py')
S = load('rollout-switch.py')


def derived(read=None):
    return D.derive(read or (lambda name: (PARENT / name).read_bytes()),
        (EDGE / 'baseline/edge-response.ts').read_bytes(), (EDGE / 'edge-response.ts').read_bytes())


def test_runtime_changes_only_explicit_images_flag_and_edge_launcher():
    files = derived()
    original = json.loads((PARENT / 'runtime/linux-runtime-template.json').read_bytes())
    template = json.loads(files['runtime/linux-runtime-template.json'].replace(D.AFTER.encode(), D.BEFORE.encode()))
    assert template['compose']['services']['api']['environment'].pop('AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED') == 'true'
    for role, image in D.IMAGES.items():
        assert template['compose']['services'][role]['image'] == image
        assert len(image) == 71
        template['compose']['services'][role]['image'] = D.BASES[role]
    old_launchers = {v['name']: v for v in original['launchers']}
    for item in template['launchers']:
        if item['name'] == 'remote-edge.mjs':
            item.update(old_launchers[item['name']])
    assert template == original
    manifest = json.loads(files['ai-deployment-manifest.json'])
    assert manifest['schema'] == '0138_designer_order_intents'
    for name, pin in manifest['files'].items():
        assert D.pin(files[name]) == pin
        if name.startswith('management-web/'):
            assert files[name] == (PARENT / name).read_bytes()
    assert D.BEFORE.encode() not in files['runtime/linux-release.py']
    assert b"'designer-flow-20260924-v1'" in files['runtime/linux-release.py']


@pytest.mark.parametrize('name', ['ai-deployment-manifest.json', 'runtime/linux-runtime-template.json',
    D.RELEASE + 'remote-edge.mjs', D.RELEASE + 'api-start.mjs'])
def test_any_changed_parent_is_rejected(name):
    with pytest.raises(ValueError):
        derived(lambda key: (PARENT / key).read_bytes() + (b'\n' if key == name else b''))


def test_gateway_bundle_changes_only_reviewed_regex_and_admission_path():
    old = (PARENT / (D.RELEASE + 'remote-edge.mjs')).read_bytes()
    new = derived()[D.RELEASE + 'remote-edge.mjs'].replace(D.AFTER.encode(), D.BEFORE.encode())
    assert new != old
    start, end = b'function B(', b'function G('
    assert old[:old.index(start)] == new[:new.index(start)]
    assert old[old.index(end):] == new[new.index(end):]
    assert b'maxBytes:s?8388608:1048576,timeoutMs:s?3e4:8e3' in new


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
    assert result['status'] == 'designer-flow-live'
    assert events.index('backup-and-schema') < events.index('stop') < events.index('select-new')
    assert events.count('start-after') == 1 and 'start-before' not in events


def test_schema_failure_reopens_original_without_restarting(lifecycle):
    host, events = lifecycle('schema')
    result = host.apply(lambda _: True)
    assert result['status'] == 'designer-flow-restored-old'
    assert 'stop' not in events and 'start-after' not in events
    assert events[-1] == 'open-before'


def test_new_failure_restores_old_once(lifecycle):
    host, events = lifecycle('after')
    assert host.apply(lambda _: True)['status'] == 'designer-flow-restored-old'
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


def test_database_schema_check_rejects_mismatched_existing_extension():
    db = load('rollout-database.py')
    host = types.SimpleNamespace(db=types.SimpleNamespace(allowed={}, database=lambda sql:
        {'present': True} if sql == db.PRESENT else {'versions': [{'version': 1, 'checksum': 'wrong'}]}))
    with pytest.raises(ValueError, match='CHECKSUM_MISMATCH'):
        db.status(host)
