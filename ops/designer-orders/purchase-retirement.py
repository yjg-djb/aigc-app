"""Purchase-only database release after complete journal and fresh target readback.

No service starts, new backup, installer restart, force removal or volume deletion.
On interrupted stop/removal, the same target-preflight receipt permits observation
of the original bindings without querying a database that is already stopped.
"""
import copy
import importlib.util
from pathlib import Path


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


W = load('purchase-worker')
H = W.HOST


def require(ok):
    if ok is not True:
        raise ValueError('PURCHASE_RETIREMENT_REFUSED')


def stopped_installer(worker):
    """Recheck the original installer without rejecting an active owned reader."""
    worker.check()
    binding, common = worker.binding, worker.C
    require(type(binding) is dict and set(binding) == {*worker.spec, 'containerId'}
            and {key: binding[key] for key in worker.spec} == worker.spec)
    for suffix, expected in (
        ('create', dict(format='ido-purchase-worker-create-v1', spec=worker.spec)),
        ('binding', binding), ('dispatch', dict(format='ido-purchase-worker-dispatch-v1', binding=binding))):
        require(common.read(worker.path(suffix), mode=0o400) == common.canonical(expected))
    state = W.container_state(common, binding)
    require(state['Status'] == 'exited' and state['Running'] is False
            and state['Restarting'] is False and state['Paused'] is False)
    worker.check()
    return True


def stopped_worker(worker):
    """Installer and all plan readers must be stopped/cleaned before DB release."""
    stopped_installer(worker)
    common = worker.C
    # A leftover readback process shares the DB network namespace too. Refuse
    # even a stopped leftover; only its own cleanup may remove it.
    require(not common.docker(['container', 'ls', '-aq', '--no-trunc', '--filter',
        'label=io.ido.purchase-migration.plan=' + worker.journal.plan_sha, '--filter',
        'label=io.ido.purchase-migration.role=schema-readback']).strip())
    worker.check()
    return True


class PurchaseRetirement:
    def __init__(self, handoff, journal, plan, *, guard, target, workers_stopped, worker_binding):
        sha = H.plan_sha(plan)
        require(sha == journal.plan_sha and all(callable(fn) for fn in (guard, target, workers_stopped)))
        require(handoff.C is journal.C and set(handoff.sources) == {'app-db', 'identity-db'})
        bindings = {role: source.binding for role, source in handoff.sources.items()}
        require(all(b['executionId'] == plan['executionId'] and b['role'] == role for role, b in bindings.items())
                and len({b['scopeSha256'] for b in bindings.values()}) == 1)
        require(worker_binding['planSha256'] == sha and worker_binding['image'] == plan['image']
                and worker_binding['databaseContainerId'] == bindings['app-db']['containerId'])
        self.handoff, self.C, self.journal = handoff, handoff.C, journal
        self.guard, self.target, self.workers_stopped = guard, target, workers_stopped
        self.plan = copy.deepcopy(plan)
        self.record = dict(format='ido-purchase-database-retirement-v1', planSha256=sha,
            bindingsSha256=H.B.digest(bindings), workerBindingSha256=H.B.digest(worker_binding))
        self.intent = self.C.PRIVATE / 'purchase-database-retirement.json'

    def check(self):
        require(self.journal.assert_lease() is True)
        require(self.journal.read() == dict(planSha256=self.record['planSha256'], stage='purchase-complete'))
        require(self.guard() is True and self.workers_stopped() is True)
        for source in self.handoff.sources.values():
            source.guard()
        require(self.journal.assert_lease() is True)

    def receipt(self):
        self.check()
        require(self.C.read(self.intent, mode=0o400) == self.C.canonical(self.record))

    def present(self, source):
        identifier = source.binding['containerId']
        rows = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'id=' + identifier]).decode().split()
        require(rows in ([], [identifier]))
        return rows == [identifier]

    def retire(self):
        self.check()
        existing = self.intent.exists() or self.intent.is_symlink()
        if existing:
            self.receipt()
        # Both databases must be owned before touching either one.
        for role, source in self.handoff.sources.items():
            if self.present(source):
                source.verify(allow_exited=existing)
            else:
                require(existing)
                self.handoff.released_volume(role)
        if not existing:
            require(self.target() == dict(state='target', databaseIdentity=self.plan['databaseIdentity'], admissionOpened=False))
            self.check()
            self.C.write_new(self.intent, self.C.canonical(self.record), 0o400)
        self.receipt()
        for role, source in self.handoff.sources.items():
            if not self.present(source):
                self.handoff.released_volume(role)
                continue
            source.verify(allow_exited=True)
            identifier = source.binding['containerId']
            if self.C.inspect('container', identifier)['State']['Running'] is True:
                self.receipt()
                self.C.docker(['container', 'stop', '--time', '30', identifier])
            self.receipt()
            source.verify(allow_exited=True)
            state = self.C.inspect('container', identifier)['State']
            require(state['Status'] == 'exited' and state['Running'] is False and state['ExitCode'] == 0)
            self.receipt()
            self.C.docker(['container', 'rm', identifier])
            self.receipt()
            require(not self.present(source))
            self.handoff.released_volume(role)
        require(self.handoff.verify_released() is True)
        self.receipt()
        return dict(status='purchase-databases-released', planSha256=self.record['planSha256'],
                    admissionOpened=False, volumesRemoved=False, releaseReady=False)
