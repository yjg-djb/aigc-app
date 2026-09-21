"""One-shot candidate start and forward-only stop recovery. No CLI or gate opener.

Verified host supplies stage-aware authorization/window/backup/delivery checks,
effective candidate units, target state, closed gates and readiness observation.
The stop guard may authorize owned cleanup after expiry; it must not renew start.
"""
import hashlib
import json
from pathlib import Path
import types

raw = (Path(__file__).parents[1] / 'mobile-candidate/session-review-service-control.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '67e786e1302c6ea850bc1ad789868f2de332ea5f271e0e058746b95af16a02e3':
    raise ValueError('DESIGNER_SERVICE_ALGORITHM_CHANGED')
for old, new in ((b"'session-review-'", b"'designer-service-'"),
                 (b"'ido-session-service-dispatch-v1'", b"'ido-designer-service-dispatch-v1'")):
    if raw.count(old) != 1:
        raise ValueError('DESIGNER_SERVICE_NAMESPACE_CHANGED')
    raw = raw.replace(old, new)
BASE = types.ModuleType('private_designer_service_control')
exec(compile(raw, 'verified-designer-service-control', 'exec'), BASE.__dict__)
MANIFEST = '0a6df9ccbefab4484a625eec3f3aa4986cc5235e6a5fd73cb2352d4c47603ab4'
IMAGE = 'sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55'


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_SERVICE_CONTROL_REFUSED')


class ServiceControl(BASE.ServiceControl):
    def __init__(self, common, journal, plan, *, guard, ready, stopped, released):
        require(set(plan) == {'executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256'})
        require(plan['executionId'] == common.ID and plan['deliverySha256'] == MANIFEST and plan['image'] == IMAGE)
        plan_sha = hashlib.sha256(json.dumps([plan[k] for k in ('executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256')],
                                             separators=(',', ':')).encode()).hexdigest()
        require(plan_sha == journal.plan_sha and all(callable(fn) for fn in (guard, ready, stopped, released)))
        # Original dispatch algorithm reads an entry only to persist its binding.
        # Our phase check uses the actual completed migration journal below.
        bound = types.SimpleNamespace(assert_lease=journal.assert_lease, read_entry=journal.read)
        super().__init__(common, bound, guard)
        self.expected = {'planSha256': plan_sha, 'stage': 'migration-complete'}
        self.ready, self.stopped = ready, stopped
        self.released, self.dispatching_start = released, False

    def check(self, action, stage):
        require(BASE.os.geteuid() == 0 and action in ('start', 'stop') and stage == action + '-intent')
        require(self.journal.assert_lease() is True and self.journal.read_entry() == self.expected)
        require(self.guard(action) is True)
        if action == 'start' and self.dispatching_start:
            require(self.released() is True)
        require(self.journal.assert_lease() is True and self.journal.read_entry() == self.expected)

    def start_candidate_once(self):
        # Recheck on each original pre-dispatch guard, including after the
        # durable claim. Once started, the new runtime legitimately owns volumes.
        require(self.dispatching_start is False)
        self.dispatching_start = True
        try:
            return super().start_candidate_once()
        finally:
            self.dispatching_start = False

    def receipt(self, action):
        path = self.C.PRIVATE / ('designer-service-' + action + '-dispatch.json')
        if not path.exists() and not path.is_symlink():
            return False
        expected = {'format': 'ido-designer-service-dispatch-v1', 'action': action, 'entry': self.expected}
        require(self.C.read(path, mode=0o400) == self.C.canonical(expected) + b'\n')
        return True

    def recover_candidate(self):
        self.check('stop', 'stop-intent')
        require(self.receipt('start'))
        if not self.receipt('stop'):
            # Fixed currently selected services only; never selects an old image.
            self.stop_original_runtime()
        # Existing stop claim is observation-only, even if its result was lost.
        self.check('stop', 'stop-intent')
        require(self.stopped() is True)
        return {'status': 'candidate-stopped', 'admissionOpened': False, 'oldRuntimeRestarted': False}

    def start(self):
        self.check('start', 'start-intent')
        require(not self.receipt('stop'))
        if self.receipt('start'):
            # Lost start response: only inspect, never send another start.
            require(self.ready() is True)
            self.check('start', 'start-intent')
            return {'status': 'candidate-ready-closed', 'admissionOpened': False, 'oldRuntimeRestarted': False}
        require(self.stopped() is True)
        try:
            self.start_candidate_once()
            require(self.ready() is True)
            self.check('start', 'start-intent')
        except Exception as failure:
            # If no claim exists, no service start was dispatched. If a claim
            # exists, only owned forward stop recovery is allowed. Its failure
            # remains visible, and receipts are never deleted to enable retry.
            if self.receipt('start'):
                try:
                    self.recover_candidate()
                except Exception as recovery:
                    raise RuntimeError('DESIGNER_START_FAILED_RECOVERY_REQUIRED') from recovery
                raise RuntimeError('DESIGNER_START_FAILED_CANDIDATE_STOPPED') from failure
            raise
        return {'status': 'candidate-ready-closed', 'admissionOpened': False, 'oldRuntimeRestarted': False}
