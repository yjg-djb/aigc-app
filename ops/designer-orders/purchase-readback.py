"""Bounded purchase schema readback process and stopped-worker provider.

Uses the same image/modules as installation, without changing the frozen image.
The verified host supplies the worker, actual DatabaseTakeover.source and private
credential provider. This is not a live stop/backup/switch entry point.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re
import uuid

spec = importlib.util.spec_from_file_location('purchase_readback_worker', Path(__file__).with_name('purchase-worker.py'))
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)

PROGRAM = """
import {openPurchaseMaintenanceDatabase} from '/app/ops/designer-orders/purchase-input.ts';
import {readPurchaseMaintenanceOutcome,purchaseMaintenancePlanSha} from '/app/ops/designer-orders/purchase-maintenance.ts';
let db;
try {
 const plan=JSON.parse(process.argv[1]),target=JSON.parse(process.argv[2]);
 db=await openPurchaseMaintenanceDatabase(process.stdin,plan,target);
 const result=await readPurchaseMaintenanceOutcome(db,plan.databaseIdentity);
 await db.close();db=undefined;
 console.log(JSON.stringify({format:'ido-purchase-readback-v1',planSha256:purchaseMaintenancePlanSha(plan),...result}));
} catch {
 console.error('PURCHASE_READBACK_FAILED');process.exitCode=1;
} finally {
 if(db)try{await db.close();}catch{process.exitCode=1;}
 process.stdin.destroy();
}
"""


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_READBACK_REFUSED')


class ReadbackProcess:
    """Shared bounded read-only child; subclasses own actual DB/plan binding."""
    def __call__(self):
        self.expected_source = self.check()
        original = copy.deepcopy(self.template_binding())
        before = self.C.inspect('container', self.expected_source['containerId'])
        require(before['Id'] == self.expected_source['containerId']
                and before['Image'] == self.expected_source['image'] and before['State']['Running'] is True)
        target = {key: self.expected_source[key] for key in ('user', 'database')}
        binding = copy.deepcopy(original)
        binding.pop('containerId', None)
        binding['name'] = 'ido-purchase-readback-' + uuid.uuid4().hex
        binding['labels']['io.ido.purchase-migration.role'] = 'schema-readback'
        binding['command'] = ['--input-type=module', '--eval', PROGRAM,
                              self.C.canonical(self.plan).decode(), self.C.canonical(target).decode()]
        args = ['container', 'create', '--interactive', '--name', binding['name'], '--network',
                'container:' + binding['databaseContainerId'], '--user', '1000:1000', '--read-only',
                '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--restart', 'no',
                '--log-driver', 'none', '--memory', '384m', '--pids-limit', '64']
        for key, value in binding['labels'].items():
            args += ['--label', key + '=' + value]
        for destination, mount in binding['mounts'].items():
            require(mount['type'] == 'bind' and mount['rw'] is False)
            require(',' not in mount['source'] and ',' not in destination)
            args += ['--mount', 'type=bind,source=' + mount['source'] + ',target=' + destination + ',readonly']
        args += ['--entrypoint', 'node', binding['image'], *binding['command']]
        secret, password, frame = None, bytearray(), bytearray()
        self.check()
        try:
            cid = self.C.docker(args).decode().strip()
            require(re.fullmatch('[a-f0-9]{64}', cid) is not None)
            binding['containerId'] = cid
            state = W.container_state(self.C, binding)
            require(state['Status'] == 'created' and state['Running'] is False)
            self.check()
            secret = self.credentials()
            require(secret.execution_id == self.plan['executionId'])
            password = secret.frame('app-db')
            require(isinstance(password, bytearray) and re.fullmatch(b'[a-f0-9]{64}\n', password) is not None)
            frame.extend(('ido-purchase-private-input-v1 ' + self.sha + '\n').encode())
            frame.extend(password)
            self.check()
            raw = self.C.docker(['start', '--attach', '--interactive', cid], frame, timeout=30, limit=4096)
            final = W.container_state(self.C, binding)
            require(final['Status'] == 'exited' and final['Running'] is False and final['ExitCode'] == 0
                    and final['OOMKilled'] is False and final['Error'] == '')
            require(type(raw) is bytes and 0 < len(raw) <= 4096)
            value = json.loads(raw)
            require(type(value) is dict and set(value) == {'format', 'planSha256', 'state', 'databaseIdentity', 'admissionOpened'})
            require(value['format'] == 'ido-purchase-readback-v1' and value['planSha256'] == self.sha
                    and value['state'] in ('source', 'target') and value['databaseIdentity'] == self.plan['databaseIdentity']
                    and value['admissionOpened'] is False)
            self.check()
            require(self.binding_unchanged(original) is True)
            after = self.C.inspect('container', self.expected_source['containerId'])
            require(all(before[key] == after[key] for key in ('Id', 'Image', 'RestartCount'))
                    and before['State']['StartedAt'] == after['State']['StartedAt'] and after['State']['Running'] is True)
            return {key: value[key] for key in ('state', 'databaseIdentity', 'admissionOpened')}
        finally:
            if isinstance(password, bytearray):
                password[:] = b'\0' * len(password)
            frame[:] = b'\0' * len(frame)
            try:
                if secret is not None:
                    secret.close()
            finally:
                # On a lost create reply resolve only this random name, then verify
                # every owned setting before stopping/removing the read-only child.
                if 'containerId' not in binding:
                    binding['containerId'] = self.C.inspect('container', binding['name'])['Id']
                W.stop_verified_container(self.C, binding)
                self.C.docker(['container', 'rm', binding['containerId']], timeout=15, limit=4096)
                require(not self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter',
                    'id=' + binding['containerId']], timeout=15, limit=4096).strip())
                self.check()


class PurchaseReadback(ReadbackProcess):
    def __init__(self, worker, source, credentials):
        require(callable(source) and callable(credentials))
        self.worker, self.C = worker, worker.C
        self.plan = copy.deepcopy(worker.plan)
        self.sha = W.HOST.plan_sha(self.plan)
        self.source, self.credentials = source, credentials
        self.expected_source = None

    def check(self):
        self.worker.check()
        require(self.worker.plan == self.plan and self.worker.journal.plan_sha == self.sha)
        binding = self.worker.binding
        require(isinstance(binding, dict) and set(binding) == {*self.worker.spec, 'containerId'}
                and {key: binding[key] for key in self.worker.spec} == self.worker.spec)
        require(binding['planSha256'] == self.sha and binding['image'] == self.plan['image'])
        state = W.container_state(self.C, binding)
        require(state['Running'] is False and state['Status'] in ('created', 'exited')
                and state['Paused'] is False and state['Restarting'] is False)
        source = self.source('app-db')  # Actual ownership/volume containment is rechecked by the host.
        require(set(source) == {'containerId', 'image', 'user', 'database'})
        require(source['containerId'] == binding['databaseContainerId']
                and {k: source[k] for k in ('user', 'database')} == json.loads(binding['command'][2]))
        require(self.expected_source is None or source == self.expected_source)
        self.worker.check()
        return copy.deepcopy(source)


    def template_binding(self):
        return self.worker.binding

    def binding_unchanged(self, original):
        return self.worker.binding == original
