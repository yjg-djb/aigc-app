"""Regression for systemd versions omitting an empty ExecStopPost array."""
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

path = Path(__file__).resolve().parents[2] / 'ops/mobile-candidate/recover-held-systemd-query.py'
spec = importlib.util.spec_from_file_location('held_systemd_query', path)
fix = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fix)


class SystemdQueryTests(unittest.TestCase):
    def setUp(self):
        self.commands = {'main': {'ExecStart': '/usr/bin/python3 fixed.py --run', 'ExecStopPost': '/usr/bin/python3 fixed.py --recover'},
                         'recovery': {'ExecStart': '/usr/bin/python3 fixed.py --recover', 'ExecStopPost': ''}}
        def require(value):
            if not value:
                raise ValueError('REFUSED')
        self.derive = SimpleNamespace(require=require, verify_runtime=lambda runtime, authority: None,
                                      expected_commands=lambda runtime, authority: self.commands)
        fix.correct_empty_property_parser(self.derive)

    def output(self, unit):
        return '\n'.join(name + '={ path=/usr/bin/python3 ; argv[]=' + value +
            ' ; ignore_errors=no ; start_time=[n/a] ; stop_time=[n/a] ; pid=0 ; code=(null) ; status=0/0 }'
            for name, value in self.commands[unit].items() if value).encode()

    def verify(self, transform=lambda raw: raw):
        self.derive.verify_effective(None, SimpleNamespace(systemctl=lambda action, unit, *args: transform(self.output(unit))), 'public-pin')

    def test_omitted_empty_array_is_accepted(self):
        self.verify()

    def test_wrong_path_is_rejected(self):
        with self.assertRaises(ValueError):
            self.verify(lambda raw: raw.replace(b'fixed.py', b'old.py'))

    def test_missing_required_command_is_rejected(self):
        with self.assertRaises(ValueError):
            self.verify(lambda raw: b'')

    def test_extra_or_duplicate_commands_are_rejected(self):
        for transform in (lambda raw: raw + b'\nExecReload=unexpected', lambda raw: raw + b'\n' + raw.splitlines()[0],
                          lambda raw: raw.replace(b' ; ignore_errors', b' ; argv[]=unexpected ; ignore_errors')):
            with self.subTest(transform=transform), self.assertRaises(ValueError):
                self.verify(transform)

    def test_only_exact_property_query_gets_all_flag(self):
        calls = []
        wrapped = fix.with_empty_properties(lambda *args, **kwargs: calls.append((args, kwargs)))
        wrapped('show', 'ido-mobile-candidate-v1-recovery.service', '--property=ExecStart,ExecStopPost')
        wrapped('start', 'ido-mobile-candidate-v1.service', timeout=630)
        self.assertEqual(calls[0][0][-1], '--all')
        self.assertEqual(calls[1], (('start', 'ido-mobile-candidate-v1.service'), {'timeout': 630}))


if __name__ == '__main__':
    unittest.main()
