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
    def build(failure=None, already=False):
        module, workspace = load('restriction-rollout.py'), load('rollout-switch.py')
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
            OUTPUT_REVIEW_SCHEMA=module.SCHEMA, IMAGES=module.IMAGES.copy(),
            OLD_IMAGES=module.OLD_IMAGES.copy(), IMAGE_SOURCES={'api': module.SOURCE, 'agent': module.SOURCE},
            sha=lambda value: hashlib.sha256(value).hexdigest())

        def backup(host):
            events.append('backup')
            assert not any(g.verify() for g in gates.values())
            assert state['selected'] == 'before' and state['running']
            if failure == 'backup':
                raise ValueError('FIXTURE_BACKUP_FAILED')
            host.record('database-backup', {'catalogValidated': True})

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
            1801 if failure == 'expired-after-claim' and 'output-review-install-claim' in events else 10)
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
            mode = args[5]
            assert mode in ('check', 'install')
            events.append('operator-' + mode)
            prior = state['schema']
            if mode == 'install':
                assert state['selected'] == 'before' and state['running']
                assert all(not g.verify() for g in gates.values())
                assert 'database-backup' in events and 'output-review-install-claim' in events
                assert 'stop' not in events
                if failure == 'install-rollback':
                    raise ValueError('OUTPUT_REVIEW_MAINTENANCE_REFUSED')
                state['schema'] = True
                if failure == 'lost-install-receipt':
                    raise TimeoutError()
            elif state['schema'] and failure == 'partial-schema':
                raise ValueError('OUTPUT_REVIEW_MAINTENANCE_REFUSED')
            if failure == 'binding-changed':
                state['started'] += 1
            status = 'output-review-schema-installed' if mode == 'install' else (
                'output-review-schema-verified' if state['schema'] else 'output-review-schema-not-installed')
            proof = {'status': status, 'schemaChecksum': module.SCHEMA, 'alreadyPresent': prior,
                'preservedSchemasVerified': True, 'historicalMigrationsRewritten': False,
                'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0, 'maintenanceContainerRemoved': True}
            if failure == 'bad-install-proof' and mode == 'install':
                proof['schemaChecksum'] = 'bad'
            if isinstance(failure, dict):
                proof.update(failure)
            return json.dumps(proof).encode()

        host.C = types.SimpleNamespace(read=lambda p, **_: p.read_bytes(), write_new=write,
            fsync_directory=lambda _: None, command=command_call)
        return host, events, state, module, derive
    return build


def test_dual_image_switch_installs_schema_after_backup_before_stop(lifecycle):
    host, events, state, module, _ = lifecycle()
    result = host.apply(lambda _: True)
    assert result['status'] == 'restriction-live' and result['images'] == module.IMAGES
    assert result['schemaChecksum'] == module.SCHEMA and result['outputReviewEnabled'] is True
    assert result['savedWorkRetentionEnabled'] is True and result['paidCalls'] == result['mobileBuilds'] == 0
    assert events.index('close') < events.index('backup') < events.index('output-review-install-claim')
    assert events.index('output-review-install-claim') < events.index('operator-install')
    assert events.index('operator-install') < events.index('output-review-schema-verified') < events.index('stop')
    assert events.index('stop') < events.index('start-after') < events.index('templates') < events.index('open-after')
    assert events.count('operator-install') == events.count('start-after') == 1
    assert 'start-before' not in events and events.count('tls') == 2
    assert state['schema'] and host.gates['after'].verify() and not host.gates['before'].verify()


def test_existing_verified_additive_schema_is_kept_without_reinstallation(lifecycle):
    host, events, state, _, _ = lifecycle(already=True)
    assert host.apply(lambda _: True)['status'] == 'restriction-live'
    assert 'backup' in events and 'operator-install' not in events and state['schema']
    assert 'output-review-install-claim' not in events


@pytest.mark.parametrize('failure,installed', [
    ('backup', False), ('busy-after-backup', False), ('install-rollback', False),
    ('lost-install-receipt', True), ('bad-install-proof', True), ('tls', True),
])
def test_prestop_failure_reopens_old_without_restart_or_repeat_ddl(lifecycle, failure, installed):
    host, events, state, _, _ = lifecycle(failure)
    result = host.apply(lambda _: True)
    assert result['status'] == 'restriction-restored-old' and result['outputReviewEnabled'] is False
    assert result['automaticDatabaseRestore'] is False
    assert state['selected'] == 'before' and state['running'] and state['schema'] is installed
    assert 'stop' not in events and 'start-before' not in events and 'start-after' not in events
    assert events.count('operator-install') <= 1
    assert host.gates['before'].verify() and not host.gates['after'].verify()


@pytest.mark.parametrize('failure', ['new-start', 'templates'])
def test_poststop_failure_restores_old_once_and_retains_new_schema(lifecycle, failure):
    host, events, state, _, _ = lifecycle(failure)
    assert host.apply(lambda _: True)['status'] == 'restriction-restored-old'
    assert events.count('operator-install') == events.count('start-after') == events.count('start-before') == 1
    assert state['schema'] and state['selected'] == 'before' and state['running']
    assert host.gates['before'].verify() and not host.gates['after'].verify()


@pytest.mark.parametrize('failure', ['partial-schema', 'both-starts', 'expired-after-claim'])
def test_uncertain_schema_or_failed_recovery_stops_with_gates_closed(lifecycle, failure):
    host, events, state, _, _ = lifecycle(failure)
    with pytest.raises((ValueError, TimeoutError)):
        host.apply(lambda _: True)
    assert 'cleanup-complete' in events and not state['running']
    assert all(not g.verify() for g in host.gates.values())
    assert events.count('operator-install') <= 1 and events.count('start-before') <= 1
    assert state['schema'] is (failure != 'expired-after-claim')


def test_declined_scope_never_runs_preflight_or_touches_admission(lifecycle):
    host, events, _, _, _ = lifecycle()
    with pytest.raises(ValueError):
        host.apply(lambda _: False)
    assert not events and not host.folder.exists() and host.gates['before'].verify()


@pytest.mark.parametrize('failure', ['missing-workspace', 'binding-changed'])
def test_changed_source_or_binding_refuses_before_admission_close(lifecycle, failure):
    host, events, _, _, _ = lifecycle(failure)
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert 'close' not in events and 'stop' not in events and not host.folder.exists()


@pytest.mark.parametrize('patch', [
    {'alreadyPresent': 0}, {'alreadyPresent': True}, {'paidCalls': False}, {'mobileBuilds': False},
    {'preservedSchemasVerified': 1}, {'preservedSchemasVerified': False},
    {'historicalMigrationsRewritten': 0}, {'runtimeSwitched': 0}, {'maintenanceContainerRemoved': 1},
    {'maintenanceContainerRemoved': False}, {'schemaChecksum': 'wrong'}, {'extra': 'unknown'},
    {'status': 'output-review-schema-installed'},
])
def test_untrusted_receipts_never_authorize_mutation(lifecycle, patch):
    host, events, _, _, _ = lifecycle(patch)
    with pytest.raises(ValueError, match='RESTRICTION_MAINTENANCE_PROOF'):
        host.apply(lambda _: True)
    assert 'close' not in events and 'operator-install' not in events
    assert not host.folder.exists() and host.gates['before'].verify()


def test_operation_replay_does_not_install_or_restart_again(lifecycle):
    host, events, _, _, _ = lifecycle()
    host.apply(lambda _: True)
    prior = events.count('operator-install'), events.count('start-after')
    with pytest.raises(ValueError):
        host.apply(lambda _: True)
    assert prior == (events.count('operator-install'), events.count('start-after'))


@pytest.mark.parametrize('key,value', [
    ('SOURCE', 'a' * 40), ('ID', 'b' * 32), ('BEFORE', '/other'), ('AFTER', '/other'),
    ('PARENT', 'c' * 64), ('OLD_TEMPLATE', 'd' * 64), ('SCHEMA', 'e' * 64),
    ('GENERATION_SCHEMA', 'f' * 64), ('OUTPUT_REVIEW_SCHEMA', '1' * 64),
    ('IMAGES', {'api': 'unrelated', 'agent': 'unrelated'}),
    ('OLD_IMAGES', {'api': 'unrelated', 'agent': 'unrelated'}),
    ('IMAGE_SOURCES', {'api': 'unrelated', 'agent': 'unrelated'}),
])
def test_scope_binds_exact_source_images_runtime_and_schemas(lifecycle, key, value):
    _, _, _, module, derive = lifecycle()
    setattr(derive, key, value)
    with pytest.raises(ValueError, match='RESTRICTION_DELIVERY_BINDING'):
        module.scope(derive, 'a' * 64, 'b' * 64)


def test_scope_exposes_maintenance_and_retained_schema_authorization(lifecycle):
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


def test_configure_requires_sealed_digest_and_is_single_use():
    module, workspace = load('restriction-rollout.py'), load('rollout-switch.py')
    workspace.configure(load('rollout-switch.py', ROOT / 'ops/designer-flow'))
    with pytest.raises(ValueError, match='RESTRICTION_MAINTENANCE_SOURCE'):
        module.configure(workspace, b'script', '0' * 64)
    digest = hashlib.sha256(b'script').hexdigest()
    module.configure(workspace, b'script', digest)
    with pytest.raises(ValueError, match='RESTRICTION_FLOW_BINDING'):
        module.configure(workspace, b'script', digest)
