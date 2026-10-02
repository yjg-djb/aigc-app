"""Real lifecycle composition with synthetic host transports; no remote mutation."""
import hashlib
import importlib.util
import json
import re
import subprocess
import types
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]


def load(name, folder=HERE):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), folder / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


@pytest.fixture
def lifecycle(tmp_path):
    def build(failure=None):
        module, workspace = load('saved-work-rollout.py'), load('rollout-switch.py')
        workspace.configure(load('rollout-switch.py', ROOT / 'ops/designer-flow'))
        module.configure(workspace, (HERE/'saved-work-maintenance.py').read_bytes().replace(b'\r\n',b'\n'))
        events = []
        state = {'selected': 'before', 'running': True, 'schema': False, 'started': 0}
        gates = {key: types.SimpleNamespace(DIRECTORY=tmp_path/key, RECORD=b'open')
                 for key in ('before', 'after')}
        for key, gate in gates.items():
            gate.DIRECTORY.mkdir()
            gate.verify = lambda g=gate: (g.DIRECTORY/'open.json').exists()
            if key == 'before':
                (gate.DIRECTORY/'open.json').write_bytes(b'open')
        class Base:
            def lease(self):
                return True

            def live_database(self):
                events.append('idle')
                return True

            def record(self, name, value):
                events.append(name)
                write(self.folder/(name+'.json'), json.dumps(value).encode())

            def start(self, key):
                self.guard('start')
                events.append('start-'+key)
                if failure in ('new-start', 'both-starts') and key == 'after':
                    raise ValueError('FIXTURE_START_FAILED')
                if failure == 'both-starts' and key == 'before':
                    raise ValueError('FIXTURE_START_FAILED')
                state['running'] = True
                state['started'] += 1

            def close_gates(self):
                events.append('close')
                for gate in gates.values():
                    p = gate.DIRECTORY/'open.json'
                    if p.exists():
                        p.unlink()

            def selected(self):
                return state['selected']

            def stopped(self):
                events.append('stopped')
                assert not state['running']

            def select(self, reverse=False):
                assert not state['running']
                state['selected'] = 'before' if reverse else 'after'
                events.append('select-'+state['selected'])

            def systemctl(self, verb, *args, **kwargs):
                assert verb == 'stop'
                events.append('stop')
                state['running'] = False

            def verify_release_inputs(self):
                return True

            def web_health(self, key):
                return True

            def theme_health(self):
                return True

        derive = types.SimpleNamespace(ID=module.ID, SOURCE=module.SOURCE, BEFORE=module.BEFORE,
            AFTER=module.AFTER, PARENT=module.PARENT, OLD_TEMPLATE='old-template',
            SCHEMA='workspace', GENERATION_SCHEMA='generation',
            IMAGES={'api': 'sha256:'+'a'*64, 'agent': 'sha256:'+'b'*64},
            OLD_IMAGES={'api': module.OLD_API, 'agent': 'sha256:'+'b'*64},
            IMAGE_SOURCES={'api': module.SOURCE, 'agent': 'agent-source'},
            sha=lambda value: hashlib.sha256(value).hexdigest())
        def backup(host):
            events.append('backup')
            assert not any(g.verify() for g in gates.values())
            if failure == 'backup':
                raise ValueError('FIXTURE_BACKUP_FAILED')
        def idle(host):
            if failure == 'busy-after-backup' and 'backup' in events:
                raise ValueError('FIXTURE_TASK_ARRIVED')
        database = types.SimpleNamespace(status=lambda _: True,
            identity=lambda _: True, query=lambda *_: {'present': state['schema']},
            idle=idle, recovery_status=lambda _: {'present': True}, BACKUP=backup,
            DATABASE='ido_mobile_candidate_'+module.ID, SYSTEM='7683155203019587622', OID='16384')
        cls = module.host_class(types.SimpleNamespace(Switch=Base), derive,
            {'ai-deployment-manifest.json': b'manifest','runtime/linux-runtime-template.json': b'template'},
            None, database, b'NEVER_EXECUTE_PRESTOP_SCHEMA')
        host = cls()
        host.folder = tmp_path/'operation'
        host.initial_raw = b'progress'
        host.intent = None
        host.verify_delivery = lambda: True
        host.live_review = lambda: {'same': True}
        host.binding = types.SimpleNamespace(baseline_units=lambda: {'main': {'unit': b'unit'}})
        host.units = types.SimpleNamespace(UNITS=('main','recovery'), dropins=lambda _: {'main': b'old'})
        host.window = types.SimpleNamespace(clock=lambda: 1, elapsed=lambda *_:
            1801 if failure == 'expired-after-claim' and host.retention_claimed() else 10)
        host.gates = gates
        host.reader = types.SimpleNamespace(read=lambda: {'runtimeTemplateSha256': state['selected'],
            'resources': {'container': {'api': 'c'*64}}, 'revision': state['started']})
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
            if failure == 'post-install-health' and state['schema']:
                raise ValueError('WORKSPACE_TEMPLATE_HEALTH_FAILED')
        host.template_health = templates
        def write(path, raw, *args):
            with path.open('xb') as stream:
                stream.write(raw)
            if path.name == 'open.json':
                events.append('open-'+path.parent.name)
        def inspect(kind, identifier):
            assert kind == 'container' and identifier == 'c'*64
            return {'Id':identifier, 'Image': 'wrong' if failure == 'runtime-image' else derive.IMAGES['api'],
                'State': {'Running':state['running'],'OOMKilled':False,'StartedAt':str(state['started'])},
                'RestartCount':0,'Config':{'Labels':{'io.ido.mobile-candidate-deployment':module.ID,
                                                   'io.ido.mobile-candidate-role':'api'}}}
        def docker(args, **kwargs):
            if args[0] == 'run':
                assert '--network=none' in args and '--read-only' in args and '--cap-drop=ALL' in args
                events.append('offline-sources')
                proof={'status':'saved-work-api-sources-verified','sourceCommit':module.SOURCE,'files':7}
                if failure == 'image-sources':
                    proof['sourceCommit']='wrong'
                return json.dumps(proof).encode()
            raise AssertionError('UNEXPECTED_DOCKER_CALL')
        def command_call(args, **kwargs):
            assert args[:4] == ['/usr/bin/python3','-I','-B','-c'] and args[5] == 'c'*64
            assert args[4] == module.MAINTENANCE
            command=json.loads(re.search(r'const command=(.*);',args[6])[1])
            mode=command[command.index('--operation')+1]
            assert command[0] == '/app/ops/designer-workspace/saved-work-schema-operation.mjs'
            assert command[command.index('--expected-checksum')+1] == module.SCHEMA
            events.append('operator-'+mode)
            prior=state['schema']
            if mode == 'install':
                assert '--apply' in command and host.retention_claimed()
                assert state['selected'] == 'after' and state['running']
                assert all(not g.verify() for g in gates.values())
                if failure == 'install-rollback':
                    raise ValueError('SAVED_WORK_MAINTENANCE_REFUSED')
                state['schema']=True
                if failure == 'lost-install-receipt':
                    raise TimeoutError()
            else:
                assert '--apply' not in command
                if state['schema'] and failure == 'partial-schema':
                    raise ValueError('SAVED_WORK_MAINTENANCE_REFUSED')
            status='saved-work-schema-installed' if mode=='install' else (
                'saved-work-schema-verified' if state['schema'] else 'saved-work-schema-not-installed')
            proof={'status':status,'schemaChecksum':module.SCHEMA,'alreadyPresent':prior,
                'historicalImagesRecovered':0,'historicalMigrationsRewritten':False,
                'runtimeSwitched':False,'paidCalls':0,'mobileBuilds':0}
            if failure == 'proof-extra':
                proof['unexpected']=True
            return json.dumps(proof).encode()
        host.C = types.SimpleNamespace(read=lambda p,**kw:p.read_bytes(), write_new=write,
                                        fsync_directory=lambda _:None, docker=docker, inspect=inspect, command=command_call)
        return host, events, state, module
    return build


