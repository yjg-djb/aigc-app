"""Final dual backup tied to this switch's durable stop intent. No CLI.

The host supplies verified common/backup/projection modules and a stopped-runtime
operator. Never call the historical migration entrypoint for this image update.
"""
import hashlib
import importlib.util
import json
from pathlib import Path
import types

ROOT = Path(__file__).parent
spec = importlib.util.spec_from_file_location('expiry_backup_plan', ROOT / 'order-expiry-switch.py')
binding = importlib.util.module_from_spec(spec)
spec.loader.exec_module(binding)
raw = (ROOT.parent / 'management/cutover-databases.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '770d128b7f117944fac8f948c11c2019cb5cbf9b9ad9a490a6d0af88d31977bc':
    raise ValueError('ORDER_EXPIRY_BACKUP_ALGORITHM_CHANGED')
BASE = types.ModuleType('private_order_expiry_backup')
exec(compile(raw, 'verified-order-expiry-backup', 'exec'), BASE.__dict__)
BASE.PLAN = hashlib.sha256(json.dumps(binding.PLAN, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
BASE.LABEL = 'io.ido.order-expiry-backup'
BASE.PRIVATE = Path('/var/lib/ido-order-expiry-backup-v1')


class Maintenance(BASE.Maintenance):
    def __init__(self, op, backup, projection):
        BASE.require(op.before == Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1'))
        op.assert_lease()
        super().__init__(op, backup, projection)

    def name(self, role):
        BASE.require(role in ('app-db', 'identity-db'))
        return 'ido-order-expiry-backup-' + self.C.ID + '-' + role

    def migrate(self, mode):
        raise ValueError('ORDER_EXPIRY_SCHEMA_CHANGE_FORBIDDEN')


class FinalBackup:
    def __init__(self, common, journal, factory, guard):
        self.C, self.journal, self.factory, self.guard = common, journal, factory, guard
        self.pending = common.PRIVATE / 'order-expiry-backup-intent.json'
        self.complete = common.PRIVATE / 'order-expiry-backup-complete.json'

    def boundary(self):
        BASE.require(self.journal.assert_lease() is True)
        entry = self.journal.read_entry()
        BASE.require(entry is not None and entry['plan'] == binding.PLAN
                     and entry['stage'] in ('stop-intent', 'stopped', 'select-intent', 'selected', 'start-intent'))
        events = self.journal.progress.value['orderExpirySwitch']['events']
        stops = [event for event in events if event['entry']['stage'] == 'stop-intent']
        BASE.require(len(stops) == 1 and stops[0]['entry']['plan'] == binding.PLAN)
        BASE.require(self.guard() is True)
        BASE.require(self.journal.assert_lease() is True)
        return {'format': 'ido-order-expiry-backup-boundary-v1', 'planSha256': BASE.PLAN,
                'stopIntentSha256': hashlib.sha256(self.C.canonical(stops[0])).hexdigest()}

    def read(self, path):
        return json.loads(self.C.read(path, mode=0o400))

    def verify(self):
        boundary = self.boundary()
        BASE.require(self.read(self.pending) == boundary)
        record = self.read(self.complete)
        BASE.require(set(record) == {'boundary', 'receipt'} and record['boundary'] == boundary)
        maintenance = self.factory()
        try:
            maintenance.verify_backup(record['receipt'])
        finally:
            maintenance.close()
        BASE.require(self.boundary() == boundary)
        return True

    def ensure(self):
        boundary = self.boundary()
        if self.complete.exists() or self.complete.is_symlink():
            return self.verify()
        # A partial attempt requires explicit recovery; never create another
        # backup silently after an unknown outcome or at a later switch stage.
        BASE.require(not self.pending.exists() and not self.pending.is_symlink())
        BASE.require(self.journal.read_entry()['stage'] == 'stop-intent')
        self.C.write_new(self.pending, self.C.canonical(boundary), 0o400)
        BASE.require(self.read(self.pending) == boundary and self.boundary() == boundary)
        maintenance = self.factory()
        try:
            for role in ('app-db', 'identity-db'):
                maintenance.start(role)
            receipt = maintenance.backup()
            maintenance.verify_backup(receipt)
        finally:
            maintenance.close()
        # Never publish completion while temporary database writers remain.
        BASE.require(self.boundary() == boundary)
        record = {'boundary': boundary, 'receipt': receipt}
        self.C.write_new(self.complete, self.C.canonical(record), 0o400)
        BASE.require(self.read(self.complete) == record)
        return self.verify()
