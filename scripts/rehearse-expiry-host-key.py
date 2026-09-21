"""Linux control tests only: subprocess responses are synthetic, not systemd proof."""
import base64
import importlib.util
from pathlib import Path
from types import SimpleNamespace
import unittest

spec = importlib.util.spec_from_file_location('probe', Path(__file__).with_name('check-expiry-host-key.py'))
p = importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)


class ControlTests(unittest.TestCase):
    def run_case(self, failure=None):
        calls = []
        key = None
        blob = base64.b64encode(b'fixture-envelope' * 8) + b'\n'
        def run(args, data):
            nonlocal key
            calls.append(args)
            if len(calls) == 1:
                key = data
                return SimpleNamespace(returncode=1 if failure == 'encrypt' else 0, stdout=blob)
            if len(calls) == 2:
                return SimpleNamespace(returncode=0, stdout=b'wrong' if failure == 'roundtrip' else key)
            if failure == 'wrong-name' and len(calls) == 3:
                return SimpleNamespace(returncode=0, stdout=key)
            if failure == 'tampered' and len(calls) == 4:
                return SimpleNamespace(returncode=0, stdout=key)
            if failure == 'leak':
                return SimpleNamespace(returncode=1, stdout=key)
            return SimpleNamespace(returncode=1, stdout=b'')
        reads = []
        def snapshot():
            reads.append(True)
            if failure == 'missing':
                raise FileNotFoundError()
            return len(reads) if failure == 'changed' else 1
        if failure:
            with self.assertRaises((ValueError, FileNotFoundError)):
                p.check(snapshot, run)
        else:
            self.assertEqual(p.check(snapshot, run)['status'], 'existing-host-key-check-passed')
        if failure == 'missing':
            self.assertEqual(calls, [])

    def test_success(self): self.run_case()
    def test_missing_key_never_encrypts(self): self.run_case('missing')
    def test_failed_encrypt(self): self.run_case('encrypt')
    def test_wrong_roundtrip(self): self.run_case('roundtrip')
    def test_wrong_name_accepted(self): self.run_case('wrong-name')
    def test_tampering_accepted(self): self.run_case('tampered')
    def test_failed_command_leaks_plaintext(self): self.run_case('leak')
    def test_host_key_changed(self): self.run_case('changed')


if __name__ == '__main__':
    unittest.main()
