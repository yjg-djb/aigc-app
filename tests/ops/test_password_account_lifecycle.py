"""Dispatch-boundary tests, not production/systemd acceptance evidence."""
import copy
import importlib.util
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
path = Path(__file__).resolve().parents[2] / 'ops/management/password-account-lifecycle.py'
spec = importlib.util.spec_from_file_location('account_lifecycle', path)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class Host:
    def __init__(self):
        self.C = self.progress = self
        self.value = {'revision':237, 'phase':'opened'}
        self.opened, self.running, self.safe = True, True, True
        self.events, self.now, self.fail_start = [], 1000, False

    def set(self, phase, **fields):
        self.value = {**self.value, **copy.deepcopy(fields), 'phase':phase, 'revision':self.value['revision']+1}

    def assert_binding(self): return True
    def admission(self): return self.opened
    def verify_ready(self, opened): return self.running and self.opened is opened
    def verify_idle(self): return True
    def verify_stopped(self): return not self.running and not self.opened
    def close_admission(self): self.opened = False
    def open_admission(self): self.opened = True
    def verify_accounts_and_retirement(self): return self.safe

    def command(self, args, **options):
        if args[1] == 'show':
            return b'LoadState=loaded\nActiveState=inactive\nResult=success\n'
        self.events.append(args[1:])
        record = self.value[module.FIELD]
        if args[1] == 'stop':
            assert record['stopClaimed'] or record['cleanupStopClaimed']
            self.running = False
        elif args[1] == 'start':
            assert record['startClaimed']
            self.running = True
            if self.fail_start: raise TimeoutError('lost start response')
        return b''


class LifecycleTests(unittest.TestCase):
    def make(self, host, authorize=lambda _:True):
        return module.Lifecycle(host, {'deliverySha256':'a'*64, 'inputSha256':'b'*64,
            'runtimeManifestSha256':'44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd'},
            authorize, clock=lambda:host.now)

    def test_explicit_scope_and_no_implicit_consent(self):
        host = Host()
        with self.assertRaises(ValueError): self.make(host, lambda _:False)
        self.assertEqual(host.events, [])
        self.assertNotIn(module.FIELD, host.value)

    def test_success_uses_only_fixed_units_and_no_replayed_dispatch(self):
        host = Host(); flow = self.make(host)
        flow.stop(); flow.stop(); flow.start(); flow.start(); flow.finish(); flow.finish()
        self.assertEqual(host.events, [['stop',module.MAIN,module.RECOVERY],
            ['start',module.MAIN]])
        self.assertTrue(host.opened)

    def test_lost_start_response_reentry_observes_then_closes_on_cleanup(self):
        host = Host(); flow = self.make(host); flow.stop(); host.fail_start = True
        with self.assertRaises(TimeoutError): flow.start()
        recovered = self.make(host); recovered.start()
        self.assertEqual(sum(e[0]=='start' for e in host.events), 1)
        host.now += 2000
        recovered.cleanup(); recovered.cleanup()
        self.assertFalse(host.running); self.assertFalse(host.opened)
        self.assertEqual(sum(e[0]=='stop' for e in host.events), 2)
        with self.assertRaises(ValueError): recovered.start()

    def test_deadline_not_renewed_and_unsafe_accounts_cannot_start(self):
        host = Host(); flow = self.make(host); flow.stop()
        original = host.value[module.FIELD]['deadline']
        host.safe = False
        with self.assertRaises(ValueError): flow.start()
        self.assertFalse(host.value[module.FIELD]['startClaimed'])
        host.now += 1500
        recovered = self.make(host)
        self.assertEqual(recovered.record['deadline'], original)
        with self.assertRaises(ValueError): recovered.start()
        recovered.cleanup()
        self.assertFalse(host.opened)

    def test_failed_unit_reset_is_specific_and_must_be_verified(self):
        host=Host(); flow=self.make(host); flow.stop()
        original=host.command
        failed=[True]
        def command(args, **options):
            if args[1]=='show' and args[2]==module.MAIN and failed[0]:
                return b'LoadState=loaded\nActiveState=failed\nResult=start-limit-hit\n'
            if args[1]=='reset-failed': failed[0]=False
            return original(args,**options)
        host.command=command
        flow.start()
        self.assertEqual([e for e in host.events if e[0]=='reset-failed'],[['reset-failed',module.MAIN]])

    def test_unloaded_unit_cannot_start(self):
        host=Host(); flow=self.make(host); flow.stop()
        original=host.command
        def command(args, **options):
            if args[1]=='show': return b'LoadState=not-found\nActiveState=inactive\nResult=success\n'
            return original(args,**options)
        host.command=command
        with self.assertRaises(ValueError): flow.start()
        self.assertFalse(any(e[0]=='start' for e in host.events))


if __name__ == '__main__': unittest.main()
