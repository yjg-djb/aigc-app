"""Fixed expiry dispatch namespace; same service algorithm and caller-owned lock.

No CLI. Journal and authorization guard must be supplied by the verified host.
Old dispatch receipts are retained. An uncertain dispatch cannot be repeated.
"""
import hashlib
import importlib.util
from pathlib import Path
import types

ROOT = Path(__file__).parent
PIN = '67e786e1302c6ea850bc1ad789868f2de332ea5f271e0e058746b95af16a02e3'
raw = (ROOT / 'session-review-service-control.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != PIN:
    raise ValueError('ORDER_EXPIRY_SERVICE_ALGORITHM_CHANGED')
# Change only the durable receipt namespace, never the installed old module.
for old, new in ((b"'session-review-'", b"'order-expiry-'"),
                 (b"'ido-session-service-dispatch-v1'", b"'ido-order-expiry-service-dispatch-v1'")):
    if raw.count(old) != 1:
        raise ValueError('ORDER_EXPIRY_SERVICE_NAMESPACE_CHANGED')
    raw = raw.replace(old, new)
BASE = types.ModuleType('private_order_expiry_service_control')
exec(compile(raw, 'verified-order-expiry-service-control', 'exec'), BASE.__dict__)
spec = importlib.util.spec_from_file_location('expiry_service_plan', ROOT / 'order-expiry-switch.py')
binding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(binding)
MAIN, RECOVERY, UNITS = BASE.MAIN, BASE.RECOVERY, BASE.UNITS


class ServiceControl(BASE.ServiceControl):
    def check(self, action, stage):
        BASE.require(action in ('start', 'stop'))
        BASE.require(self.journal.assert_lease())
        entry = self.journal.read_entry()
        BASE.require(entry is not None and entry.get('plan') == binding.PLAN)
        super().check(action, stage)