def test_success_starts_compatible_api_before_one_install_and_final_open(lifecycle):
    h,e,s,m=lifecycle()
    r=h.apply(lambda _:True)
    assert r['status']=='saved-work-live' and r['retentionEnabled'] is True
    assert e.index('backup') < e.index('stop') < e.index('start-after') < e.index('operator-install') < e.index('open-after')
    assert e.count('operator-install')==1 and 'start-before' not in e
    assert e.count('tls')==2 and s['schema'] is True
    scope=json.loads((h.folder/'intent.json').read_text())['scope']
    assert scope['schemaActivation']=='after-compatible-api-ready' and scope['retentionSourceCommit']==m.SOURCE
    assert scope['automaticDatabaseRestore'] is False


@pytest.mark.parametrize('failure',['backup','busy-after-backup','tls'])
def test_before_stop_failure_keeps_original_running_without_ddl(lifecycle,failure):
    h,e,s,_=lifecycle(failure)
    assert h.apply(lambda _:True)['status']=='saved-work-not-enabled-restored-old'
    assert s['running'] and not s['schema'] and s['selected']=='before'
    assert 'start-after' not in e and 'stop' not in e and 'operator-install' not in e


def test_failed_new_start_restores_legacy_once_without_retention(lifecycle):
    h,e,s,_=lifecycle('new-start')
    assert h.apply(lambda _:True)['status']=='saved-work-not-enabled-restored-old'
    assert e.count('start-after')==e.count('start-before')==1
    assert 'operator-install' not in e and not s['schema']
    assert h.gates['before'].verify()


