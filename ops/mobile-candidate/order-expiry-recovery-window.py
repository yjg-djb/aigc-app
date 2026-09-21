"""Explicit operator-handoff window; retain the original clock and proof expiry."""
import hashlib
import json

AUTHORIZATION = 'user-20260921-new-30-minute-expiry-recovery'
NAME = 'order-expiry-recovery-window-20260921-v1.json'


def require(value):
    if value is not True:
        raise ValueError('ORDER_EXPIRY_RECOVERY_WINDOW_REFUSED')


def record(window, original, raw, plan, started, progress_sha, authorization):
    require(authorization == AUTHORIZATION)
    require(original == window.build(original['proof'], original['before'], original['after'], plan))
    window.elapsed(original['after'], started)
    proof = original['proof']
    # Exactly the original provider cutoff, including its five-minute margin;
    # a new maintenance authorization must never extend review validity.
    proof_deadline = original['before']['uptime'] + window.DAY - (
        proof['databaseNow'] - proof['completedAt']) - 300 - window.SKEW
    require(proof_deadline - started['uptime'] >= window.WINDOW)
    return {'format': 'ido-order-expiry-authorized-recovery-v1', 'authorization': authorization,
            'plan': plan, 'originalClockSha256': hashlib.sha256(raw).hexdigest(),
            'progressAtHandoffSha256': progress_sha, 'started': started,
            'deadlineUptime': min(started['uptime'] + window.WINDOW, proof_deadline),
            'providerDeadlineUptime': proof_deadline}


class RecoveryWindow:
    def __init__(self, common, operator, original_window, approval):
        require(approval == AUTHORIZATION and operator.mode == 'recover')
        self.C, self.op, self.W = common, operator, original_window
        require(operator.journal.assert_lease())
        self.path = common.PRIVATE / NAME
        self.original_path = common.PRIVATE / 'order-expiry-clock.json'
        self.original_raw = common.read(self.original_path, mode=0o400)
        self.original = json.loads(self.original_raw)
        if self.path.exists() or self.path.is_symlink():
            self.raw = common.read(self.path, mode=0o400)
        else:
            entry = operator.read_entry()
            require(entry['stage'] == 'stop-intent' and entry['stopAttempted'] and not entry['startAttempted'])
            require(operator.host.authorize(operator.plan, 'recover'))
            require(operator.host.verify_all_stopped() and operator.host.admission() is False)
            require(operator.host.verify_review_and_budget('preserved'))
            progress = common.read(common.PRIVATE / 'progress.json', mode=0o600)
            value = record(self.W, self.original, self.original_raw, operator.plan, self.W.clock(),
                           hashlib.sha256(progress).hexdigest(), approval)
            self.raw = common.canonical(value)
            common.write_new(self.path, self.raw, 0o400)
        self.value = json.loads(self.raw)
        require(self.value == record(self.W, self.original, self.original_raw, operator.plan,
                                    self.value['started'], self.value['progressAtHandoffSha256'], approval))
        self.verify('select')

    def verify(self, action):
        require(action in self.W.RESERVE and self.op.journal.assert_lease())
        require(self.C.read(self.original_path, mode=0o400) == self.original_raw)
        require(self.C.read(self.path, mode=0o400) == self.raw)
        now = self.W.clock()
        self.W.elapsed(self.original['after'], now)
        self.W.elapsed(self.value['started'], now)
        require(self.value['deadlineUptime'] - now['uptime'] >= self.W.RESERVE[action])
        require(self.op.journal.assert_lease())
        return True
