import ast
import copy
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parents[2] / 'ops/media-repair/switch-media-runtime.py'
spec = importlib.util.spec_from_file_location('media_switch', SOURCE)
switch = importlib.util.module_from_spec(spec)
spec.loader.exec_module(switch)


def lifecycle_methods():
    """Exercise the actual nested operator methods against deterministic I/O ports."""
    operator = next(n for n in ast.parse(SOURCE.read_text()).body if isinstance(n, ast.FunctionDef) and n.name == 'operator')
    cls = next(n for n in operator.body if isinstance(n, ast.ClassDef))
    methods = [n for n in cls.body if isinstance(n, ast.FunctionDef) and n.name in ('apply', 'finish', 'queue_idle', 'review_fresh')]
    namespace = {**vars(switch), 'derive': SimpleNamespace(ACCEPTANCE='accepted-review')}
    exec(compile(ast.fix_missing_locations(ast.Module(body=methods, type_ignores=[])), str(SOURCE), 'exec'), namespace)
    return namespace


METHODS = lifecycle_methods()


class Harness:
    apply, finish = METHODS['apply'], METHODS['finish']

    def __init__(self):
        self.calls = []
        self.before, self.after = Path('/before'), Path('/after')
        self.folder, self.status, self.opened = self.before, 'ready', True
        self.fail_start = False
        self.progress = SimpleNamespace(value={})
        self.d, self.n, self.authority = SimpleNamespace(MAIN='owned.service'), object(), object()
        self.C = SimpleNamespace(module=lambda _: SimpleNamespace(verify=lambda: self.opened))
        self.R = SimpleNamespace(stopped=self.stopped, set_units=lambda *args: self.calls.append('units'),
                                 open_admission=self.open)
        self.old = SimpleNamespace(stop_owned=self.stop, reset_failed_owned=lambda: None, systemctl=self.systemctl)

    def check(self):
        self.calls.append('check')
        if self.status != 'ready': raise ValueError('NOT_READY')
        return {'modelCalls': 0}

    def state(self): return {'status': self.status}, self.folder
    def inspect(self): return {'used': 8, 'max': 30, 'expires': 'unchanged'}
    def close(self): self.opened = False; self.calls.append('closed')
    def open(self, *args): self.opened = True; self.calls.append('opened')
    def queue_idle(self): self.calls.append('idle')
    def review_fresh(self): self.calls.append('fresh')
    def stop(self): self.status = 'stopped'; self.calls.append('stop')
    def stopped(self, state):
        if state['status'] != 'stopped': raise ValueError('NOT_STOPPED')
    def transition(self, forward):
        if forward is not True: raise ValueError('BACKWARD_FORBIDDEN')
        self.folder = self.after; self.calls.append('transition')
    def update(self, stage, **values):
        self.calls.append(stage)
        entry = self.progress.value.setdefault(switch.FIELD, {'events': []})
        entry.update(values, stage=stage)
        entry['events'].append({'stage': stage})
    def systemctl(self, command, *args, **kwargs):
        if command == 'show': return b'no\n'
        self.calls.append('start')
        if self.fail_start: raise TimeoutError('uncertain-start')
        self.status = 'ready'


class SwitchTests(unittest.TestCase):
    def test_foreign_delivery_and_prior_history_rejected(self):
        base = {'revision': 214, 'phase': 'opened', 'priorAudit': {'count': 11}}
        pin = switch.sha(switch.canonical(base))
        with patch.object(switch, 'SOURCE_PROGRESS', pin):
            switch.validate_progress(base, 'delivery')
            resumed = {**base, 'revision': 216, 'phase': 'runtime-installed', switch.FIELD: {
                'sourceProgressSha256': pin, 'deliverySha256': 'delivery',
                'parentSha256': switch.sha(switch.canonical(switch.history(base)))}}
            switch.validate_progress(resumed, 'delivery')
            with self.assertRaises(ValueError): switch.validate_progress(resumed, 'foreign')
            changed = copy.deepcopy(resumed); changed['priorAudit']['count'] = 0
            with self.assertRaises(ValueError): switch.validate_progress(changed, 'delivery')
            with self.assertRaises(ValueError): switch.validate_progress({**base, 'revision': 215}, 'delivery')

    def test_one_start_with_closed_admission_and_forward_transition(self):
        op = Harness(); result = op.apply()
        self.assertEqual(result['status'], 'media-runtime-opened')
        self.assertEqual(op.calls.count('start'), 1)
        self.assertLess(op.calls.index('closed'), op.calls.index('stop'))
        self.assertLess(op.calls.index('stop'), op.calls.index('transition'))
        self.assertLess(op.calls.index('start-intent'), op.calls.index('start'))
        self.assertTrue(op.opened)
        self.assertEqual(op.progress.value[switch.FIELD]['initialQuota'], op.inspect())
        with self.assertRaisesRegex(ValueError, 'USE_FINISH'): op.apply()

    def test_uncertain_start_never_resubmits_and_finish_only_reconciles(self):
        op = Harness(); op.fail_start = True
        with self.assertRaises(TimeoutError): op.apply()
        self.assertFalse(op.opened)
        self.assertEqual(op.progress.value[switch.FIELD]['stage'], 'repair-required')
        with self.assertRaisesRegex(ValueError, 'USE_FINISH'): op.apply()
        with self.assertRaisesRegex(ValueError, 'NOT_READY'): op.finish()
        op.status = 'ready'
        op.finish()
        self.assertEqual(op.calls.count('start'), 1)
        self.assertTrue(op.opened)

    def test_active_work_or_expired_review_prevents_stop(self):
        for blocker in ('queue_idle', 'review_fresh'):
            op = Harness()
            def fail(): raise ValueError('BLOCKED')
            setattr(op, blocker, fail)
            with self.assertRaisesRegex(ValueError, 'BLOCKED'): op.apply()
            self.assertNotIn('stop', op.calls)
            self.assertNotIn('start', op.calls)
            self.assertFalse(op.opened)

    def test_finish_without_start_intent_cannot_open(self):
        op = Harness(); op.opened = False
        with self.assertRaisesRegex(ValueError, 'NO_START_INTENT'): op.finish()
        self.assertFalse(op.opened)

    def test_standalone_finish_recloses_when_post_open_verification_fails(self):
        op = Harness(); op.apply(); op.opened = False
        original_quota = copy.deepcopy(op.progress.value[switch.FIELD]['initialQuota'])
        def check():
            if op.opened: raise ValueError('POST_OPEN_CHECK_FAILED')
            return {'modelCalls': 0}
        op.check = check
        with self.assertRaisesRegex(ValueError, 'POST_OPEN_CHECK_FAILED'): op.finish()
        self.assertFalse(op.opened)
        self.assertEqual(op.progress.value[switch.FIELD]['initialQuota'], original_quota)
        self.assertEqual(op.calls.count('start'), 1)

    def test_live_review_and_queue_checks_fail_closed(self):
        for value in ({'jobs': 1, 'text': 0}, {'jobs': 0, 'text': 2}):
            op = SimpleNamespace(database=lambda _: value)
            with self.assertRaisesRegex(ValueError, 'ACTIVE_WORK'): METHODS['queue_idle'](op)
        for fresh in (False, None, 1):
            op = SimpleNamespace(database=lambda _: {'fresh': fresh})
            with self.assertRaisesRegex(ValueError, 'FRESH_REVIEW_REQUIRED'): METHODS['review_fresh'](op)


if __name__ == '__main__': unittest.main()
