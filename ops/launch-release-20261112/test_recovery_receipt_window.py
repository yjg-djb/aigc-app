"""Verify the production owner's receipt window without waiting in real time."""
import unittest
from unittest.mock import Mock, patch

import production_owner_maintenance as maintenance


class ReceiptWindowTests(unittest.TestCase):
    def setUp(self):
        self.storage = Mock()
        self.storage.canonical.return_value = self.storage.Directory.return_value.read.return_value
        modules = dict.fromkeys(("production_backup_custody", "production_business_continuation",
                                 "production_release_finish"))
        modules["maintenance_backup"] = self.storage
        self.continuation = maintenance.Continuation(Mock(), None, None, {"operationId": "test"}, modules)
        self.owner = Mock()
        self.keys = Mock()
        self.keys.check_full.return_value = True
        self.clock = self.enterContext(patch.object(maintenance, "time"))
        self.clock.monotonic.return_value = 100.0

    def recover(self):
        return self.continuation.recover(self.owner, self.keys, "test-directory", {})

    def test_receipt_in_last_second_after_old_deadline(self):
        self.keys.recovery_status.side_effect = [False, False, True]
        self.clock.monotonic.side_effect = [100, 100, 100 + 601, 100 + 2399.9, 100 + 2399.95]
        self.assertIs(self.recover(), True)
        self.assertEqual(self.owner.check.call_count, 3)
        self.keys.check_full.assert_called_once_with({})

    def test_deadline_for_missing_or_late_receipt(self):
        for elapsed, ready in [(2400, False), (2400, True), (2401, True)]:
            with self.subTest(elapsed=elapsed, ready=ready):
                self.clock.monotonic.side_effect = [100, 100 + elapsed]
                self.keys.recovery_status.return_value = ready
                with self.assertRaisesRegex(ValueError, "RECOVERY_WAIT_TIMEOUT"):
                    self.recover()
                self.keys.check_full.assert_not_called()
                self.storage.Directory.return_value.close.assert_called()

    def test_receipt_still_requires_full_verification(self):
        self.keys.recovery_status.return_value = True
        self.keys.check_full.return_value = False
        with self.assertRaisesRegex(ValueError, "RECOVERY_UNVERIFIED"):
            self.recover()

    def test_final_readback_must_finish_before_deadline(self):
        self.clock.monotonic.side_effect = [100, 2499, 2500]
        self.keys.recovery_status.return_value = True
        with self.assertRaisesRegex(ValueError, 'RECOVERY_WAIT_TIMEOUT'):
            self.recover()
        self.keys.check_full.assert_called_once_with({})

    def test_earlier_owner_stop_still_ends_wait(self):
        self.owner.check.side_effect = ValueError("owner stopped")
        with self.assertRaisesRegex(ValueError, "owner stopped"):
            self.recover()
        self.keys.recovery_status.assert_not_called()


if __name__ == "__main__":
    unittest.main()
