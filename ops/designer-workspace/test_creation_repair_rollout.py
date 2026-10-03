"""Exercise the real FLOW/workspace lifecycle with local synthetic transports."""
import hashlib
import importlib.util
import json
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, folder=HERE):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), folder / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def lifecycle(tmp_path):
    def build(failure=None, already=True):
        module, workspace = load('creation-repair-rollout.py'), load('rollout-switch.py')
        workspace.configure(load('rollout-switch.py', ROOT / 'ops/designer-flow'))
        maintenance = b'# synthetic sealed transport; never executed'
        module.configure(workspace, maintenance, hashlib.sha256(maintenance).hexdigest())
        events = []
        state = {'selected': 'before', 'running': True, 'schema': already, 'started': 0}
        gates = {key: types.SimpleNamespace(DIRECTORY=tmp_path / key, RECORD=b'open')
                 for key in ('before', 'after')}
        for key, gate in gates.items():
            gate.DIRECTORY.mkdir()
            gate.verify = lambda g=gate: (g.DIRECTORY / 'open.json').exists()
            if key == 'before':
                (gate.DIRECTORY / 'open.json').write_bytes(b'open')

        def write(path, raw, *_args):
            with path.open('xb') as stream:
                stream.write(raw)
            if path.name == 'open.json':
                events.append('open-' + path.parent.name)

        class Base:
            def lease(self):
                return True

            def live_database(self):
                events.append('idle')
                return True

            def record(self, name, value):
                events.append(name)
                write(self.folder / (name + '.json'), json.dumps(value).encode())

            def start(self, key):
                self.guard('start')
                events.append('start-' + key)
                if key == 'after' and failure in ('new-start', 'both-starts'):
                    raise ValueError('FIXTURE_START_FAILED')
                if key == 'before' and failure == 'both-starts':
                    raise ValueError('FIXTURE_START_FAILED')
                state['running'] = True
                state['started'] += 1
                if key == 'after' and failure == 'schema-lost-after-start':
                    state['schema'] = False

            def close_gates(self):
                events.append('close')
                for gate in gates.values():
                    path = gate.DIRECTORY / 'open.json'
                    if path.exists():
                        path.unlink()

            def selected(self):
                return state['selected']

            def stopped(self):
                events.append('stopped')
                assert not state['running']

            def select(self, reverse=False):
                assert not state['running']
                state['selected'] = 'before' if reverse else 'after'
                events.append('select-' + state['selected'])

            def systemctl(self, verb, *_args, **_kwargs):
                assert verb == 'stop'
                events.append('stop')
                state['running'] = False

            def verify_release_inputs(self):
                return True

            def web_health(self, _key):
                return True

            def theme_health(self):
                return True

        derive = types.SimpleNamespace(ID=module.ID, SOURCE=module.SOURCE, BEFORE=module.BEFORE,
            AFTER=module.AFTER, PARENT=module.PARENT, OLD_TEMPLATE=module.OLD_TEMPLATE,
            SCHEMA=module.WORKSPACE_SCHEMA, GENERATION_SCHEMA=module.GENERATION_SCHEMA,
            OUTPUT_REVIEW_SCHEMA=module.SCHEMA, SAVED_WORK_SCHEMA=module.SAVED_SCHEMA,
            IMAGES=module.IMAGES.copy(),
            OLD_IMAGES=module.OLD_IMAGES.copy(), IMAGE_SOURCES={'api': module.SOURCE, 'agent': module.SOURCE},
            sha=lambda value: hashlib.sha256(value).hexdigest())

        def backup(host):
            events.append('backup')
            assert not any(g.verify() for g in gates.values())
            assert state['selected'] == 'before' and state['running']
            if failure == 'backup':
                raise ValueError('FIXTURE_BACKUP_FAILED')
            host.record('database-backup', {'catalogValidated': True})
            if failure == 'schema-lost-after-backup':
                state['schema'] = False

        def idle(_host):
            if failure == 'busy-after-backup' and 'backup' in events:
                raise ValueError('FIXTURE_TASK_ARRIVED')

        database = types.SimpleNamespace(status=lambda _: failure != 'missing-workspace',
            identity=lambda _: True, idle=idle, BACKUP=backup,
            DATABASE='ido_mobile_candidate_' + module.ID, SYSTEM='7683155203019587622', OID='16384')
        cls = module.host_class(types.SimpleNamespace(Switch=Base), derive,
            {'ai-deployment-manifest.json': b'manifest', 'runtime/linux-runtime-template.json': b'template'},
            None, database, b'NEVER_EXECUTE_LEGACY_SCHEMA')
        host = cls()
        host.folder = tmp_path / 'operation'
        host.initial_raw = b'progress'
        host.intent = None
        host.verify_delivery = lambda: True
        host.live_review = lambda: {'same': True}
        host.binding = types.SimpleNamespace(baseline_units=lambda: {'main': {'unit': b'unit'}})
        host.units = types.SimpleNamespace(UNITS=('main', 'recovery'), dropins=lambda _: {'main': b'old'})
        host.window = types.SimpleNamespace(clock=lambda: 1, elapsed=lambda *_:
            1801 if failure == 'expired-after-backup' and 'backup' in events else 10)
        host.gates = gates
        host.reader = types.SimpleNamespace(read=lambda: {'runtimeTemplateSha256': state['selected'],
            'resources': {'container': {'api': 'c' * 64}}, 'revision': state['started']})
        host.db = types.SimpleNamespace(binding=lambda _: ('d' * 64, 'stable-database'))
        host.health = types.SimpleNamespace(verify_ready=lambda key, opened:
            state['running'] and state['selected'] == key and gates[key].verify() == opened)

        def tls():
            events.append('tls')
            if failure == 'tls' and events.count('tls') == 2:
                raise ValueError('TLS_LEAF_VALIDITY_WINDOW')
            return {'fixture': 'tls-verified'}

        host.verify_startup_tls = tls

        def templates():
            events.append('templates')
            if failure == 'templates':
                raise ValueError('WORKSPACE_TEMPLATE_HEALTH_FAILED')

        host.template_health = templates

        def command_call(args, **kwargs):
            assert args[:4] == ['/usr/bin/python3', '-I', '-B', '-c']
            assert args[4] == module.MAINTENANCE and len(args) == 6
            assert kwargs == {'timeout': 150, 'limit': 4096}
            assert args[5] == 'check', 'No branch may invoke install or another operation'
            events.append('operator-check')
            if failure == 'partial-schema':
                raise ValueError('OUTPUT_REVIEW_MAINTENANCE_REFUSED')
            if failure == 'binding-changed':
                state['started'] += 1
            status = 'output-review-schema-verified' if state['schema'] else 'output-review-schema-not-installed'
            proof = {'status': status, 'schemaChecksum': module.SCHEMA, 'alreadyPresent': state['schema'],
                'preservedSchemasVerified': True, 'historicalMigrationsRewritten': False,
                'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0, 'maintenanceContainerRemoved': True}
            if isinstance(failure, dict):
                proof.update(failure)
            return json.dumps(proof).encode()

        host.C = types.SimpleNamespace(read=lambda p, **_: p.read_bytes(), write_new=write,
            fsync_directory=lambda _: None, command=command_call)
        return host, events, state, module, derive
    return build


def test_switch_backs_up_and_checks_without_schema_install(lifecycle):
    host, events, state, module, _ = lifecycle()
    result = host.apply(lambda _: True)
    assert result == {'status': 'creation-repair-live', 'admissionOpen': True,
        'images': module.IMAGES, 'schemaChecksum': module.SCHEMA,
        'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False,
        'outputReviewEnabled': True, 'savedWorkRetentionEnabled': True,
        'schemaChanged': False, 'automaticDatabaseRestore': False}
    assert events.index('close') < events.index('backup') < events.index('output-review-schema-verified') < events.index('stop')
    assert 'operator-check' in events[events.index('backup'):events.index('stop')]
    assert events.index('stop') < events.index('start-after') < events.index('templates') < events.index('open-after')
    assert events.count('start-after') == 1 and 'start-before' not in events and events.count('tls') == 2
    assert state['schema'] and host.gates['after'].verify() and not host.gates['before'].verify()
    assert not any('install' in event for event in events)


@pytest.mark.parametrize('failure', ['backup', 'busy-after-backup', 'tls'])
def test_prestop_failure_keeps_current_flags_without_restart(lifecycle, failure):
    host, events, state, _, _ = lifecycle(failure)
    result = host.apply(lambda _: True)
    assert result['status'] == 'creation-repair-restored-old'
    assert result['outputReviewEnabled'] is result['savedWorkRetentionEnabled'] is True
    assert result['schemaChanged'] is result['automaticDatabaseRestore'] is False
    assert state['selected'] == 'before' and state['running'] and state['schema']
    assert 'stop' not in events and 'start-before' not in events and 'start-after' not in events
    assert host.gates['before'].verify() and not host.gates['after'].verify()


@pytest.mark.parametrize('failure', ['new-start', 'templates'])
def test_poststop_failure_restores_bound_parent_once_with_both_flags_true(lifecycle, failure):
    host, events, state, module, derive = lifecycle(failure)
    result = host.apply(lambda _: True)
    assert result['status'] == 'creation-repair-restored-old'
    assert result['outputReviewEnabled'] is result['savedWorkRetentionEnabled'] is True
    assert result['schemaChanged'] is False and result['schemaChecksum'] == module.SCHEMA
    assert events.count('start-after') == events.count('start-before') == 1
    assert state['schema'] and state['selected'] == 'before' and state['running']
    recovered = json.loads((host.folder / 'recovered-old.json').read_bytes())
    assert recovered['manifestSha256'] == derive.PARENT
    assert recovered['schema']['present'] is recovered['schema']['preservedSchemasVerified'] is True
    assert host.gates['before'].verify() and not host.gates['after'].verify()
    assert not any('install' in event for event in events)


@pytest.mark.parametrize('failure', ['schema-lost-after-backup', 'schema-lost-after-start', 'both-starts', 'expired-after-backup'])
def test_failed_recovery_never_reopens_with_unverified_schema(lifecycle, failure):
    host, events, state, _, _ = lifecycle(failure)
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert 'cleanup-complete' in events and not state['running']
    assert all(not g.verify() for g in host.gates.values())
    assert events.count('start-before') <= 1 and not any('install' in event for event in events)


@pytest.mark.parametrize('failure', ['missing-workspace', 'binding-changed', 'partial-schema'])
def test_changed_binding_or_schema_refuses_before_closing(lifecycle, failure):
    host, events, _, _, _ = lifecycle(failure)
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert 'close' not in events and 'stop' not in events and not host.folder.exists()


def test_missing_output_review_schema_is_not_installable(lifecycle):
    host, events, _, _, _ = lifecycle(already=False)
    with pytest.raises(ValueError, match='CREATION_REPAIR_MAINTENANCE_PROOF'):
        host.apply(lambda _: True)
    assert 'close' not in events and 'stop' not in events and 'backup' not in events
    assert host.gates['before'].verify() and not host.folder.exists()


@pytest.mark.parametrize('operation', ['install', 'recover', '', None])
def test_forbidden_operations_rejected_before_transport(lifecycle, operation):
    host, events, _, _, _ = lifecycle()
    with pytest.raises(ValueError, match='CREATION_REPAIR_OPERATION_INVALID'):
        host.output_review_operation(operation)
    assert not events


@pytest.mark.parametrize('patch', [
    {'alreadyPresent': 1}, {'alreadyPresent': False}, {'paidCalls': False}, {'mobileBuilds': False},
    {'preservedSchemasVerified': 1}, {'preservedSchemasVerified': False},
    {'historicalMigrationsRewritten': 0}, {'runtimeSwitched': 0}, {'maintenanceContainerRemoved': 1},
    {'maintenanceContainerRemoved': False}, {'schemaChecksum': 'wrong'}, {'extra': 'unknown'},
    {'status': 'output-review-schema-installed'},
])
def test_untrusted_receipts_never_authorize_mutation(lifecycle, patch):
    host, events, _, _, _ = lifecycle(patch)
    with pytest.raises(ValueError, match='CREATION_REPAIR_MAINTENANCE_PROOF'):
        host.apply(lambda _: True)
    assert 'close' not in events and not host.folder.exists() and host.gates['before'].verify()


def test_declined_scope_never_runs_preflight_or_touches_admission(lifecycle):
    host, events, _, _, _ = lifecycle()
    with pytest.raises(ValueError):
        host.apply(lambda _: False)
    assert not events and not host.folder.exists() and host.gates['before'].verify()


def test_operation_replay_does_not_restart_again(lifecycle):
    host, events, _, _, _ = lifecycle()
    host.apply(lambda _: True)
    previous = events.count('start-after')
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert previous == events.count('start-after')


@pytest.mark.parametrize('key,value', [
    ('SOURCE', 'a' * 40), ('ID', 'b' * 32), ('BEFORE', '/other'), ('AFTER', '/other'),
    ('PARENT', 'c' * 64), ('OLD_TEMPLATE', 'd' * 64), ('SCHEMA', 'e' * 64),
    ('GENERATION_SCHEMA', 'f' * 64), ('OUTPUT_REVIEW_SCHEMA', '1' * 64), ('SAVED_WORK_SCHEMA', '2' * 64),
    ('IMAGES', {'api': 'unrelated', 'agent': 'unrelated'}),
    ('OLD_IMAGES', {'api': 'unrelated', 'agent': 'unrelated'}),
    ('IMAGE_SOURCES', {'api': 'unrelated', 'agent': 'unrelated'}),
])
def test_scope_binds_exact_source_images_runtime_and_schemas(lifecycle, key, value):
    _, _, _, module, derive = lifecycle()
    setattr(derive, key, value)
    with pytest.raises(ValueError, match='CREATION_REPAIR_DELIVERY_BINDING'):
        module.scope(derive, 'a' * 64, 'b' * 64)


def test_scope_exposes_check_only_and_retained_flags(lifecycle):
    _, _, _, module, derive = lifecycle()
    scope = module.scope(derive, 'a' * 64, 'b' * 64)
    assert scope['operation'] == module.OPERATION and scope['updatedRoles'] == ['api', 'agent']
    assert scope['beforeImages'] == module.OLD_IMAGES and scope['images'] == module.IMAGES
    assert scope['schemaChecksum'] == module.SCHEMA and scope['schema'] == 'output_review'
    assert scope['workspaceSchemaChecksum'] == module.WORKSPACE_SCHEMA
    assert scope['savedWorkSchemaChecksum'] == module.SAVED_SCHEMA
    assert scope['generationSchemaChecksum'] == module.GENERATION_SCHEMA
    assert scope['retainSchemaOnRollback'] is True and scope['automaticDatabaseRestore'] is False
    assert scope['maintenanceSha256'] == hashlib.sha256(module.MAINTENANCE.encode()).hexdigest()
    assert scope['startupTls'] == 'both-runtime-readers-before-stop'
    assert scope['schemaActivation'] == 'none' and scope['schemaChanged'] is scope['additiveSchema'] is False
    assert scope['outputReviewEnabled'] is scope['savedWorkRetentionEnabled'] is True


def test_configure_requires_sealed_digest_and_is_single_use():
    module, workspace = load('creation-repair-rollout.py'), load('rollout-switch.py')
    workspace.configure(load('rollout-switch.py', ROOT / 'ops/designer-flow'))
    with pytest.raises(ValueError, match='CREATION_REPAIR_MAINTENANCE_SOURCE'):
        module.configure(workspace, b'script', '0' * 64)
    digest = hashlib.sha256(b'script').hexdigest()
    module.configure(workspace, b'script', digest)
    with pytest.raises(ValueError, match='CREATION_REPAIR_FLOW_BINDING'):
        module.configure(workspace, b'script', digest)
