"""Entry routing/authorization checks; verified loader and dispatcher are fixtures."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('entry', Path(__file__).resolve().parents[1] /
                                              'ops/mobile-candidate/order-expiry-entry.py')
E = importlib.util.module_from_spec(spec)
spec.loader.exec_module(E)


class Tests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.sources = {'mobile-candidate/order-expiry-context.py': b'context',
                        'mobile-candidate/session-review-entry.py': b'preflight'}
        self.verifier = SimpleNamespace(ROOT=Path('/fixture'), require=self.require,
                                        verify=lambda pin: self.sources)
        def prepare(*args):
            self.events.append('prepare')
            return 'context'
        def dispatch(context, request):
            self.events.append(request['mode'])
            return {'status': 'fixture-dispatched'}
        def load(name, *args):
            return (SimpleNamespace(prepare=prepare, execute=dispatch) if name == 'order-expiry-context'
                    else SimpleNamespace(load_preflight=lambda: 'verified-preflight'))
        for name, replacement in (
            ('installation', lambda pin: (self.verifier, self.sources)),
            ('check', lambda pin: self.events.append('check')),
            ('load', load)):
            mocked = patch.object(E, name, replacement)
            mocked.start(); self.addCleanup(mocked.stop)

    @staticmethod
    def require(value):
        if value is not True: raise ValueError('fixture-refused')

    def request(self, mode):
        return {'mode': mode, 'authorization': 'order-expiry-image-only-0123'}

    def test_apply_checks_before_prepare_dispatch(self):
        E.execute('trusted-pin', self.request('apply'))
        self.assertEqual(self.events, ['check', 'prepare', 'apply'])

    def test_recover_and_finish_do_not_run_live_preflight(self):
        for mode in ('recover', 'finish'):
            self.events.clear()
            E.execute('trusted-pin', self.request(mode))
            self.assertEqual(self.events, ['prepare', mode])

    def test_unscoped_request_never_loads_installation(self):
        with patch.object(E, 'installation', side_effect=AssertionError('must not load')):
            for request in ({}, {'mode': 'apply', 'authorization': None}, self.request('reset')):
                with self.assertRaises(ValueError): E.execute('pin', request)
        self.assertEqual(self.events, [])

    def test_failed_apply_check_never_dispatches(self):
        with patch.object(E, 'check', side_effect=ValueError('not ready')):
            with self.assertRaises(ValueError): E.execute('pin', self.request('apply'))
        self.assertEqual(self.events, [])

    def test_bundle_changed_after_prepare_never_dispatches(self):
        self.verifier.verify = lambda pin: {}
        with self.assertRaises(ValueError): E.execute('pin', self.request('recover'))
        self.assertEqual(self.events, ['prepare'])


if __name__ == '__main__':
    unittest.main()