@pytest.mark.parametrize('failure',['install-rollback','partial-schema','post-install-health','expired-after-claim'])
def test_after_install_claim_failure_never_restarts_legacy_or_retries_ddl(lifecycle,failure):
    h,e,s,_=lifecycle(failure)
    with pytest.raises((ValueError,TimeoutError)):
        h.apply(lambda _:True)
    assert h.retention_claimed()
    assert 'start-before' not in e and 'select-before' not in e
    assert e.count('operator-install') <= 1 and e.count('start-after')==1
    assert all(not g.verify() for g in h.gates.values()) and not s['running']
    assert (h.folder/'cleanup-complete.json').exists()


def test_lost_commit_reply_reads_actual_new_schema_and_reopens_without_reinstall(lifecycle):
    h,e,s,_=lifecycle('lost-install-receipt')
    r=h.apply(lambda _:True)
    assert r['status']=='saved-work-live-after-verification' and r['retentionEnabled']
    assert e.count('operator-install')==1 and e.count('start-after')==1 and 'start-before' not in e
    assert s['schema'] and h.gates['after'].verify()
    assert (h.folder/'complete.json').exists() and (h.folder/'failure.json').exists()


@pytest.mark.parametrize('failure',['runtime-image','proof-extra'])
def test_unverified_running_code_does_not_install(lifecycle,failure):
    h,e,s,_=lifecycle(failure)
    assert h.apply(lambda _:True)['status']=='saved-work-not-enabled-restored-old'
    assert 'operator-install' not in e and not s['schema']


def test_source_rejection_and_no_consent_precede_mutation(lifecycle):
    h,e,_,_=lifecycle('image-sources')
    with pytest.raises(ValueError,match='API_INCOMPATIBLE'):
        h.apply(lambda _:True)
    assert not h.folder.exists() and 'close' not in e


def test_explicit_scope_refusal_never_runs_preflight(lifecycle):
    h,e,_,_=lifecycle()
    with pytest.raises(ValueError):
        h.apply(lambda _:False)
    assert e==[]


@pytest.mark.parametrize('value',[True,0,None,'false'])
def test_existing_or_uncertain_retention_forbids_legacy_adoption(lifecycle,value):
    h,e,s,_=lifecycle()
    s['schema']=value
    with pytest.raises(ValueError,match='LEGACY_ROLLBACK_UNSAFE'):
        h.apply(lambda _:True)
    assert 'stop' not in e and 'close' not in e and not h.folder.exists()


