"""Real Docker/Node coordinator/PostgreSQL; Windows pipe and host journal fixtures explicit."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
import uuid

ROOT = Path(__file__).parents[2]
spec = importlib.util.spec_from_file_location('worker', ROOT / 'ops/designer-orders/purchase-worker.py')
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)
spec = importlib.util.spec_from_file_location('readback', ROOT / 'ops/designer-orders/purchase-readback.py')
R = importlib.util.module_from_spec(spec)
spec.loader.exec_module(R)
SERVER = Path(os.environ.get('IDO_PURCHASE_TEST_SERVER', str(ROOT / 'server'))).resolve()
NODE = 'sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55'
PG = 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'
PASSWORD = 'd' * 64
URL = 'postgresql://synthetic:' + PASSWORD + '@127.0.0.1:5432/app_test'
IMPORTS = "import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts'; const db=createPostgresDatabase({connectionString:" + json.dumps(URL) + '});'
WORKER = """
import {openPurchaseMaintenanceDatabase} from '/app/ops/designer-orders/purchase-input.ts';
import {runPurchaseMaintenance,purchaseMaintenancePlanSha} from '/app/ops/designer-orders/purchase-maintenance.ts';
import {createPurchaseMaintenanceChannel} from '/app/ops/designer-orders/purchase-channel.ts';
const plan=JSON.parse(process.argv[1]),mode=process.argv[2];
const db=await openPurchaseMaintenanceDatabase(process.stdin,plan,{user:'synthetic',database:'app_test'});
if(mode==='timeout'||mode==='lost-attachment'){setInterval(()=>{},1000);} else {
 const host=createPurchaseMaintenanceChannel(process.stdin,process.stdout,purchaseMaintenancePlanSha(plan));
 const database=mode==='before-commit'?{query:(...args)=>db.query(...args),health:()=>db.health(),close:()=>db.close(),
   run:work=>db.run(async tx=>{await work(tx);throw Error('SYNTHETIC_BEFORE_COMMIT');})}:
 mode==='lost-commit'?{query:(...args)=>db.query(...args),health:()=>db.health(),close:()=>db.close(),
   run:async work=>{const result=await db.run(work);if(result===undefined)throw Error('SYNTHETIC_COMMIT_REPLY_LOST');return result;}}:db;
 try {await runPurchaseMaintenance(database,plan,host);} catch(error) {console.error(error.message);process.exitCode=1;}
 finally {await db.close();}
}
"""


def docker(args, raw=None):
    return subprocess.run(['docker', *args], input=raw, check=True, capture_output=True, timeout=60).stdout


def inspect(kind, name):
    return json.loads(docker([kind, 'inspect', name]))[0]


class PortablePipe(W.Pipe):
    def __init__(self, reader, writer, deadline):
        super().__init__(reader, writer, deadline)
        self.chunks = queue.Queue()

        def read():
            try:
                while True:
                    data = os.read(reader, 4096)
                    self.chunks.put(data)
                    if not data:
                        break
            except OSError:
                self.chunks.put(b'')

        threading.Thread(target=read, daemon=True).start()

    def readline(self, limit):
        while b'\n' not in self.pending:
            block = self.chunks.get(timeout=max(0.001, self.deadline - time.monotonic()))
            if not block:
                if self.pending:
                    raise ValueError('TEST_PARTIAL_FRAME')
                return ''
            self.pending += block
            if len(self.pending) >= limit:
                raise ValueError('TEST_FRAME_LIMIT')
        line, self.pending = self.pending.split(b'\n', 1)
        return (line + b'\n').decode()

    def write(self, text):
        self.write_bytes(text.encode())

    def write_bytes(self, raw):
        while raw:
            raw = raw[os.write(self.writer, raw[:4096]):]


class ContainerFixture:
    @classmethod
    def setUpClass(cls):
        cls.db = None
        cls.workers = []
        cls.temp = tempfile.TemporaryDirectory(dir=ROOT / '.tmp')
        cls.folder = Path(cls.temp.name)
        cls.diagnostic = (cls.folder / 'synthetic-worker-stderr.txt').open('w+b')
        cls.original_pipe, cls.original_attach = W.Pipe, W.attach_container
        cls.original_temp = W.tempfile.TemporaryDirectory
        W.Pipe = PortablePipe  # Windows does not support select on anonymous pipes.
        cls.attachment_lost_running = False

        def attach(identifier, config):
            process = subprocess.Popen(['docker', 'start', '-a', '-i', identifier],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=cls.diagnostic)
            if inspect('container', identifier)['Config']['Cmd'][-1] == 'lost-attachment':
                def disconnect():
                    for _ in range(20):
                        if inspect('container', identifier)['State']['Running']:
                            cls.attachment_lost_running = True
                            process.kill()  # Docker daemon and worker are still running.
                            return
                        time.sleep(0.1)
                threading.Thread(target=disconnect, daemon=True).start()
            return process

        W.attach_container = attach
        W.tempfile.TemporaryDirectory = lambda **_: cls.original_temp(dir=cls.folder)
        try:
            cls.db = docker(['run', '-d', '--name', 'ido-purchase-lifecycle-db-' + uuid.uuid4().hex[:12], '--network', 'none',
                             '--tmpfs', '/var/lib/postgresql/data:rw', '-e', 'POSTGRES_USER=synthetic',
                             '-e', 'POSTGRES_DB=app_test', '-e', 'POSTGRES_PASSWORD=' + PASSWORD,
                             '-e', 'POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256', PG]).decode().strip()
            for _ in range(40):
                ready = subprocess.run(['docker', 'exec', cls.db, 'pg_isready', '-U', 'synthetic'], capture_output=True)
                settled = subprocess.run(['docker', 'exec', cls.db, 'sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'], capture_output=True)
                if ready.returncode == settled.returncode == 0:
                    break
                time.sleep(0.2)
            else:
                raise ValueError('TEST_DB_NOT_READY')
            seed = IMPORTS + """
