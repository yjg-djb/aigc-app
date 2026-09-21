"""Synthetic host tests; no deployed/systemd acceptance is implied."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


OLD = load('original_switch_tests', Path(__file__).with_name('test_session_review_switch.py'))
NEW = load('expiry_switch', ROOT / 'ops/mobile-candidate/order-expiry-switch.py')


class Adapter(OLD.Adapter):
    def assert_maintenance_authorization(self, plan, mode):
        return self.event('authorized') and plan == NEW.PLAN

    def assert_lease_and_plan(self, plan):
        return self.event('lease') and plan == NEW.PLAN

    def verify_restart_prerequisites(self, plan):
        return self.event('prerequisites') and plan == NEW.PLAN

    def verify_image_delivery(self, plan):
        return self.event('delivery') and plan == NEW.PLAN

    def verify_schema_and_agent_storage(self, plan):
        return self.event('schema-and-agent') and plan == NEW.PLAN

    def verify_final_backup(self, plan):
        return self.event('backup') and not self.original and not self.candidate and plan == NEW.PLAN

    def ensure_final_backup(self, plan):
        return self.event('ensure-backup') and not self.original and not self.candidate and plan == NEW.PLAN


class Tests(unittest.TestCase):
    def failure(self, host, mode='apply'):
        with self.assertRaises(NEW.SwitchFailed) as error:
            NEW.execute(host, mode)
        return error.exception.report

    def test_success_checks_backup_before_select_and_starts_once(self):
        host = Adapter()
        self.assertEqual(NEW.execute(host, 'apply')['status'], 'candidate-ready')
        self.assertLess(host.calls.index('backup'), host.calls.index('select'))
        self.assertEqual(host.counts['start'], 1)
        NEW.execute(host, 'finish')
        self.assertEqual(host.counts['start'], 1)

    def test_delivery_and_agent_storage_fail_before_stop(self):
        for name in ('delivery', 'schema-and-agent'):
            with self.subTest(name=name):
                host = Adapter(); host.fail[name] = 1
                self.failure(host)
                self.assertNotIn('stop', host.calls)
                self.assertTrue(host.original and host.admission)

    def test_backup_failure_blocks_selection_and_start(self):
        host = Adapter(); host.fail['backup'] = 1
        self.assertTrue(self.failure(host)['handoffRequired'])
        self.assertNotIn('select', host.calls)
        self.assertNotIn('start', host.calls)
        self.assertFalse(host.admission)

    def test_backup_preparation_failure_blocks_selection_and_start(self):
        host = Adapter(); host.fail['ensure-backup'] = 1
        self.assertTrue(self.failure(host)['handoffRequired'])
        self.assertNotIn('select', host.calls)
        self.assertNotIn('start', host.calls)
        self.assertFalse(host.admission)

    def test_partial_selection_recovers_forward(self):
        host = Adapter(); host.fail['select-after'] = 1
        self.assertTrue(self.failure(host)['handoffRequired'])
        NEW.execute(host, 'recover')
        self.assertEqual(host.counts['stop'], 1)
        self.assertEqual(host.counts['start'], 1)

    def test_lost_start_reply_is_finished_without_restarting(self):
        host = Adapter(); host.fail['start-after'] = 1
        self.assertTrue(self.failure(host)['handoffRequired'])
        self.failure(host, 'recover')
        NEW.execute(host, 'finish')
        self.assertEqual(host.counts['start'], 1)
        self.assertTrue(host.admission)

    def test_old_plan_is_rejected_and_not_modified(self):
        old = dict(OLD.FLOW.PLAN)
        host = OLD.Adapter()
        self.failure(host)
        self.assertEqual(host.calls, ['authorized'])
        self.assertEqual(OLD.FLOW.PLAN, old)
        self.assertNotEqual(OLD.FLOW.PLAN, NEW.PLAN)

    def test_originally_closed_stays_closed(self):
        host = Adapter(False)
        NEW.execute(host, 'apply')
        self.assertFalse(host.admission)


if __name__ == '__main__':
    unittest.main()
