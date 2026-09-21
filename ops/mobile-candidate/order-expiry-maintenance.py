"""Adapt final backup to the expiry operator, without legacy cutover objects."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace

spec = importlib.util.spec_from_file_location('expiry_maintenance_backup', Path(__file__).with_name('order-expiry-backup.py'))
B = importlib.util.module_from_spec(spec)
spec.loader.exec_module(B)


class Scope:
    def __init__(self, common, operator):
        self.n = SimpleNamespace(C=common)
        self.before = Path('/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1')
        self.operator = operator

    def guard(self, cleanup=False):
        op = self.operator
        B.BASE.require(op.plan == B.binding.PLAN)
        B.BASE.require(op.journal.assert_lease() is True)
        B.BASE.require(op.assert_lease_and_plan(op.plan) is True)
        entry = op.read_entry()
        B.BASE.require(entry is not None and entry['stopAttempted'] is True
                       and entry['stage'] in ('stop-intent', 'stopped', 'select-intent', 'selected', 'start-intent'))
        B.BASE.require(op.host.authorize(op.plan, op.mode) is True)
        B.BASE.require(op.host.admission() is False)
        B.BASE.require(op.host.verify_all_stopped() is True)
        if not cleanup:
            B.BASE.require(op.backup_guard() is True)
        B.BASE.require(op.journal.assert_lease() is True)
        return True

    def assert_lease(self):
        return self.guard()


class Maintenance(B.Maintenance):
    def __init__(self, scope, backup, projection):
        self.closing = False
        super().__init__(scope, backup, projection)
        # Restore tools must target the same pinned PostgreSQL versions.
        try:
            for role, short in (('app-db', 'app'), ('identity-db', 'identity')):
                B.BASE.require(backup.SOURCES[short][3] == self.template['compose']['services'][role]['image'])
        except BaseException:
            self.secret.close()
            raise

    def stopped(self):
        return self.op.guard(cleanup=self.closing)

    def close(self):
        self.closing = True
        try:
            # Original close still verifies exact container, volume peers,
            # image, labels and mounts before any stop/remove command.
            super().close()
        finally:
            self.closing = False


def create(common, operator, backup, projection):
    return Maintenance(Scope(common, operator), backup, projection)