import {readFile} from 'node:fs/promises';
import {applyPostgresMigrations} from '/app/server/storage/postgres/migrations.ts';
import {managementAppRuntimeMigrations} from '/app/server/candidates/agent-app-migrations.ts';
import {designerOrderIntentsMigrations} from '/app/server/candidates/designer-order-intents-migrations.ts';
import {installSavedWorkRetentionSchema} from '/app/server/storage/postgres/saved-work-retention-schema.ts';
try {await db.query(await readFile('/fixture.sql','utf8'));await applyPostgresMigrations(db,managementAppRuntimeMigrations);await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installSavedWorkRetentionSchema(db);}finally{await db.close();}
"""
            cls.node(seed)
            raw = cls.node(IMPORTS + "import {readDesignerMaintenanceDatabaseIdentity as identity} from '/app/ops/designer-orders/maintenance-readback.ts';try{console.log(await identity(db));}finally{await db.close();}")
            cls.plan = dict(executionId='a' * 32, databaseIdentity=raw.decode().strip(), deliverySha256='b' * 64,
                            image=NODE, backupSha256='c' * 64, configurationSha256='1' * 64, restoreReceiptSha256='c' * 64)
            cls.plan_sha = W.HOST.plan_sha(cls.plan)
        except BaseException:
            cls.tearDownClass()
            raise

    @classmethod
    def node(cls, script):
        return docker(['run', '--rm', '--network', 'container:' + cls.db, '--read-only', '--cap-drop', 'ALL',
                       '--security-opt', 'no-new-privileges', '--mount', f'type=bind,source={SERVER.as_posix()},target=/app/server,readonly', '--mount',
                       f'type=bind,source={(ROOT / "ops/designer-orders").as_posix()},target=/app/ops/designer-orders,readonly',
                       '--mount', f'type=bind,source={(ROOT / "ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql").as_posix()},target=/fixture.sql,readonly',
                       '--entrypoint', 'node', NODE, '--input-type=module', '--eval', script])

    @classmethod
    def tearDownClass(cls):
        for identifier in cls.workers:
            docker(['rm', '-f', identifier])
        if cls.db:
            docker(['rm', '-f', cls.db])
        W.Pipe, W.attach_container = cls.original_pipe, cls.original_attach
        W.tempfile.TemporaryDirectory = cls.original_temp
        cls.diagnostic.close()
        cls.temp.cleanup()

    def create_worker(self, mode):
        name = 'ido-purchase-lifecycle-worker-' + uuid.uuid4().hex[:12]
        plan = dict(self.plan)
        if mode == 'wrong-identity':
            plan['databaseIdentity'] = 'e' * 64
        plan_sha = W.HOST.plan_sha(plan)
        labels = dict(inspect('image', NODE)['Config'].get('Labels') or {})
        labels.update({'io.ido.purchase-migration.plan': plan_sha, 'io.ido.purchase-migration.role': 'schema-worker'})
        command = ['--input-type=module', '--eval', WORKER, json.dumps(plan), mode]
        if mode in ('normal', 'wrong-identity', 'wrong-password'):
            command = ['/app/ops/designer-orders/purchase-entry.ts', json.dumps(plan),
                       json.dumps(dict(user='synthetic', database='app_test'))]
        args = ['create', '-i', '--name', name, '--network', 'container:' + self.db, '--user', '1000:1000',
                '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--restart', 'no',
                '--log-driver', 'none', '--memory', '384m', '--pids-limit', '64', '--mount', f'type=bind,source={SERVER.as_posix()},target=/app/server,readonly', '--mount',
                f'type=bind,source={(ROOT / "ops/designer-orders").as_posix()},target=/app/ops/designer-orders,readonly']
        for key, value in labels.items():
            args += ['--label', key + '=' + value]
        identifier = docker([*args, '--entrypoint', 'node', NODE, *command]).decode().strip()
        self.workers.append(identifier)
        value = inspect('container', identifier)
        self.assertNotIn(PASSWORD, json.dumps(value['Config']))
        return dict(containerId=identifier, databaseContainerId=self.db, planSha256=plan_sha, executionId=self.plan['executionId'],
                    image=value['Image'], name=name, labels=labels, command=command, environment=value['Config']['Env'],
                    mounts={m['Destination']: dict(source=m['Source'], type=m['Type'], rw=m['RW']) for m in value['Mounts']})

class ReadbackContainerTests(ContainerFixture, unittest.TestCase):
    def test_bound_readback_observes_source_target_and_rejects_partial_or_drift(self):
        # Real Docker/SQL/private input. Global lease and stopped-writer authorization
        # remain synthetic here; this does not claim a production host composition.
        common = types.SimpleNamespace(inspect=inspect,
            canonical=lambda value: json.dumps(value, sort_keys=True, separators=(',', ':')).encode(),
            docker=lambda args, raw=None, **_: docker(args, raw))
        source = dict(containerId=self.db, image=PG, user='synthetic', database='app_test')
        secrets = []
        def credentials():
            password = bytearray((PASSWORD+'\n').encode())
            secrets.append(password)
            return types.SimpleNamespace(execution_id=self.plan['executionId'],frame=lambda _:password,close=lambda:None)
        def reader(mode='normal'):
            binding=self.create_worker(mode)
            plan=dict(self.plan)
            if mode=='wrong-identity':plan['databaseIdentity']='e'*64
            worker=types.SimpleNamespace(C=common,plan=plan,binding=binding,check=lambda:None,
                journal=types.SimpleNamespace(plan_sha=binding['planSha256']),
                spec={key:value for key,value in binding.items() if key!='containerId'})
            return R.PurchaseReadback(worker,lambda _:dict(source),credentials)
        readback=reader()
        def snapshot():
            return docker(['exec',self.db,'psql','-X','-qAt','-U','synthetic','-d','app_test','-c',
                "select json_agg(t order by id) from app_schema_migrations t; select nspname from pg_namespace order by nspname;"])
        def mutate(sql):
            self.node(IMPORTS+"try{await db.query("+json.dumps(sql)+");}finally{await db.close();}")
        initial=snapshot()
        self.assertEqual(readback()['state'],'source')
        self.assertEqual(snapshot(),initial)
        with self.assertRaises(subprocess.CalledProcessError):reader('wrong-identity')()
        self.assertEqual(snapshot(),initial)
        mutate('create schema designer_cart;')
        partial=snapshot()
        with self.assertRaises(subprocess.CalledProcessError):readback()
        self.assertEqual(snapshot(),partial)
        mutate('drop schema designer_cart;')
        # Exercise the real installation entry -> daemon-side stop -> bound reader.
        path=self.folder/'bound-readback-journal.json'
        path.write_text('null')
        def cas(before,after):
            self.assertEqual(json.loads(path.read_text()),before)
            with path.open('w') as stream:
                json.dump(after,stream);stream.flush();os.fsync(stream.fileno())
        journal=types.SimpleNamespace(plan_sha=self.plan_sha,assert_lease=lambda:True,
            read=lambda:json.loads(path.read_text()),compare_and_set=cas)
        readback.worker.journal=journal
        evidence=lambda:dict(planSha256=self.plan_sha,databaseIdentity=self.plan['databaseIdentity'],
            backupSha256=self.plan['backupSha256'],configurationSha256=self.plan['configurationSha256'],
            restoreReceiptSha256=self.plan['restoreReceiptSha256'],leaseHeld=True,windowValid=True,
            admissionClosed=True,allWritersStopped=True,backupAfterStop=True,backupRestoreVerified=True,previousWorkerReaped=True)
        result=W.run_verified_container(common,readback.worker.binding,journal,evidence,lambda:True,
            lambda code,ended:readback()['state']=='target',credentials())
        self.assertEqual(result,dict(status='purchase-complete',admissionOpened=False))
        self.assertEqual(journal.read()['stage'],'purchase-complete')
        complete=snapshot()
        self.assertEqual(readback(),dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False))
        self.assertEqual(snapshot(),complete)
        mutate('alter table designer_cart.items alter column quantity drop not null;')
        with self.assertRaises(subprocess.CalledProcessError):readback()
        self.assertTrue(all(secret==bytearray(65) for secret in secrets))
        remaining=docker(['container','ls','-aq','--filter','label=io.ido.purchase-migration.role=schema-readback',
            '--filter','label=io.ido.purchase-migration.plan='+self.plan_sha])
        self.assertEqual(remaining.strip(),b'')


class ContainerMigrationTests(ContainerFixture, unittest.TestCase):
    def test_timeout_commit_loss_recovery_and_replay_with_real_coordinator(self):
        path = self.folder / 'journal.json'
        path.write_text('null')
        held = True

        def read():
            return json.loads(path.read_text())

        def cas(before, after):
            self.assertTrue(held)
            self.assertEqual(read(), before)
            with path.open('w') as stream:
                json.dump(after, stream)
                stream.flush()
                os.fsync(stream.fileno())

        journal = types.SimpleNamespace(plan_sha=self.plan_sha, assert_lease=lambda: held, read=read, compare_and_set=cas)
        common = types.SimpleNamespace(inspect=inspect, docker=lambda args, **_: docker(args))
        evidence = lambda: dict(planSha256=self.plan_sha, databaseIdentity=self.plan['databaseIdentity'], backupSha256=self.plan['backupSha256'],
                                leaseHeld=held, windowValid=True, admissionClosed=True, allWritersStopped=True, backupAfterStop=True, backupRestoreVerified=True, configurationSha256=self.plan['configurationSha256'], restoreReceiptSha256=self.plan['restoreReceiptSha256'], previousWorkerReaped=True)
        outcomes = []

        def recover(binding, expected_state):
            recovery_path = self.folder / 'recovery.json'

            def readback():
                self.assertFalse(inspect('container', binding['containerId'])['State']['Running'])
                script = IMPORTS + "import {readPurchaseMaintenanceOutcome as readback} from '/app/ops/designer-orders/purchase-maintenance.ts';try{console.log(JSON.stringify(await readback(db," + json.dumps(self.plan['databaseIdentity']) + ")));}finally{await db.close();}"
                return json.loads(self.node(script))

            def record(value):
                with recovery_path.open('w') as stream:
                    json.dump(value, stream)
                    stream.flush()
                    os.fsync(stream.fileno())
                return json.loads(recovery_path.read_text()) == value

            args = dict(expected_plan_sha256=self.plan_sha, expected_database_identity=self.plan['databaseIdentity'],
                        readback=readback, record=record)
            # Neither stale plan nor missing stop evidence can trigger a kill/readback.
            with self.assertRaises(ValueError):
                W.recover_verified_container(common, binding, journal, lambda: True,
                    **dict(args, expected_plan_sha256='0' * 64))
            with self.assertRaises(ValueError):
                W.recover_verified_container(common, binding, journal, lambda: False, **args)
            recovered = W.recover_verified_container(common, binding, journal, lambda: True, **args)
            self.assertEqual(recovered['outcome']['state'], expected_state)
            self.assertEqual(json.loads(recovery_path.read_text()), recovered)
            self.assertFalse(recovered['outcome']['admissionOpened'])
            # Even after stopping the worker, failed durable recording cannot return success.
            with self.assertRaises(ValueError):
                W.recover_verified_container(common, binding, journal, lambda: True, **dict(args, record=lambda _: False))
            with self.assertRaises(ValueError):
                W.recover_verified_container(common, binding, journal, lambda: True,
                    **dict(args, readback=lambda: dict(recovered['outcome'], databaseIdentity='0' * 64)))
            return recovered

        def run(mode, success):
            binding = self.create_worker(mode)
            journal.plan_sha = binding['planSha256']
            password = bytearray((('f' * 64 if mode == 'wrong-password' else PASSWORD) + '\n').encode())
            credentials = types.SimpleNamespace(execution_id=self.plan['executionId'], frame=lambda role: password)
            protocol_calls = []

            def inspect_evidence():
                protocol_calls.append('inspect')
                return evidence()

            def reconcile(code, ended):
                self.assertTrue(held)
                self.assertFalse(inspect('container', binding['containerId'])['State']['Running'])
                script = IMPORTS + "import {readPurchaseMaintenanceOutcome as readback} from '/app/ops/designer-orders/purchase-maintenance.ts';try{console.log(JSON.stringify(await readback(db," + json.dumps(self.plan['databaseIdentity']) + ")));}finally{await db.close();}"
                outcome = json.loads(self.node(script))
                outcomes.append((mode, code, ended, outcome['state']))
                return outcome['state'] == 'target'

            if success:
                self.assertEqual(W.run_verified_container(common, binding, journal, inspect_evidence, lambda: True, reconcile, credentials),
                                 {'status': 'purchase-complete', 'admissionOpened': False})
            else:
                with self.assertRaises(ValueError):
                    W.run_verified_container(common, binding, journal, inspect_evidence, lambda: True, reconcile, credentials,
                                             timeout=2 if mode == 'timeout' else 120)
            if mode in ('wrong-identity', 'wrong-password'):
                self.assertEqual(protocol_calls, [])  # Refuse before the migration protocol starts.
            self.assertEqual(password, bytearray(len(password)))
            return binding

        run('wrong-password', False)
        self.assertIsNone(read())
        run('wrong-identity', False)
        self.assertIsNone(read())
        abandoned = self.create_worker('timeout')
        binding_path = self.folder / 'abandoned-binding.json'
        with binding_path.open('w') as stream:
            json.dump(abandoned, stream)
            stream.flush()
            os.fsync(stream.fileno())
        binding_sha = hashlib.sha256(binding_path.read_bytes()).hexdigest()
        # A launcher actually exits without cleanup while Docker keeps its worker alive.
        # This is a crash fixture, not yet the full Linux production parent/Progress composition.
        launcher = subprocess.run([sys.executable, '-c',
            'import os,subprocess,sys; subprocess.run(["docker","start",sys.argv[1]],check=True,stdout=subprocess.DEVNULL); os._exit(23)',
            abandoned['containerId']], timeout=20, capture_output=True)
        self.assertEqual(launcher.returncode, 23)
        self.assertEqual(hashlib.sha256(binding_path.read_bytes()).hexdigest(), binding_sha)
        abandoned = json.loads(binding_path.read_text())
        self.assertTrue(inspect('container', abandoned['containerId'])['State']['Running'])
        journal.plan_sha = self.plan_sha
        recovered_source = recover(abandoned, 'source')
        self.assertEqual(recovered_source['exitCode'], 137)
        self.assertIsNone(read())
        timed = run('timeout', False)
        self.assertEqual(inspect('container', timed['containerId'])['State']['ExitCode'], 137)
        self.assertIsNone(read())
        disconnected = run('lost-attachment', False)
        self.assertTrue(self.attachment_lost_running)
        self.assertEqual(inspect('container', disconnected['containerId'])['State']['ExitCode'], 137)
        self.assertIsNone(read())
        committed_worker = run('lost-commit', False)
        self.diagnostic.flush()
        self.diagnostic.seek(0)
        self.assertIsNotNone(read(), (outcomes, self.diagnostic.read(8192).decode(errors='replace')))
        self.assertEqual(read()['stage'], 'purchase-intent')
        recover(committed_worker, 'target')
        self.assertEqual(read()['stage'], 'purchase-intent')  # Observation never fabricates completion.
        ledger = "SELECT json_agg(t ORDER BY id) FROM app_schema_migrations t;"
        def ledger_bytes():
            return docker(['exec', self.db, 'psql', '-X', '-qAt', '-U', 'synthetic', '-d', 'app_test', '-c', ledger])
        committed = ledger_bytes()
        self.assertEqual(len(json.loads(committed)), 127)
        run('normal', True)
        self.assertEqual(read()['stage'], 'purchase-complete')
        run('normal', True)
        self.assertEqual(ledger_bytes(), committed)
        # 0138 alone cannot prove purchase success: intentionally corrupt the
        # disposable overlay and ensure recovery does not record a completion.
        self.node(IMPORTS + "try{await db.query(\"alter table designer_cart.items alter column quantity drop not null\");}finally{await db.close();}")
        recorded = []
        def drifted_readback():
            script = IMPORTS + "import {readPurchaseMaintenanceOutcome as readback} from '/app/ops/designer-orders/purchase-maintenance.ts';try{console.log(JSON.stringify(await readback(db," + json.dumps(self.plan['databaseIdentity']) + ")));}finally{await db.close();}"
            return json.loads(self.node(script))
        with self.assertRaises(subprocess.CalledProcessError):
            W.recover_verified_container(common, committed_worker, journal, lambda: True,
                expected_plan_sha256=self.plan_sha, expected_database_identity=self.plan['databaseIdentity'],
                readback=drifted_readback, record=lambda value: recorded.append(value) or True)
        self.assertEqual(recorded, [])
        self.node(IMPORTS + "try{await db.query(\"alter table designer_cart.items alter column quantity set not null\");}finally{await db.close();}")

        self.assertEqual([row[3] for row in outcomes], ['source', 'source', 'source', 'source', 'target', 'target', 'target'])
        self.diagnostic.seek(0)
        self.assertNotIn(PASSWORD.encode(), self.diagnostic.read())
        held = False


if __name__ == '__main__':
    unittest.main()
