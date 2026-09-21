"""Expiry-bound root state reader/Host; verified loader and adapters required."""
import hashlib
import importlib.util
import json
from pathlib import Path
import types

ROOT = Path(__file__).parent
raw = (ROOT / 'session-review-host.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != 'b6d35bf16b67de035a85f57846c0d0fcc6995c26ded2682f70a30dfa5e0674be':
    raise ValueError('ORDER_EXPIRY_HOST_CHANGED')
BASE = types.ModuleType('private_expiry_host')
exec(compile(raw, 'verified-expiry-host', 'exec'), BASE.__dict__)
BASE.TEMPLATES = {'before': 'fc57d69b9117afbd80619aa454311f470c9929302cec76158c0e63bd206ce484',
                  'after': '41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0'}
spec = importlib.util.spec_from_file_location('expiry_host_database', ROOT / 'order-expiry-database.py')
D = importlib.util.module_from_spec(spec)
spec.loader.exec_module(D)
StateReader = BASE.StateReader


class Host(BASE.Host):
    def verify_image_delivery(self, plan):
        return self.binding.verify_image_delivery(plan)

    def verify_schema_and_agent_storage(self, plan):
        op = self.operator
        BASE.require(op is not None and plan == op.plan and op.journal.assert_lease())
        path = self.C.PRIVATE / 'order-expiry-schema.json'
        entry = op.read_entry()
        state = self.reader.read()
        if state['status'] == 'ready':
            schema = self.database(D.SCHEMA_SQL)
            D.validate_schema(schema)
            record = {'format': 'ido-order-expiry-schema-v1', 'plan': plan, 'schema': schema}
            if not path.exists() and not path.is_symlink():
                BASE.require(entry is None)
                self.C.write_new(path, self.C.canonical(record), 0o400)
            BASE.require(json.loads(self.C.read(path, mode=0o400)) == record)
        else:
            BASE.require(state['status'] == 'stopped' and entry is not None and entry['stopAttempted'])
            record = json.loads(self.C.read(path, mode=0o400))
            BASE.require(record == {'format': 'ido-order-expiry-schema-v1', 'plan': plan, 'schema': D.EXPECTED})
        BASE.require(self.reader.read() == state and op.journal.assert_lease())
        return True


def build_with_database(common, progress, modules, runtimes, admission_modules, binding,
                        authorization, backup, projection, sample):
    """Compose verified modules; outer loader still owns installation/consent."""
    attached = {}
    host = Host(common, modules, runtimes, admission_modules, binding, authorization,
                lambda sql: attached['database'].database(sql),
                lambda state: attached['database'].verify_idle(state))
    operator = modules['operator'].SwitchOperator(
        common, progress, host, binding.baseline_units(),
        lambda: modules['maintenance'].create(common, attached['operator'], backup, projection), sample=sample)
    attached['operator'] = host.attach(operator)
    def guard():
        BASE.require(operator.assert_lease_and_plan(operator.plan))
        BASE.require(host.authorize(operator.plan, operator.mode))
        return True
    attached['database'] = modules['database'].Database(common, runtimes, host.reader.read,
                                                       guard, modules['renewal'], modules['window'])
    return operator
