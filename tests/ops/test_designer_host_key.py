"""Linux metadata rejection tests; systemd crypto separately verified in host memory."""
import importlib.util
from pathlib import Path
import tempfile
import types
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('host_key', Path(__file__).parents[2] / 'ops/designer-orders/maintenance-host-key.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)


class HostKeyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(dir='/run')
        self.path = Path(self.temp.name) / 'credential.secret'
        self.path.write_bytes(b'x' * 4112)
        self.path.chmod(0o400)
        self.calls = 0
        self.after_command = lambda: None

        def command(args, raw, **kwargs):
            self.calls += 1
            self.after_command()
            return b'sealed-fixture' if args[1] == 'encrypt' else b'p' * 32

        self.common = types.SimpleNamespace(directory=lambda path: None, command=command)
        self.redirect = patch.object(M, 'Path', return_value=self.path)
        self.redirect.start()

    def tearDown(self):
        self.redirect.stop()
        self.temp.cleanup()

    def test_existing_readonly_key_metadata_is_preserved(self):
        key = M.HostKey(self.common)
        before = key.bound
        self.assertEqual(key.encrypt(b'p' * 32), b'sealed-fixture')
        self.assertEqual(key.identity(), before)

    def test_missing_key_is_not_created(self):
        self.path.unlink()
        with self.assertRaises(FileNotFoundError):
            M.HostKey(self.common)
        self.assertFalse(self.path.exists())
        self.assertEqual(self.calls, 0)

    def test_unsafe_mode_and_wrong_size_refused(self):
        self.path.chmod(0o644)
        with self.assertRaises(ValueError):
            M.HostKey(self.common)
        self.path.chmod(0o600)
        self.path.write_bytes(b'x' * 4096)
        with self.assertRaises(ValueError):
            M.HostKey(self.common)
        self.assertEqual(self.calls, 0)

    def test_replaced_inode_refused_before_command(self):
        key = M.HostKey(self.common)
        self.path.rename(self.path.with_name('old'))
        self.path.write_bytes(b'y' * 4112)
        self.path.chmod(0o400)
        with self.assertRaises(ValueError):
            key.decrypt(b'sealed-fixture')
        self.assertEqual(self.calls, 0)

    def test_change_during_command_refused(self):
        key = M.HostKey(self.common)
        self.after_command = lambda: self.path.chmod(0o600)
        with self.assertRaises(ValueError):
            key.encrypt(b'p' * 32)

    def test_invalid_input_never_calls_systemd(self):
        key = M.HostKey(self.common)
        with self.assertRaises(ValueError):
            key.encrypt(b'p')
        with self.assertRaises(ValueError):
            key.decrypt(b'x' * 16385)
        self.assertEqual(self.calls, 0)


if __name__ == '__main__':
    unittest.main()
