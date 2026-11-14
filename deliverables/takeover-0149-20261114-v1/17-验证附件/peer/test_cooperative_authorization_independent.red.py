"""Independent parent/child authorization regressions; no filesystem or units.

The real parent and child token/method implementations run. Filesystem checks,
the lease and inventory authority are explicit stubs, not integration evidence.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
DEFAULT = HERE / 'cooperative_unit_control.py'
if not DEFAULT.is_file():
    DEFAULT = HERE.parent / 'writer-control-20261114-v2/cooperative_unit_control.py'
PARENT = HERE / 'maintenance_journal.py'
if not PARENT.is_file():
    PARENT = Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112/maintenance_journal.py')
M = C = None
PARENT_GUARD_CALLS = []


def load(name, source):
    spec = importlib.util.spec_from_file_location(name, source)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class AuthorizationTests(unittest.TestCase):
    def fixture(self, mutate=None, parent_guard=True):
        journal = M.MaintenanceJournal.__new__(M.MaintenanceJournal)
        journal.pid = os.getpid()
        journal.raw = b'fixture-durable-parent-attempt'
        journal.plan_raw = b'fixture-authenticated-plan'
        journal.plan = {'expiresAt': int(time.time()) + 600}
        journal.poisoned = False
        journal.writable = True
        journal._check = lambda: None
        parent_guard_calls = []
        def run_guard(action, _plan):
            parent_guard_calls.append(action)
            PARENT_GUARD_CALLS.append(action)
            return parent_guard
        journal.run_guard = run_guard
        parent = M.Attempt(journal, 'suppress-writers', journal.raw)
        parent.consumed = parent.dispatched = True
        journal.token = parent

        ledger = C.UnitLedger.__new__(C.UnitLedger)
        ledger.journal, ledger.parent_token = journal, parent
        ledger.parent_raw, ledger.plan_raw = journal.raw, journal.plan_raw
        ledger.boot, ledger.pid = 'fixture-boot', os.getpid()
        ledger.sealed = ledger.poisoned = False
        ledger.inventory = {'fixture': 'authenticated-cooperative-selection'}
        ledger.run_guard = lambda *_: True
        armed = []
        # Arms the inventory callback during the final child pre-dispatch check,
        # without depending on an arbitrary number of callback invocations.
        ledger._check = lambda: armed.append(True)
        def authenticate(_inventory):
            if armed and mutate:
                mutate(parent)
            return True
        ledger.authenticate_inventory = authenticate
        token = C.Dispatch(ledger, 0, 'fixture.timer', b'fixture-durable-child-attempt')
        ledger.token = token
        return ledger, token, parent_guard_calls

    def assert_refused_before_authorization(self, ledger, token):
        with patch.object(C, 'boot_id', return_value='fixture-boot'):
            with self.assertRaises(ValueError):
                ledger.authorize_dispatch(token)
            self.assertTrue(token.consumed)
            self.assertFalse(token.authorized)
            for outcome in ('confirmed', 'unknown'):
                with self.assertRaises(ValueError):
                    ledger.complete(token, {'outcome': outcome})
            with self.assertRaises(ValueError):
                ledger.authorize_dispatch(token)

    def test_inventory_callback_completes_parent_cannot_authorize_child(self):
        ledger, token, _ = self.fixture(lambda parent: setattr(parent, 'completed', True))
        self.assert_refused_before_authorization(ledger, token)

    def test_inventory_callback_revokes_parent_dispatch_cannot_authorize_child(self):
        ledger, token, _ = self.fixture(lambda parent: setattr(parent, 'dispatched', False))
        self.assert_refused_before_authorization(ledger, token)

    def test_original_parent_run_guard_revoked_cannot_be_overridden_by_child(self):
        ledger, token, calls = self.fixture(parent_guard=False)
        self.assert_refused_before_authorization(ledger, token)
        self.assertIn('suppress-writers', calls)

    def test_valid_child_authorization_rechecks_original_parent_guard(self):
        ledger, token, calls = self.fixture()
        with patch.object(C, 'boot_id', return_value='fixture-boot'):
            self.assertTrue(ledger.authorize_dispatch(token))
        self.assertTrue(token.authorized)
        self.assertIn('suppress-writers', calls)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', type=Path, default=DEFAULT)
    args = parser.parse_args()
    global M, C
    source_before, parent_before = args.source.read_bytes(), PARENT.read_bytes()
    M = load('maintenance_journal', PARENT)
    C = load('peer_cooperative_unit_control', args.source)
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(AuthorizationTests))
    stable = source_before == args.source.read_bytes() and parent_before == PARENT.read_bytes()
    print(json.dumps(dict(format='ido-stage17-independent-authorization-tests-v1',
        passed=result.wasSuccessful() and stable, tests=result.testsRun,
        failures=len(result.failures), errors=len(result.errors), skipped=len(result.skipped),
        sourceSha256=hashlib.sha256(source_before).hexdigest(),
        parentSha256=hashlib.sha256(parent_before).hexdigest(), sourcePinsStable=stable,
        persistenceMocked=True, leaseMocked=True, systemdMocked=True,
        originalParentAuthorizationMethodExecuted=bool(PARENT_GUARD_CALLS),
        originalParentRunGuardCalls=len(PARENT_GUARD_CALLS), externalActionsExecuted=0,
        fullControllerIntegrationVerified=False), sort_keys=True))
    return 0 if result.wasSuccessful() and stable else 1


if __name__ == '__main__':
    raise SystemExit(main())
