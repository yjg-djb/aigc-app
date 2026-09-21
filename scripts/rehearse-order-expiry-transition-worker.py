"""Reuse worker fault cases with fixed expiry sources and a real UID1000 child."""
from pathlib import Path
import json
import types
import unittest

# Docker-copied Windows sources are normalized as in the Linux installation.
for path in Path('/work/ops').rglob('*.py'):
    path.write_bytes(path.read_bytes().replace(b'\r\n', b'\n'))

source = Path('/scripts/rehearse-session-transition-worker.py').read_text()
replacements = {
    "SRC = Path('/work/src')": "SRC = Path('/work/ops/mobile-candidate')",
    "W = load('session-review-transition-worker')": "W = load('order-expiry-transition-worker').BASE",
    "O = load('session-review-switch-operator')": "O = load('order-expiry-switch-operator')",
    "'session-review-' + ('state-transition'": "('order-expiry-' if name == 'transition' else 'session-review-') + ('state-transition'",
}
for old, new in replacements.items():
    assert source.count(old) == 1
    source = source.replace(old, new)
H = types.ModuleType('expiry_worker_tests')
exec(compile(source, 'adapted-worker-tests', 'exec'), H.__dict__)


class Tests(H.WorkerTests):
    def test_exact_state_delta_preserves_volumes(self):
        before = self.read()
        self.worker.transition_candidate(self.guard)
        after = self.read()
        self.assertEqual(after, {**before, 'revision': before['revision'] + 1,
                                 'runtimeTemplateSha256': H.T.AFTER})
        self.assertEqual(after['resources']['volume'], before['resources']['volume'])

    def test_running_state_refused_without_change(self):
        value = self.read()
        value['status'] = 'ready'
        for kind in ('container', 'network'):
            value['resources'][kind] = {role: f'{index + 1:064x}'
                                        for index, role in enumerate(H.M['old-state'].ROLES[kind])}
        H.M['old-state'].validate(value, H.T.ID, H.T.AUTHORITY)
        (H.STATE / 'state.json').write_text(json.dumps(value))
        with self.assertRaisesRegex(ValueError, '^SESSION_STATE_TRANSITION_REFUSED$'):
            self.worker.transition_candidate(self.guard)
        self.assertEqual(self.read(), value)


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'realUid1000WorkerAndState': True, 'maintenanceGuardSynthetic': True,
                      'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
