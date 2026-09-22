"""Forward-only 0123 -> 0138 systemd drop-ins. Does not start or stop services.

Verified loader supplies completed journal, window, stopped-runtime observation,
backup verification, fresh DB readback and full candidate delivery verification.
All callbacks are mandatory; no caller-provided success fields or CLI defaults.
"""
import copy
import hashlib
import json
from pathlib import Path
import types

BEFORE = '/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1'
AFTER = '/srv/ido-mobile-candidate-v1/designer-orders-0138-review-20260922-v1'
MANIFEST = '44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd'
IMAGE = 'sha256:9c96fb8fcf4925d03ea97d0005badb35c4231e0c514bb151b7e38c913e3b9d55'
raw = (Path(__file__).parents[1] / 'mobile-candidate/session-review-unit-switch.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '8274cf8be68c03525999f3c5a25a321ad6b0e29f45c38c9621aa797895f416ea':
    raise ValueError('DESIGNER_UNIT_ALGORITHM_CHANGED')
BASE = types.ModuleType('designer_verified_unit_algorithm')
exec(compile(raw, 'verified-designer-unit-selection', 'exec'), BASE.__dict__)
BASE.BEFORE, BASE.AFTER = BEFORE, AFTER


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_UNIT_SELECTION_REFUSED')


class UnitSelection:
    def __init__(self, common, journal, plan, baseline, *, window, stopped, backup, readback, delivery):
        require(set(plan) == {'executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256'})
        require(plan['executionId'] == common.ID and plan['deliverySha256'] == MANIFEST and plan['image'] == IMAGE)
        calculated = hashlib.sha256(json.dumps([plan[k] for k in ('executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256')],
                                              separators=(',', ':')).encode()).hexdigest()
        require(calculated == journal.plan_sha)
        require(all(callable(v) for v in (window, stopped, backup, readback, delivery)))
        self.C, self.journal, self.plan = common, journal, copy.deepcopy(plan)
        self.window, self.stopped, self.backup, self.readback, self.delivery = window, stopped, backup, readback, delivery
        self.intent = common.PRIVATE / 'designer-select-intent.json'
        self.record = dict(format='ido-designer-select-intent-v1', planSha256=calculated,
                           fromDirectory=BEFORE, toDirectory=AFTER, deliverySha256=MANIFEST)
        self.units = BASE.UnitSelection(common, self.systemctl, self.guard, baseline)

    def systemctl(self, *args):
        return self.C.command(['/usr/bin/systemctl', *args], timeout=30, limit=16384)

    def prerequisites(self):
        require(self.journal.assert_lease() is True)
        require(self.journal.read() == {'planSha256': self.journal.plan_sha, 'stage': 'migration-complete'})
        require(self.window() is True and self.stopped() is True)
        require(self.delivery(AFTER, MANIFEST, IMAGE) is True)
        require(self.backup(copy.deepcopy(self.plan)) == {'backupSha256': self.plan['backupSha256'],
                                                        'backupAfterStop': True, 'backupRestoreVerified': True})
        require(self.readback() == {'state': 'target', 'schema': '0138_designer_order_intents',
                                   'databaseIdentity': self.plan['databaseIdentity'], 'admissionOpened': False})
        require(self.journal.assert_lease() is True and self.window() is True and self.stopped() is True)
        return True

    def guard(self):
        self.prerequisites()
        require(json.loads(self.C.read(self.intent, mode=0o400)) == self.record)
        return True

    def select(self):
        self.prerequisites()
        # Intent is durable before the first unit replacement. Existing intent never changes.
        self.C.write_new(self.intent, self.C.canonical(self.record), 0o400)
        self.guard()
        require(self.units.select_candidate() is True)
        self.guard()
        return {'status': 'candidate-units-selected', 'planSha256': self.journal.plan_sha,
                'serviceStarted': False, 'admissionOpened': False}

    def selected_guard(self):
        # inspect invokes the ordinary guard; never recurse through this guard.
        require(self.units.inspect() == BASE.dropins(AFTER))
        return True

    def select_and_transition(self, worker):
        """Select both units before the service-user state writer can run.

        The verified worker independently reads back the exact target state.
        A lost reply is recovered by re-observing files/state on the next call;
        no separate success marker can become stale after a partial transition.
        The stopped callback must validate both fixed templates during recovery.
        """
        require(callable(getattr(worker, 'transition_candidate', None)))
        self.select()
        self.selected_guard()
        require(worker.transition_candidate(self.selected_guard) is True)
        self.selected_guard()
        return {'status': 'candidate-selected-stopped', 'planSha256': self.journal.plan_sha,
                'serviceStarted': False, 'admissionOpened': False}
