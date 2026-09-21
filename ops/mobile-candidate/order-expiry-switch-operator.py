"""Compose expiry components; actual verified Host and backup factory required.

No CLI or authorization defaults. The outer installation loader must verify all
modules before constructing this operator. Clock checks keep the original limits.
"""
import copy
import hashlib
import importlib.util
from pathlib import Path
import types

ROOT = Path(__file__).parent


def load(name):
    spec = importlib.util.spec_from_file_location('expiry_' + name, ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verified(name, pin):
    raw = (ROOT / (name + '.py')).read_bytes().replace(b'\r\n', b'\n')
    if hashlib.sha256(raw).hexdigest() != pin:
        raise ValueError('ORDER_EXPIRY_COMPONENT_CHANGED')
    return raw


F = load('order-expiry-switch')
J = load('order-expiry-switch-journal')
S = load('order-expiry-service-control')
U = load('order-expiry-unit-switch')
B = load('order-expiry-backup')
W = types.ModuleType('private_expiry_window')
raw = verified('session-review-proof-window', '72f2eb973c516f0cdba80dec67ee005e74167d7916bfa3aab313e7870b1f2144')
if raw.count(b"'session-review-clock.json'") != 1:
    raise ValueError('ORDER_EXPIRY_CLOCK_NAMESPACE_CHANGED')
raw = raw.replace(b"'session-review-clock.json'", b"'order-expiry-clock.json'")
exec(compile(raw, 'verified-expiry-window', 'exec'), W.__dict__)
W.TEMPLATE = F.PLAN['afterTemplate']
BASE = types.ModuleType('private_expiry_operator')
exec(compile(verified('session-review-switch-operator',
                     'eb3f8176c6dff4bf1f9949e2f44e166b057a0ce9c7986b3fe3730a78677b479f'),
             'verified-expiry-operator', 'exec'), BASE.__dict__)


class SwitchOperator(BASE.SwitchOperator):
    def __init__(self, common, progress, host, baseline_units, backup_factory, sample=W.clock, transition_worker=None):
        self.flow, self.plan = F, copy.deepcopy(F.PLAN)
        self.host, self.mode = host, None
        self.transition_worker = transition_worker
        self.journal = J.SwitchJournal(common, progress, self.plan)
        self.window = W.RestartWindow(common, self.journal, self.plan, sample)
        self.services = S.ServiceControl(common, self.journal, self.service_guard)
        self.units = U.UnitSelection(common, self.systemctl, self.selection_guard, baseline_units, self.journal)
        self.backup = B.FinalBackup(common, self.journal, backup_factory, self.backup_guard)

    def verify_image_delivery(self, plan):
        BASE.require(plan == self.plan)
        BASE.require(self.host.verify_image_delivery(copy.deepcopy(plan)))
        return True

    def verify_schema_and_agent_storage(self, plan):
        BASE.require(plan == self.plan)
        BASE.require(self.host.verify_schema_and_agent_storage(copy.deepcopy(plan)))
        return True

    def verify_candidate_ready(self, opened):
        # The pre-start schema evidence was captured before stopping. Once the
        # candidate is running, re-query actual storage before opening admission.
        super().verify_candidate_ready(opened)
        self.verify_image_delivery(self.plan)
        self.verify_schema_and_agent_storage(self.plan)
        return True

    def backup_guard(self):
        self.assert_lease_and_plan(self.plan)
        self.verify_image_delivery(self.plan)
        BASE.require(self.host.authorize(copy.deepcopy(self.plan), self.mode))
        BASE.require(self.host.admission() is False)
        BASE.require(self.host.verify_review_and_budget('preserved'))
        self.window.verify('start' if self.read_entry()['stage'] in ('selected', 'start-intent') else 'select')
        BASE.require(self.host.verify_all_stopped())
        return True

    def ensure_final_backup(self, plan):
        BASE.require(plan == self.plan)
        return self.backup.ensure()

    def verify_final_backup(self, plan):
        BASE.require(plan == self.plan)
        return self.backup.verify()

    def selection_guard(self):
        super().selection_guard()
        self.verify_image_delivery(self.plan)
        self.verify_schema_and_agent_storage(self.plan)
        return self.backup.verify()

    def service_guard(self, action):
        super().service_guard(action)
        self.verify_image_delivery(self.plan)
        self.verify_schema_and_agent_storage(self.plan)
        if action == 'start':
            self.backup.verify()
        return True
