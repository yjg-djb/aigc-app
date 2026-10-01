"""Exercise TLS diagnosis with disposable keys in memory, never production credentials."""
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


D = load('tls_diagnostic', ROOT / 'ops/designer-workspace/inspect-startup-tls.py')
T = load('tls_validator', ROOT / '.tmp/workspace-drafts-live-20261001/host-runtime/runtime/linux-tls.py')
FIXTURE = None


class DiagnosticTests(unittest.TestCase):
    def setUp(self):
        if FIXTURE is None:
            self.skipTest("Explicit Linux invocation with synthetic PKI on stdin required")

    def inspect(self, name):
        return D.inspect_tls(T, json.dumps(FIXTURE['cases'][name]).encode())

    def test_valid_key_algorithms_and_chain(self):
        for name in ('good', 'ecdsa', 'chain'):
            report = self.inspect(name)
            self.assertEqual(report['status'], 'tls-valid')
            self.assertGreater(report['leaf']['remainingDays'], 29)
            self.assertEqual(report['minimumRemainingDays'], 7)
            self.assertNotIn('PRIVATE', json.dumps(report))

    def test_near_expiry_identifies_seven_day_rule(self):
        report = self.inspect('near_expiry')
        self.assertEqual(report['code'], 'TLS_LEAF_VALIDITY_WINDOW')
        self.assertTrue(2 < report['leaf']['remainingDays'] <= 3)

    def test_expired_and_wrong_key_are_not_reported_valid(self):
        for name in ('expired', 'wrong_key', 'wrong_san'):
            report = self.inspect(name)
            self.assertEqual(report['status'], 'tls-invalid')
            self.assertEqual(report['code'], 'TLS_CRYPTOGRAPHIC_VALIDATION_FAILED')

    def test_wrong_pin_precedes_commands(self):
        with patch.object(D, 'PIN', 'f' * 64), patch.object(D, 'command', side_effect=AssertionError('unexpected command')), self.assertRaisesRegex(T.Error, 'TLS_TRUST_PIN_MISMATCH'):
            self.inspect('good')

    def test_command_errors_never_include_child_secret(self):
        private = b'SYNTHETIC_PRIVATE_VALUE'
        with patch.object(subprocess, 'run', return_value=SimpleNamespace(returncode=1, stdout=private, stderr=private)), self.assertRaisesRegex(ValueError, '^TLS_DECRYPT_FAILED$'):
            D.command(['/usr/bin/systemd-creds', 'decrypt'], b'synthetic cipher')
        with patch.object(subprocess, 'run', side_effect=subprocess.TimeoutExpired('synthetic', 20, output=private)), self.assertRaises(subprocess.TimeoutExpired):
            D.command(['/usr/bin/systemd-creds', 'decrypt'], b'synthetic cipher')

    def test_file_checks_refuse_symlink_and_oversize(self):
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder) / 'public'
            p.write_bytes(b'public fixture')
            p.chmod(0o600)
            self.assertEqual(D.read(p, owner=os.geteuid()), b'public fixture')
            with self.assertRaisesRegex(ValueError, 'DIAG_FILE_METADATA'):
                D.read(p, 2, os.geteuid())
            q = Path(folder) / 'link'
            q.symlink_to(p)
            with self.assertRaisesRegex(ValueError, 'DIAG_LINK_REFUSED'):
                D.read(q, owner=os.geteuid())

    def test_wrong_host_does_not_read_or_decrypt(self):
        output = io.StringIO()
        with patch.object(D.socket, 'gethostname', return_value='different-host'), patch.object(D, 'read', side_effect=AssertionError('read')), redirect_stdout(output):
            self.assertEqual(D.main(), 1)
        self.assertIn('DIAG_TARGET', output.getvalue())

    def test_unexpected_exception_text_never_reaches_output(self):
        output = io.StringIO()
        with patch.object(D.socket, 'gethostname', side_effect=RuntimeError('SYNTHETIC_PRIVATE_VALUE')), redirect_stdout(output):
            self.assertEqual(D.main(), 1)
        self.assertIn('RuntimeError', output.getvalue())
        self.assertNotIn('SYNTHETIC_PRIVATE_VALUE', output.getvalue())


if __name__ == '__main__':
    FIXTURE = json.loads(sys.stdin.buffer.read(262145))
    D.ID, D.PIN = 'a' * 32, FIXTURE['authorityPin']
    unittest.main()