def test_both_start_failures_stop_closed(lifecycle):
    h,e,s,_=lifecycle('both-starts')
    with pytest.raises(ValueError):
        h.apply(lambda _:True)
    assert e.count('start-before')==e.count('start-after')==1
    assert all(not g.verify() for g in h.gates.values()) and not s['schema']


def test_durable_claim_alone_prevents_legacy_start(lifecycle):
    h,e,_,m=lifecycle()
    h.folder.mkdir()
    (h.folder/'retention-install-claim.json').write_text('{}')
    with pytest.raises(ValueError,match='LEGACY_ROLLBACK_UNSAFE'):
        h.start('before')
    assert 'start-before' not in e
    assert m.SOURCE_CHECK.count('/app')==1


@pytest.fixture(scope='module')
def source_tree(tmp_path_factory):
    m=load('saved-work-rollout.py')
    folder=tmp_path_factory.mktemp('compatible-api')
    for path,pin in m.PINS.items():
        raw=subprocess.check_output(['git','show',m.SOURCE+':'+path],cwd=ROOT)
        assert len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256']
        out=folder/path
        out.parent.mkdir(parents=True,exist_ok=True)
        out.write_bytes(raw)
    return m,folder


def test_real_node_checks_all_pinned_compatible_sources(source_tree):
    m,folder=source_tree
    program=m.SOURCE_CHECK.replace("const root='/app';",'const root='+json.dumps(str(folder))+';')
    r=subprocess.run(['node','--input-type=module','-e',program+'\nconsole.log(JSON.stringify(verifySources()));'],
                     capture_output=True,check=True,timeout=15)
    assert json.loads(r.stdout)=={'status':'saved-work-api-sources-verified','sourceCommit':m.SOURCE,'files':7}


def test_real_node_refuses_changed_reader_before_operator(source_tree):
    m,folder=source_tree
    path=folder/'server/storage/postgres/ai-private-result-repository.ts'
    original=path.read_bytes()
    try:
        path.write_bytes(bytes([original[0] ^ 1]) + original[1:])
        program=m.SOURCE_CHECK.replace("const root='/app';",'const root='+json.dumps(str(folder))+';')
        r=subprocess.run(['node','--input-type=module','-e',program+'\nverifySources();'],
                         capture_output=True,timeout=15,check=False)
        assert r.returncode!=0 and not r.stdout
        assert b'SAVED_WORK_SOURCE_' in r.stderr
    finally:
        path.write_bytes(original)


def test_real_node_operator_program_is_valid_javascript(source_tree):
    m,folder=source_tree
    program=m.SOURCE_CHECK.replace("const root='/app';",'const root='+json.dumps(str(folder))+';')
    program+=m.OPERATOR.replace('__COMMAND_JSON__','[]')
    subprocess.run(['node','--input-type=module','--check'],input=program,text=True,
                   capture_output=True,timeout=15,check=True)


@pytest.mark.parametrize('frame',[b'1'*64+b'\n',b'1'*64,b'',b'1'*66+b'\n'])
def test_real_node_forwards_only_valid_stdin_to_operator(source_tree,tmp_path,frame):
    m,folder=source_tree
    operator=tmp_path/'synthetic-operator.mjs'
    operator.write_text("if(process.env.DATABASE_URL!=='postgresql://postgres:'+'1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_"+m.ID+"')throw Error('WRONG_DB');console.log(JSON.stringify({status:'synthetic-receipt'}));")
    program=m.SOURCE_CHECK.replace("const root='/app';",'const root='+json.dumps(str(folder))+';')
    program+=m.OPERATOR.replace('__COMMAND_JSON__',json.dumps([str(operator)]))
    r=subprocess.run(['node','--input-type=module','-e',program],input=frame,
                     capture_output=True,timeout=15,check=False)
    if frame==b'1'*64+b'\n':
        assert r.returncode==0 and json.loads(r.stdout)=={'status':'synthetic-receipt'}
    else:
        assert r.returncode!=0 and not r.stdout
    assert b'1'*64 not in r.stdout+r.stderr
