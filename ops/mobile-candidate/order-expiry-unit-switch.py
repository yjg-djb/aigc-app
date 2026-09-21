"""Fixed expiry unit selection, guarded by the original deployment journal.

No CLI or service start. The host supplies verified base units and restart,
backup, authorization and stopped-runtime checks in guard.
"""
import hashlib
import importlib.util
from pathlib import Path
import types

ROOT = Path(__file__).parent
PIN = '8274cf8be68c03525999f3c5a25a321ad6b0e29f45c38c9621aa797895f416ea'
raw = (ROOT / 'session-review-unit-switch.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != PIN:
    raise ValueError('ORDER_EXPIRY_UNIT_ALGORITHM_CHANGED')
BASE = types.ModuleType('private_order_expiry_units')
exec(compile(raw, 'verified-order-expiry-units', 'exec'), BASE.__dict__)
BASE.BEFORE = '/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1'
BASE.AFTER = '/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1'
spec = importlib.util.spec_from_file_location('expiry_unit_plan', ROOT / 'order-expiry-switch.py')
binding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(binding)
BEFORE, AFTER = BASE.BEFORE, BASE.AFTER
MAIN, RECOVERY, UNITS = BASE.MAIN, BASE.RECOVERY, BASE.UNITS
dropins = BASE.dropins


class UnitSelection(BASE.UnitSelection):
    def __init__(self, common, systemctl, guard, baseline, journal):
        self.journal = journal
        super().__init__(common, systemctl, guard, baseline)

    def check(self):
        BASE.require(self.journal.assert_lease())
        entry = self.journal.read_entry()
        BASE.require(entry is not None and entry.get('plan') == binding.PLAN
                     and entry.get('stage') == 'select-intent'
                     and entry.get('stopAttempted') is True
                     and entry.get('startAttempted') is False)
        super().check()
        BASE.require(self.journal.assert_lease())
