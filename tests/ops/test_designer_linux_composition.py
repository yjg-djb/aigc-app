"""Actual Linux pipes/Progress + dual dump/restore + Node migration on local Docker.
Service state and host-key sealing remain explicitly synthetic; no live installation.
"""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import time
import types
import unittest
import uuid
import importlib.util
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


ROOT = Path(__file__).parents[2]
F = load(Path(__file__).with_name('test_designer_maintenance_flow.py'))
M = load(Path(__file__).with_name('test_designer_container_migration.py'))
B = load(ROOT / 'ops/management/backup-rehearsal.py')
W = load(ROOT / 'ops/designer-orders/maintenance-worker.py')
SUCCESSOR = load(ROOT / 'ops/designer-orders/maintenance-successor-database.py')


def docker(args, raw=None):
    return B.command(B.DOCKER + args, raw)


def inspect(kind, name):
    return json.loads(docker([kind, 'inspect', name]))[0]


class LinuxCompositionTests(unittest.TestCase):
    def setUp(self):
        F.MaintenanceFlowTests.setUp(self)
        self.owned = []
        self.volumes = []
        self.takeover = None
        self.run_id = uuid.uuid4().hex[:12]
        self.db = {}
        self.baseline_plan = None
        try:
            owner = inspect('container', os.environ['DESIGNER_TEST_CONTAINER'])
            self.host_root = next(m['Source'] for m in owner['Mounts'] if m['Destination'] == '/work')
            # Docker Desktop reports Windows bind paths even to its Linux client.
            if len(self.host_root) > 2 and self.host_root[1:3] in (':\\', ':/'):
                self.host_root = '/run/desktop/mnt/host/' + self.host_root[0].lower() + self.host_root[2:].replace('\\', '/')
            # Daemon-owned absolute bind source, discovered from this exact test container.
            self.assertTrue(self.host_root.startswith('/'))
            B.SOURCES = {short: (role, user, database, M.PG) for short, role, user, database in
                         [('app', 'app-db', 'synthetic', 'app_test'), ('identity', 'identity-db', 'identity_user', 'identity_test')]}
            identities = {}
            for short, (role, user, database, image) in B.SOURCES.items():
                volume = 'ido-designer-linux-' + self.run_id + '-' + short + '-data'
                docker(['volume', 'create', '--label', 'io.ido.designer-test=' + self.run_id, volume])
                self.volumes.append(volume)
                cid = docker(['run', '-d', '--name', 'ido-designer-linux-' + self.run_id + '-' + short,
                    '--network', 'none', '--log-driver', 'none', '--mount', 'type=volume,source=' + volume + ',target=/var/lib/postgresql/data',
                    '-e', 'POSTGRES_USER=' + user, '-e', 'POSTGRES_DB=' + database,
                    '-e', 'POSTGRES_PASSWORD=' + M.PASSWORD, '-e', 'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256', image]).decode().strip()
                self.owned.append(cid)
                self.db[role] = dict(containerId=cid, image=image, user=user, database=database)
                for _ in range(60):
                    ready = subprocess.run(B.DOCKER + ['exec', cid, 'pg_isready', '-U', user], capture_output=True)
                    settled = subprocess.run(B.DOCKER + ['exec', cid, 'sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'], capture_output=True)
                    if ready.returncode == settled.returncode == 0:
                        break
                    time.sleep(0.2)
                else:
                    self.fail('TEST_DATABASE_START_TIMEOUT')
                raw = docker(['exec', cid, 'psql', '-X', '-qAt', '-U', user, '-d', database, '-c',
                    "SELECT json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();"])
                identities[role] = hashlib.sha256(json.dumps(json.loads(raw), separators=(',', ':')).encode()).hexdigest()
            self.node(M.IMPORTS + """
import {readFile} from 'node:fs/promises';
import {applyPostgresMigrations} from '/app/server/storage/postgres/migrations.ts';
import {managementAppRuntimeMigrations} from '/app/server/candidates/agent-app-migrations.ts';
try {await db.query(await readFile('/fixture.sql','utf8'));await applyPostgresMigrations(db,managementAppRuntimeMigrations);}finally{await db.close();}
""")
            identity = self.db['identity-db']
            docker(['exec', identity['containerId'], 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', identity['user'],
                    '-d', identity['database'], '-c', "CREATE TABLE fixture(id integer primary key, value text); INSERT INTO fixture VALUES(1,'synthetic');"])
            self.scope.update(databaseIdentity=identities['app-db'], identityDatabaseIdentity=identities['identity-db'],
                              image=M.NODE, deliverySha256=F.FLOW.U.MANIFEST)
            # Actual Linux clock, not the controlled clock from the smaller fixture.
            self.flow = F.FLOW.MaintenanceFlow(self.context, self.progress, self.scope, baseline_sha256=self.baseline,
                                            authorize=lambda action, scope: self.allowed and scope == self.scope)
            self.common.inspect = inspect
            observed_docker = self.common.docker
            def common_docker(args, raw=None, **kwargs):
                if any('label=io.ido.mobile-candidate-deployment=' in arg for arg in args):
                    return observed_docker(args)
                try:
                    return B.command(B.DOCKER + args, raw, **kwargs)
                except Exception:
                    raise self.common.DeployError('TEST_DOCKER_FAILED') from None
            self.common.docker = common_docker
            master = os.urandom(32)

            def seal(raw):
                nonce = os.urandom(12)
                return nonce + AESGCM(master).encrypt(nonce, raw, b'linux-test-host-key')

            self.host_key = types.SimpleNamespace(encrypt=seal,
                decrypt=lambda raw: AESGCM(master).decrypt(raw[:12], raw[12:], b'linux-test-host-key'))
        except BaseException:
            self.tearDown()
            raise

    def new_flow(self):
        return F.MaintenanceFlowTests.new_flow(self)

    def node(self, script, image=M.NODE):
        return docker(['run', '--rm', '--network', 'container:' + self.db['app-db']['containerId'], '--read-only',
            '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--mount',
            'type=bind,source=' + self.host_root + '/ops/designer-orders,target=/app/ops/designer-orders,readonly',
            '--mount', 'type=bind,source=' + self.host_root + '/ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql,target=/fixture.sql,readonly',
            '--entrypoint', 'node', image, '--input-type=module', '--eval', script])

    def database_source(self, role):
        value = self.db[role]
        state = inspect('container', value['containerId'])
        self.assertEqual(state['Image'], value['image'])
        self.assertEqual(state['HostConfig']['NetworkMode'], 'none')
        self.assertTrue(state['State']['Running'])
        return dict(value)

    def create_worker(self, plan, mode):
        sha = self.flow.plan_sha(plan)
        name = 'ido-designer-linux-' + self.run_id + '-' + mode
        labels = dict(inspect('image', M.NODE)['Config'].get('Labels') or {})
        labels.update({'io.ido.designer-migration.plan': sha, 'io.ido.designer-migration.role': 'schema-worker'})
        command = (['--input-type=module', '--eval', M.WORKER, json.dumps(plan), mode] if mode in ('before-commit', 'lost-commit') else
                   ['/app/ops/designer-orders/maintenance-entry.ts', json.dumps(plan), json.dumps(dict(user='synthetic', database='app_test'))])
        args = ['create', '-i', '--name', name, '--network', 'container:' + self.db['app-db']['containerId'],
                '--user', '1000:1000', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
                '--restart', 'no', '--log-driver', 'none', '--memory', '384m', '--pids-limit', '64', '--mount',
                'type=bind,source=' + self.host_root + '/ops/designer-orders,target=/app/ops/designer-orders,readonly']
        for key, value in labels.items():
            args += ['--label', key + '=' + value]
        cid = docker([*args, '--entrypoint', 'node', M.NODE, *command]).decode().strip()
        self.owned.append(cid)
        value = inspect('container', cid)
        binding = dict(containerId=cid, databaseContainerId=self.db['app-db']['containerId'], planSha256=sha,
            executionId=self.common.ID, image=M.NODE, name=name, labels=labels, command=command,
            environment=value['Config']['Env'], mounts={m['Destination']: dict(source=m['Source'], type=m['Type'], rw=m['RW']) for m in value['Mounts']})
        self.assertNotIn(M.PASSWORD, json.dumps(value['Config']))
        path = self.common.PRIVATE / ('worker-' + mode + '.json')
        self.common.write_new(path, self.common.canonical(binding), 0o400)
        self.assertEqual(json.loads(self.common.read(path, mode=0o400)), binding)
        return binding

    def tearDown(self):
        if self.takeover is not None:
            self.takeover.close()
        for role in ('app-db', 'identity-db'):
            name = 'ido-designer-maintenance-' + self.common.ID + '-' + role
            rows = docker(['container', 'ls', '-aq', '--filter', 'name=^/' + name + '$']).decode().split()
            for cid in rows:
                # Only this disposable test's source volumes authorize cleanup.
                value = inspect('container', cid)
                if any(m.get('Name') in self.volumes for m in value['Mounts']):
                    docker(['rm', '-f', cid])
        for cid in reversed(self.owned):
            docker(['rm', '-f', cid])
        for volume in self.volumes:
            docker(['volume', 'rm', volume])
        F.MaintenanceFlowTests.tearDown(self)

    def test_real_dual_backup_migration_lost_commit_and_resume(self):
        self.exercise_composition(expire=False)

    def test_actual_host_entry_runs_real_takeover_backup_migration_and_resume(self):
        E = load(ROOT / 'ops/designer-orders/maintenance-host-entry.py')
        self.progress.close()
        baseline = {**self.initial, 'phase': 'opened', 'revision': 235}
        (self.common.PRIVATE / 'progress.json').write_bytes(self.common.canonical(baseline))
        E.BASELINE = hashlib.sha256(self.common.canonical(baseline)).hexdigest()
        E.IDENTITIES = {key: self.scope[key] for key in ('databaseIdentity', 'identityDatabaseIdentity')}
        runtime = ROOT / '.tmp/business-release/expiry-runtime-20260921-v1/runtime'
        E.OLD_RUNTIME = Path(self.host_root) / runtime.relative_to(ROOT)
        module = E.module
        # Docker bind sources use daemon paths; Python sibling imports use the
        # suite's /work mount. Production has one shared absolute host path.
        E.module = lambda name, raw, path: module(name, raw,
            runtime / Path(path).relative_to(E.OLD_RUNTIME) if str(path).startswith(str(E.OLD_RUNTIME) + '/') else path)
        template = dict(compose={'services': {}}, volumes={})
        for index, (_, (role, user, database, image)) in enumerate(B.SOURCES.items()):
            template['compose']['services'][role] = dict(image=image, environment={'POSTGRES_USER': user, 'POSTGRES_DB': database})
            template['volumes'][role] = dict(name=self.volumes[index], labels={'io.ido.designer-test': self.run_id})
        old = self.context['runtimes']['after']
        old['template'] = template
        old['manifest']['files'] = json.loads((runtime / 'ai-deployment-manifest.json').read_bytes())['files']
        read = self.common.read
        def relocated(path, *args, **kwargs):
            if str(path).startswith(str(E.OLD_RUNTIME) + '/'):
                return (runtime / Path(path).relative_to(E.OLD_RUNTIME)).read_bytes()
            if path == Path(F.FLOW.U.AFTER) / 'runtime/linux-admission.py':
                return b'def verify(*args):\n return False\n'
            return read(path, *args, **kwargs)
        self.common.read = relocated
        original_progress = self.common.Progress
        def progress(pin):
            self.progress = original_progress(pin)
            return self.progress
        self.common.Progress = progress
        self.common.target = lambda: None  # Explicit disposable-host identity fixture.
        window = load(ROOT / 'ops/designer-orders/maintenance-review.py').W
        self.context['modules']['operator'].F.PLAN.update(acceptanceId=window.ACCEPTANCE, afterTemplate=window.TEMPLATE)
        proof_queries, credential_opens, credential_closes = [], [], []
        def query(sql):
            self.assertEqual(sql, window.SQL)
            proof_queries.append(True)
            return dict(databaseNow=time.time(), acceptanceId=window.ACCEPTANCE, scopeHash=window.SCOPE,
                state='completed', purpose='probe', decision='allow', completedAt=time.time() - 3600)
        # Provider/old HTTP readiness are controlled observations, not paid calls.
        self.context['modules']['renewal'] = object()
        self.context['modules']['database'] = types.SimpleNamespace(Database=lambda *args: types.SimpleNamespace(
            verify_schema=lambda: True, verify_idle=lambda state: state['status'] == 'ready', database=query))
        self.context['backup'] = B
        def credentials():
            credential_opens.append(True)
            return types.SimpleNamespace(execution_id=self.common.ID,
                frame=lambda role: bytearray((M.PASSWORD + '\n').encode()),
                close=lambda: credential_closes.append(True))
        self.common.credentials = credentials
        U = F.FLOW.U
        prior_units = U.BASE.ROOT
        self.addCleanup(setattr, U.BASE, 'ROOT', prior_units)
        U.BASE.ROOT = self.root / 'units'
        U.BASE.ROOT.mkdir(mode=0o755)
        units = {unit: dict(unit=b'fixture-unit', theme=b'fixture-theme') for unit in U.BASE.UNITS}
        for unit, data in units.items():
            folder = U.BASE.ROOT / (unit + '.d')
            folder.mkdir(mode=0o755)
            self.common.write_new(U.BASE.ROOT / unit, data['unit'], 0o644)
            self.common.write_new(folder / U.BASE.THEME, data['theme'], 0o644)
            self.common.write_new(folder / U.BASE.DROPIN, U.BASE.dropins(U.BEFORE)[unit], 0o644)
        active, forced_failure, service_commands = [False], [False], []
        successor_ids = []
        command = self.common.command
        def stop(args, **kwargs):
            if args == ['/usr/bin/systemctl', 'daemon-reload']:
                return b''
            if args[1] == 'show' and args[-1] == '--property=FragmentPath,DropInPaths,NeedDaemonReload':
                unit = args[2]
                folder = U.BASE.ROOT / (unit + '.d')
                return (f'FragmentPath={U.BASE.ROOT / unit}\nDropInPaths={folder / U.BASE.THEME} {folder / U.BASE.DROPIN}\nNeedDaemonReload=no\n').encode()
            if args[1] == 'show' and args[3:] == ['--property=LoadState,ActiveState,Result', '--all']:
                running = active[0] and args[2] == F.FLOW.V.BASE.MAIN
                return ('LoadState=loaded\nActiveState=' + ('active' if running else 'inactive') + '\nResult=success\n').encode()
            if args[1] == 'show' and args[3:] == ['--property=ActiveState', '--value']:
                return b'active' if active[0] and args[2] == F.FLOW.V.BASE.MAIN else b'inactive'
            if args[:2] == ['/usr/bin/systemctl', 'start']:
                service_commands.append('start')
                self.assertEqual(successor_ids, [])
                for index, (_, (role, user, database, image)) in enumerate(B.SOURCES.items()):
                    cid = docker(['run', '-d', '--name', 'ido-host-finish-' + self.run_id + '-' + role,
                        '--network', 'none', '--log-driver', 'none', '--mount',
                        'type=volume,source=' + self.volumes[index] + ',target=/var/lib/postgresql/data',
                        '-e', 'POSTGRES_USER=' + user, '-e', 'POSTGRES_DB=' + database, image]).decode().strip()
                    self.owned.append(cid)
                    successor_ids.append(cid)
                    self.db[role] = dict(containerId=cid, image=image, user=user, database=database)
                    for _ in range(60):
                        if subprocess.run(B.DOCKER + ['exec', cid, 'pg_isready', '-h', '127.0.0.1', '-U', user], capture_output=True).returncode == 0:
                            break
                        time.sleep(.2)
                    else:
                        self.fail('HOST_SUCCESSOR_DATABASE_NOT_READY')
                active[0] = True
                self.state.update(status='ready', pending=None)
                self.state['resources']['container'] = {role: row['containerId'] for role, row in self.db.items()}
                return b''
            if args[:2] == ['/usr/bin/systemctl', 'stop'] and successor_ids:
                service_commands.append('stop')
                for cid in successor_ids:
                    docker(['stop', '--time', '30', cid])
                    docker(['rm', cid])
                    self.owned.remove(cid)
                active[0] = False
                self.state['status'] = 'stopped'
                self.state['resources']['container'] = {}
                return b''
            result = command(args, **kwargs)
            if args[:2] == ['/usr/bin/systemctl', 'stop']:
                for value in self.db.values():
                    docker(['stop', '--time', '30', value['containerId']])
                    docker(['rm', value['containerId']])
                    self.owned.remove(value['containerId'])
            return result
        self.common.command = stop
        test = self
        class Flow(F.FLOW.MaintenanceFlow):
            def __init__(self, *args, **kwargs):
                super().__init__(*args, **kwargs)
                test.flow = self
            def prepare_with_takeover(self, *args, **kwargs):
                result = super().prepare_with_takeover(*args, **kwargs)
                test.takeover = result[3]
                return result
        def observer(ctx, current, *args):
            result = F.FLOW.S.RuntimeStopGuard(ctx, current)
            result.health.verify_ready = lambda *args: True
            return result
        def dual(ctx, current, *args):
            result = observer(ctx, current)
            result.state = lambda: json.loads(json.dumps(self.state))
            result.health.runtimes = {'old': old, 'new': dict(manifest={'newTemplateSha256': SUCCESSOR.TEMPLATE}, state=old['state'])}
            return result
        def delivery(folder, manifest, image):
            self.assertEqual((folder, manifest, image), (F.FLOW.U.AFTER, F.FLOW.U.MANIFEST, M.NODE))
            return inspect('image', image)['Id'] == M.NODE
        sources = {p.name: p.read_bytes() for p in (ROOT / 'ops/designer-orders').glob('*') if p.is_file()}
        def verify(_):
            self.assertEqual({p.name: p.read_bytes() for p in (ROOT / 'ops/designer-orders').glob('*') if p.is_file()}, sources)
            return sources
        def selected(which):
            return which == 'after' and all((U.BASE.ROOT / (unit + '.d') / U.BASE.DROPIN).read_bytes() == raw
                for unit, raw in U.BASE.dropins(U.AFTER).items())
        def transition(guard):
            self.assertTrue(guard())
            self.state['runtimeTemplateSha256'] = SUCCESSOR.TEMPLATE
            self.units_valid = False
            return True
        def successor_database(obs, guard, identity):
            def readback():
                self.assertTrue(guard())
                source = self.db['app-db']
                before = inspect('container', source['containerId'])
                self.assertTrue(before['State']['Running'])
                raw = docker(['exec', '-i', '--user', 'postgres', source['containerId'], 'psql', '-X', '--no-password',
                    '-h', '/var/run/postgresql', '-U', source['user'], '-d', source['database'], '-qAt', '-v', 'ON_ERROR_STOP=1'],
                    (SUCCESSOR.BASE.PREFIX + SUCCESSOR.SQL + '\nROLLBACK;\n').encode())
                self.assertEqual(inspect('container', source['containerId'])['State']['StartedAt'], before['State']['StartedAt'])
                self.assertTrue(guard())
                return SUCCESSOR.classify(SUCCESSOR.BASE.decode(raw), identity, source['database'])
            return types.SimpleNamespace(readback=readback)
        # Health/service transport are explicit fixtures; successor PGs, SQL,
        # unit files, retirement and the entire production finish method are real.
        candidate = types.SimpleNamespace(C=self.common, verify_image_delivery=delivery,
            baseline_units=lambda: units, verify_effective_units=selected, successor_database=successor_database,
            successor_health=lambda obs: lambda: active[0] and not forced_failure[0] and all(
                inspect('container', cid)['State']['Running'] for cid in successor_ids))
        loaded = {'flow': types.SimpleNamespace(**{**vars(F.FLOW), 'MaintenanceFlow': Flow,
            'S': types.SimpleNamespace(RuntimeStopGuard=observer, TransitionStopGuard=dual)}),
            'runtime-binding': types.SimpleNamespace(RuntimeBinding=lambda C: candidate),
            'transition-worker': types.SimpleNamespace(PINS={}, StateTransitionWorker=lambda *args: types.SimpleNamespace(transition_candidate=transition)),
            'host-key': types.SimpleNamespace(HostKey=lambda C: self.host_key)}
        loaded['review'] = types.SimpleNamespace(W=window, PLAN=self.context['modules']['operator'].F.PLAN,
            database=lambda ctx, C, state, guard: ctx['modules']['database'].Database(),
            verify_receipt=lambda *args: True)  # Provider receipt remains a fixture.
        E.context = lambda *args: (self.context, loaded, sources)
        verifier = types.SimpleNamespace(ROOT=Path(self.host_root) / 'ops', decode=json.loads, verify=verify)
        def execute(mode):
            return E.execute(verifier, 'f' * 64, mode=mode, authorize=lambda action, scope: scope == self.scope)
        try:
            original_cas = F.FLOW.J.MaintenanceJournal.compare_and_set
            def interrupt_completion(journal, before, after):
                if after['stage'] == 'migration-complete':
                    raise OSError('TEST_HOST_COMPLETION_INTERRUPTED')
                return original_cas(journal, before, after)
            F.FLOW.J.MaintenanceJournal.compare_and_set = interrupt_completion
            try:
                with self.assertRaises(ValueError):
                    execute('apply')
            finally:
                F.FLOW.J.MaintenanceJournal.compare_and_set = original_cas
            self.assertEqual(self.progress.value['revision'], 236)
            worker = inspect('container', 'ido-designer-migration-' + self.common.ID)
            self.assertEqual(worker['State']['Status'], 'exited')
            proof = (self.common.PRIVATE / 'designer-review-clock.json').read_bytes()
            intent = self.flow.intent.read_bytes()
            self.assertIsNone(self.progress.fd)
            self.assertEqual(execute('resume')['status'], 'candidate-ready-closed')
            self.assertEqual(execute('resume')['status'], 'candidate-ready-closed')
            self.assertEqual(inspect('container', worker['Id'])['State']['StartedAt'], worker['State']['StartedAt'])
            self.assertEqual(self.progress.value['revision'], 237)
            self.assertEqual(self.stops, 1)
            self.assertEqual(len(credential_opens), 2)  # One dual-DB provider plus one worker provider.
            self.assertEqual(credential_opens, credential_closes)
            self.assertEqual(proof_queries, [True])
            self.assertEqual((self.common.PRIVATE / 'designer-review-clock.json').read_bytes(), proof)
            self.assertEqual(self.flow.intent.read_bytes(), intent)
            self.assertEqual(service_commands, ['start'])
            self.assertTrue((self.common.PRIVATE / 'designer-database-retirement.json').exists())
            forced_failure[0] = True
            with self.assertRaises(ValueError):
                execute('resume')
            self.assertEqual(service_commands, ['start', 'stop'])
            self.assertEqual(execute('cleanup')['status'], 'candidate-stopped')
            self.assertEqual(service_commands, ['start', 'stop'])
        finally:
            rows = docker(['container', 'ls', '-aq', '--filter', 'name=^/ido-designer-migration-' + self.common.ID + '$']).decode().split()
            for cid in rows:
                self.owned.append(cid)

    def test_expired_worker_cleanup_reads_database_without_completing_journal(self):
        self.exercise_composition(expire=True)

    def exercise_composition(self, *, expire):
        self.flow.prepare(1800)
        self.flow.stop()
        # Real old PostgreSQL owners release both persistent source volumes.
        for source in self.db.values():
            docker(['stop', '--time', '30', source['containerId']])
            docker(['rm', source['containerId']])
            self.owned.remove(source['containerId'])
        runtime = ROOT / '.tmp/business-release/expiry-runtime-20260921-v1/runtime'
        start = load(runtime / 'runtime/linux-start.py')
        launcher = runtime / 'release' / self.common.ID / 'service-start.sh'
        launcher_host = self.host_root + '/' + launcher.relative_to(ROOT).as_posix()
        read = self.common.read
        # Explicit fixture mount translation; production receives real root-owned paths.
        self.common.read = lambda path, *args, **kwargs: (launcher.read_bytes() if str(path) == launcher_host else read(path, *args, **kwargs))
        template = dict(compose={'services': {}}, volumes={})
        for index, (_, (role, user, database, image)) in enumerate(B.SOURCES.items()):
            template['compose']['services'][role] = dict(image=image, environment={'POSTGRES_USER': user, 'POSTGRES_DB': database})
            template['volumes'][role] = dict(name=self.volumes[index], labels={'io.ido.designer-test': self.run_id})
        frames, opens = [], []
        def credentials():
            opens.append(True)
            def frame(role):
                value = bytearray((M.PASSWORD + '\n').encode())
                frames.append(value)
                return value
            return types.SimpleNamespace(execution_id=self.common.ID, frame=frame, close=lambda: None)
        options = dict(observer=self.flow.stop_guard, template=template, launcher=launcher_host,
            launcher_sha256=hashlib.sha256(launcher.read_bytes()).hexdigest(), attachment=start.Attachment, credentials=credentials)
        original_docker = self.common.docker
        window_before = self.flow.intent.read_bytes()
        def lost_create(args, raw=None, **kwargs):
            result = original_docker(args, raw, **kwargs)
            if args[:2] == ['container', 'create']:
                raise OSError('TEST_CREATE_REPLY_LOST')
            return result
        self.common.docker = lost_create
        with self.assertRaises(OSError):
            self.flow.prepare_with_takeover(B, self.host_key, **options)
        app_name = 'ido-designer-maintenance-' + self.common.ID + '-app-db'
        created = inspect('container', app_name)
        self.assertEqual(created['State']['Status'], 'created')
        self.assertEqual(opens, [])
        self.assertFalse((self.common.PRIVATE / 'designer-database-app-db-binding.json').exists())
        self.assertFalse((self.common.PRIVATE / 'designer-backup-intent.json').exists())
        def lost_ready(args, raw=None, **kwargs):
            result = original_docker(args, raw, **kwargs)
            if raw == b"BEGIN READ ONLY; SET LOCAL statement_timeout='3s'; SELECT 1; ROLLBACK;":
                raise OSError('TEST_DATABASE_READY_REPLY_LOST')
            return result
        self.common.docker = lost_ready
        with self.assertRaises(OSError):
            self.flow.prepare_with_takeover(B, self.host_key, **options)
        started = inspect('container', app_name)
        self.assertEqual(started['Id'], created['Id'])
        self.assertTrue(started['State']['Running'])
        self.assertTrue((self.common.PRIVATE / 'designer-database-app-db-start.json').exists())
        self.assertFalse((self.common.PRIVATE / 'designer-database-identity-db-start.json').exists())
        self.common.docker = original_docker
        plan, journal, evidence, self.takeover, handoff = self.flow.prepare_with_takeover(B, self.host_key, **options)
        self.db = {role: self.takeover.source(role) for role in self.takeover.ROLES}
        self.assertEqual(len(opens), 2)  # First app start, then untouched identity start only.
        self.assertEqual(len(frames), 2)
        self.assertTrue(all(not any(frame) for frame in frames))
        self.assertEqual(inspect('container', app_name)['State']['StartedAt'], started['State']['StartedAt'])
        self.assertEqual(self.flow.intent.read_bytes(), window_before)
        for role, source in handoff.sources.items():
            self.assertEqual(source.verify()['containerId'], self.db[role]['containerId'])
            self.assertNotIn(M.PASSWORD, json.dumps(inspect('container', self.db[role]['containerId'])['Config']))
        # Re-entry observes both started owners; no secret provider or second attach.
        replay_plan, _, _, replay, replay_handoff = self.flow.prepare_with_takeover(B, self.host_key, **options)
        self.assertEqual(replay_plan, plan)
        self.assertEqual(len(opens), 2)
        self.assertEqual(replay.attachments, [])
        self.assertEqual({r: s.binding for r, s in replay_handoff.sources.items()}, {r: s.binding for r, s in handoff.sources.items()})
        self.assertEqual(self.takeover.readback(plan['databaseIdentity']), dict(state='source',
            schema='0123_management_account_domains', databaseIdentity=plan['databaseIdentity'], admissionOpened=False))
        with self.assertRaises(ValueError):
            self.takeover.readback('0' * 64)
        receipt_raw = self.common.read(self.common.PRIVATE / 'designer-backup-complete.json', mode=0o400)
        receipt = json.loads(receipt_raw)['receipt']
        self.assertEqual(set(receipt['databases']), {'app-db', 'identity-db'})
        self.assertTrue(all(row['archiveBytes'] > 100 for row in receipt['databases'].values()))
        outcomes = []

        def run(mode, success):
            binding = self.create_worker(plan, mode)

            def reconcile(code, ended):
                self.assertFalse(inspect('container', binding['containerId'])['State']['Running'])
                journal.assert_lease()
                outcome = self.takeover.readback(plan['databaseIdentity'])
                outcomes.append(outcome['state'])
                return outcome['state'] == 'target'

            credentials = types.SimpleNamespace(execution_id=self.common.ID,
                frame=lambda role: bytearray((M.PASSWORD + '\n').encode()))
            def source_guard():
                evidence()
                self.database_source('app-db')
                return True
            if success:
                self.assertEqual(W.run_verified_container(self.common, binding, journal, evidence, source_guard,
                    reconcile, credentials), dict(status='migration-complete', admissionOpened=False))
            else:
                with self.assertRaises(ValueError):
                    W.run_verified_container(self.common, binding, journal, evidence, source_guard, reconcile, credentials)

        run('before-commit', False)
        self.assertEqual(journal.read()['stage'], 'migration-intent')
        self.assertEqual(outcomes, ['source'])
        run('lost-commit', False)
        self.assertEqual(journal.read()['stage'], 'migration-intent')
        self.assertEqual(outcomes, ['source', 'target'])
        def ledger():
            return docker(['exec', self.db['app-db']['containerId'], 'psql', '-X', '-qAt', '-U', 'synthetic', '-d', 'app_test',
                           '-c', 'SELECT json_agg(t ORDER BY id) FROM app_schema_migrations t;'])
        committed = ledger()
        self.assertEqual(len(json.loads(committed)), 127)
        # Reopen verified plan/backup/journal under the same actual Progress lease.
        before = self.progress.value['revision']
        plan2, journal2, evidence2 = self.flow.prepare_with_engine(B, self.database_source, self.host_key)
        self.assertEqual(plan2, plan)
        self.assertEqual(journal2.read(), journal.read())
        self.assertEqual(evidence2(), evidence())
        source_hashes = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                         for p in (ROOT / 'ops/designer-orders').glob('*.ts')}
        def verify_sources():
            self.assertEqual({p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                for p in (ROOT / 'ops/designer-orders').glob('*.ts')}, source_hashes)
            return True
        worker_secret_opens, worker_secret_closes = [], []
        def worker_credentials():
            worker_secret_opens.append(True)
            return types.SimpleNamespace(execution_id=self.common.ID,
                frame=lambda role: bytearray((M.PASSWORD + '\n').encode()),
                close=lambda: worker_secret_closes.append(True))
        def migrate(*, recover=False):
            return self.flow.migrate_with_worker(self.takeover, B, self.host_key,
                self.host_root + '/ops/designer-orders', verify_sources, worker_credentials, recover=recover)
        # Production create/dispatch path, including a real lost Docker create reply.
        self.common.docker = lost_create
        with self.assertRaises(OSError):
            migrate()
        worker_name = 'ido-designer-migration-' + self.common.ID
        created_worker = inspect('container', worker_name)
        self.owned.append(created_worker['Id'])
        self.assertEqual(created_worker['State']['Status'], 'created')
        self.assertEqual(worker_secret_opens, [])
        self.assertFalse((self.common.PRIVATE / 'designer-worker-binding.json').exists())
        self.common.docker = original_docker
        original_cas = F.FLOW.J.MaintenanceJournal.compare_and_set
        def lose_completion(instance, old, new):
            if new['stage'] == 'migration-complete':
                raise OSError('TEST_COMPLETION_RECORD_INTERRUPTED')
            return original_cas(instance, old, new)
        F.FLOW.J.MaintenanceJournal.compare_and_set = lose_completion
        try:
            with self.assertRaises(ValueError):
                migrate()
        finally:
            F.FLOW.J.MaintenanceJournal.compare_and_set = original_cas
        actual_worker = inspect('container', worker_name)
        self.assertEqual(actual_worker['Id'], created_worker['Id'])
        self.assertEqual(actual_worker['State']['Status'], 'exited')
        self.assertEqual(journal.read()['stage'], 'migration-intent')
        # An uncertain dispatch is never retried; explicit authoritative recovery
        # finishes the journal only after observing the committed exact target.
        with self.assertRaises(ValueError):
            migrate()
        self.assertEqual(worker_secret_opens, [True])
        if expire:
            original_intent = self.flow.intent.read_bytes()
            original_progress = self.common.read(self.progress.path, mode=0o600)
            # This independent disposable run advances only its injected clock;
            # the saved intent and all production checks remain unchanged.
            started = self.flow.read(self.flow.intent)['started']
            expired = {**started, 'uptime': started['uptime'] + 1801, 'wall': started['wall'] + 1801}
            self.flow.sample = lambda: dict(expired)
            with self.assertRaises(ValueError):
                migrate(recover=True)
            with self.assertRaises(ValueError):
                self.takeover.readback(plan['databaseIdentity'])
            def cleanup():
                return self.flow.cleanup_worker(self.takeover, self.host_root + '/ops/designer-orders', verify_sources)
            result = cleanup()
            self.assertEqual(result['outcome']['state'], 'target')
            self.assertEqual(cleanup(), result)
            self.assertEqual(journal.read()['stage'], 'migration-intent')
            self.assertEqual(self.common.read(self.progress.path, mode=0o600), original_progress)
            self.assertEqual(self.flow.intent.read_bytes(), original_intent)
            self.assertEqual(worker_secret_opens, [True])
            self.assertEqual(inspect('container', worker_name)['State']['StartedAt'], actual_worker['State']['StartedAt'])
            self.allowed = False
            with self.assertRaises(ValueError):
                cleanup()
            self.assertFalse((self.common.PRIVATE / 'designer-service-start-dispatch.json').exists())
            return
        self.assertEqual(migrate(recover=True), dict(status='migration-complete', admissionOpened=False))
        self.assertTrue((self.common.PRIVATE / 'designer-worker-recovery.json').exists())
        outcomes.append(self.takeover.readback(plan['databaseIdentity'])['state'])
        self.assertEqual(self.progress.value['revision'], before + 1)
        self.assertEqual(journal.read()['stage'], 'migration-complete')
        self.assertEqual(migrate(), dict(status='migration-complete', admissionOpened=False))
        self.assertEqual(inspect('container', worker_name)['State']['StartedAt'], actual_worker['State']['StartedAt'])
        self.assertEqual(worker_secret_opens, [True])
        self.assertEqual(worker_secret_closes, [True])
        outcomes.append(self.takeover.readback(plan['databaseIdentity'])['state'])
        self.assertEqual(self.progress.value['revision'], before + 1)
        self.assertEqual(ledger(), committed)
        self.assertEqual(self.common.read(self.common.PRIVATE / 'designer-backup-complete.json', mode=0o400), receipt_raw)
        self.assertEqual(self.stops, 1)
        self.assertFalse(self.flow.stop_guard.admission())
        self.assertEqual(outcomes, ['source', 'target', 'target', 'target'])
        # Reopen real encrypted archives through the new selection boundary.
        # Only effective-unit/delivery observations remain controlled here; this
        # check does not execute unit replacement or pretend to start systemd.
        self.units_valid = False
        self.assertEqual(self.takeover.source('app-db'), self.db['app-db'])
        baseline = {unit: dict(unit=b'fixture-unit', theme=b'fixture-theme') for unit in F.FLOW.U.BASE.UNITS}
        def selected_readback():
            return self.takeover.readback(plan['databaseIdentity'])
        def successor_readback():
            raw = self.node(M.IMPORTS + "import {readDesignerMaintenanceOutcome as readback} from '/app/ops/designer-orders/maintenance-readback.ts';try{console.log(JSON.stringify(await readback(db," + json.dumps(plan['databaseIdentity']) + ")));}finally{await db.close();}")
            return json.loads(raw)
        frozen_raw, window_raw = self.flow.frozen.read_bytes(), self.flow.intent.read_bytes()
        revision = self.progress.value['revision']
        for _ in range(2):
            selection = self.flow.select_with_engine(self.flow.stop_guard, B, self.takeover.source, self.host_key,
                baseline, readback=selected_readback,
                delivery=lambda *args: args == (F.FLOW.U.AFTER, F.FLOW.U.MANIFEST, F.FLOW.U.IMAGE))
            self.assertEqual(selection.plan, plan)
        self.assertEqual(self.flow.frozen.read_bytes(), frozen_raw)
        self.assertEqual(self.flow.intent.read_bytes(), window_raw)
        self.assertEqual(self.progress.value['revision'], revision)
        self.assertEqual(self.common.read(self.common.PRIVATE / 'designer-backup-complete.json', mode=0o400), receipt_raw)
        self.assertEqual(self.stops, 1)
        old_gate = self.node(M.IMPORTS + """
import {readPostgresSchemaGate} from '/app/server/storage/postgres/runtime-schema-gate.ts';
import {managementAppRuntimeMigrations} from '/app/server/candidates/agent-app-migrations.ts';
try {console.log(JSON.stringify({compatible:(await readPostgresSchemaGate(db,managementAppRuntimeMigrations,'0123_management_account_domains')).compatible}));}
finally {await db.close();}
""", image='sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e')
        self.assertEqual(json.loads(old_gate), {'compatible': False})
        # Retire the actual provisioned owners using this migration's completed
        # journal and authoritative source DB readback. Unit/state selection is
        # still a fixture; volume release and successor ownership are real.
        def retirement_guard():
            self.flow._window('selection')
            self.assertTrue(self.flow.stop_guard.verify())
            return True
        retirement = F.FLOW.D.DatabaseRetirement(handoff, journal, plan,
            guard=retirement_guard, target=selected_readback)
        retired = retirement.retire()
        self.assertEqual(retired['status'], 'maintenance-databases-released')
        self.assertTrue(handoff.verify_released())
        self.assertEqual(retirement.retire(), retired)
        self.assertTrue(retirement.verify_receipt())
        reopened = F.FLOW.D.DatabaseTakeover(self.common, self.flow.stop_guard, self.flow.stop_guard.verify,
            lambda: self.fail('Metadata reopening cannot authorize/start databases'), template, launcher_host,
            options['launcher_sha256'], self.takeover.scope_sha,
            lambda *args: self.fail('Retired containers cannot be started'),
            lambda: self.fail('Recovery metadata cannot decrypt credentials'))
        restored_handoff = reopened.reopen()
        self.assertEqual({r: s.binding for r, s in restored_handoff.sources.items()},
                         {r: s.binding for r, s in handoff.sources.items()})
        self.assertTrue(restored_handoff.verify_released())
        for index, (_, (role, user, database, image)) in enumerate(B.SOURCES.items()):
            successor = docker(['run', '-d', '--name', 'ido-designer-linux-' + self.run_id + '-successor-' + role,
                '--network', 'none', '--log-driver', 'none', '--mount',
                'type=volume,source=' + self.volumes[index] + ',target=/var/lib/postgresql/data',
                '-e', 'POSTGRES_USER=' + user, '-e', 'POSTGRES_DB=' + database, image]).decode().strip()
            self.owned.append(successor)
            self.db[role] = dict(containerId=successor, image=image, user=user, database=database)
            for _ in range(60):
                result = subprocess.run(B.DOCKER + ['exec', successor, 'pg_isready', '-h', '127.0.0.1', '-U', user], capture_output=True)
                if result.returncode == 0:
                    break
                time.sleep(.2)
            else:
                self.fail('TEST_SUCCESSOR_DATABASE_START_TIMEOUT')
            identity_raw = docker(['exec', successor, 'psql', '-X', '-qAt', '-U', user, '-d', database, '-c',
                "SELECT json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();"])
            identity_hash = hashlib.sha256(json.dumps(json.loads(identity_raw), separators=(',', ':')).encode()).hexdigest()
            self.assertEqual(identity_hash, self.scope['databaseIdentity' if role == 'app-db' else 'identityDatabaseIdentity'])
        self.assertEqual(successor_readback(), dict(state='target', schema='0138_designer_order_intents',
            databaseIdentity=plan['databaseIdentity'], admissionOpened=False))
        self.assertEqual(ledger(), committed)
        self.assertTrue(retirement.verify_receipt())  # Receipt survives rightful successor ownership.
        with self.assertRaises(ValueError):
            handoff.verify_released()  # Occupied volumes cannot authorize a second startup.
        # Run the real combined App/Agent entry on this exact migrated database.
        # Synthetic upstreams and signer are deliberate; no paid provider is reachable.
        startup_id = docker(['create', '--name', 'ido-designer-linux-' + self.run_id + '-startup',
            '--network', 'container:' + self.db['app-db']['containerId'], '--read-only',
            '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
            '--tmpfs', '/run:rw,uid=1000,gid=1000,mode=700', '--tmpfs', '/tmp:rw,mode=1777',
            '--mount', 'type=bind,source=' + self.host_root + '/scripts,target=/app/scripts,readonly',
            '--mount', 'type=bind,source=' + self.host_root + '/tests/fixtures,target=/app/tests/fixtures,readonly',
            '-e', 'DESIGNER_SIGNER_ISOLATED_PROBE=synthetic-network-none',
            '-e', 'DESIGNER_EXISTING_SCHEMA_PROBE=post-maintenance-0138', '-e', 'DATABASE_URL=' + M.URL,
            '--entrypoint', 'node', M.NODE, '/app/scripts/probe-designer-signer-linux.mjs']).decode().strip()
        self.owned.append(startup_id)
        startup = subprocess.run(B.DOCKER + ['start', '--attach', startup_id], capture_output=True, timeout=90)
        self.assertEqual(startup.returncode, 0, startup.stderr.decode(errors='replace')[-6000:].replace(M.PASSWORD, '<synthetic>'))
        report = json.loads(startup.stdout.decode().strip().splitlines()[-1])
        self.assertEqual(report['status'], 'designer-signer-linux-passed')
        self.assertTrue(report['postMaintenance'] and report['startupFailureCleaned'])
        self.assertEqual(report['readySequence'], [200, 503, 200])
        self.assertEqual(ledger(), committed)
        self.assertFalse(self.flow.stop_guard.admission())
        # Actual fixed psql/socket command against an isolated copy of the
        # migrated DB. Host runtime metadata/labels remain explicit fixtures.
        cid = self.db['app-db']['containerId']
        target_name = 'ido_mobile_candidate_' + SUCCESSOR.BASE.ID
        for sql in ('CREATE ROLE postgres LOGIN SUPERUSER;', 'CREATE DATABASE ' + target_name + ' TEMPLATE app_test;'):
            docker(['exec', cid, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'synthetic', '-d', 'app_test', '-c', sql])
        identity_sql = "SELECT json_build_array('ido-designer-maintenance-database-v1',c.system_identifier::text,d.oid::text,d.datname) FROM pg_control_system() c CROSS JOIN pg_database d WHERE d.datname=current_database();"
        identity_raw = docker(['exec', cid, 'psql', '-X', '-qAt', '-U', 'postgres', '-d', target_name, '-c', identity_sql])
        expected_identity = hashlib.sha256(json.dumps(json.loads(identity_raw), separators=(',', ':')).encode()).hexdigest()
        def successor_inspect(kind, identifier):
            value = inspect(kind, identifier)
            self.assertEqual((kind, identifier), ('container', cid))
            value['Config']['Labels'] = {'io.ido.mobile-candidate-deployment': SUCCESSOR.BASE.ID,
                                        'io.ido.mobile-candidate-role': 'app-db'}
            return value
        common = types.SimpleNamespace(inspect=successor_inspect,
            docker=lambda args, raw, **kwargs: B.command(B.DOCKER + args, raw))
        state = dict(runtimeTemplateSha256=SUCCESSOR.TEMPLATE, status='ready', pending=None,
                     resources={'container': {'app-db': cid}})
        runtime = dict(manifest=dict(newTemplateSha256=SUCCESSOR.TEMPLATE, schema=SUCCESSOR.SCHEMA),
            template={'compose': {'services': {'app-db': {'image': M.PG}}}},
            state=types.SimpleNamespace(RUNTIME=types.SimpleNamespace(TEMPLATE_SHA256=SUCCESSOR.TEMPLATE), validate=lambda *args: True))
        reader = SUCCESSOR.SuccessorDatabase(common, runtime, lambda: state.copy(), lambda: True, expected_identity)
        self.assertEqual(reader.readback(), dict(state='target', schema=SUCCESSOR.SCHEMA,
                                               databaseIdentity=expected_identity, admissionOpened=False))
        foreign = SUCCESSOR.SuccessorDatabase(common, runtime, lambda: state.copy(), lambda: True, '0' * 64)
        with self.assertRaises(ValueError):
            foreign.readback()
        docker(['exec', cid, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', target_name,
                '-c', "UPDATE app_schema_migrations SET checksum=repeat('0',64) WHERE id='0138_designer_order_intents';"])
        with self.assertRaises(ValueError):
            reader.readback()
        self.assertEqual(ledger(), committed)  # Tampering was confined to the disposable copy.


if __name__ == '__main__':
    unittest.main()
