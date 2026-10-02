"""Linux tests for staged certificate generation; no host credentials or remote services."""
import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


S = load('stage', ROOT / 'ops/designer-workspace/tls-renewal-stage.py')
D = load('diag', ROOT / 'ops/designer-workspace/inspect-startup-tls.py')
T = load('tls', ROOT / '.tmp/workspace-drafts-live-20261001/host-runtime/runtime/linux-tls.py')
S.D = D


class RenewalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.material, cls.issuer, cls.pin = S.generate()

    def test_real_generated_chain_and_ninety_day_leaf(self):
        result = T.validate_tls(json.dumps(self.material).encode(), S.ID, self.pin)
        try:
            self.assertGreaterEqual(result.report['notAfterEpoch'] - result.report['notBeforeEpoch'], 89 * 86400)
            dates = D.public_dates(self.issuer['authorityPem'], T)
            self.assertGreater(dates['remainingDays'], 364)
            self.assertEqual(T.MIN_LEAF_REMAINING, 7 * 86400)
        finally:
            result.close()

    def test_retained_issuer_matches_signing_authority(self):
        with S.memory_files(1) as fds:
            os.write(fds[0], self.issuer['keyPem'].encode())
            private_public = S.run(['/usr/bin/openssl', 'pkey', '-in', f'/proc/self/fd/{fds[0]}', '-pubout'], fds=fds)
            cert_public = S.run(['/usr/bin/openssl', 'x509', '-pubkey', '-noout'], self.issuer['authorityPem'].encode())
            self.assertEqual(private_public, cert_public)

    def test_wrong_trust_and_wrong_key_are_rejected(self):
        with self.assertRaisesRegex(T.Error, 'TLS_TRUST_PIN_MISMATCH'):
            T.validate_tls(json.dumps(self.material).encode(), S.ID, S.OLD_PIN)
        wrong = {**self.material, 'keyPem': self.issuer['keyPem']}
        with self.assertRaisesRegex(T.Error, 'TLS_CRYPTOGRAPHIC_VALIDATION_FAILED'):
            T.validate_tls(json.dumps(wrong).encode(), S.ID, self.pin)

    def test_seal_exact_commands_and_roundtrip(self):
        calls = []
        def fake(args, raw):
            calls.append((args, bytes(raw)))
            return bytearray(b'fixture ciphertext' if args[1] == 'encrypt' else calls[0][1])
        with patch.object(S, 'run', side_effect=fake):
            self.assertEqual(S.seal('tls-issuer', self.issuer), b'fixture ciphertext')
        self.assertEqual(calls[0][0], ['/usr/bin/systemd-creds', 'encrypt', '--with-key=host', '--name=tls-issuer', '-', '-'])
        self.assertEqual(calls[1][0], ['/usr/bin/systemd-creds', 'decrypt', '--name=tls-issuer', '--newline=no', '-', '-'])

    def test_seal_mismatch_and_unexpected_name_refused(self):
        with patch.object(S, 'run', return_value=bytearray(b'wrong')):
            with self.assertRaisesRegex(ValueError, 'RENEW_ROUNDTRIP_MISMATCH'):
                S.seal('tls', self.material)
            with self.assertRaisesRegex(ValueError, 'RENEW_CREDENTIAL_NAME'):
                S.seal('runtime', self.material)

    def test_new_files_are_private_and_never_overwrite(self):
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder) / 'cipher'
            S.write_new(p, b'fixture ciphertext')
            self.assertEqual(p.stat().st_mode & 0o777, 0o400)
            with self.assertRaises(FileExistsError):
                S.write_new(p, b'replacement')
            q = Path(folder) / 'link'
            q.symlink_to(p)
            with self.assertRaises(FileExistsError):
                S.write_new(q, b'replacement')
            self.assertEqual(p.read_bytes(), b'fixture ciphertext')

    def test_unconfirmed_cleanup_refuses_before_other_actions(self):
        with patch.object(D, 'read', return_value=b'{}'), patch.object(S, 'run', side_effect=AssertionError('unexpected command')), self.assertRaisesRegex(ValueError, 'RENEW_CLEANUP_UNCONFIRMED'):
            S.preflight(T)

    def test_running_state_refuses_before_commands(self):
        cleanup = json.dumps({'admissionOpen': False, 'automaticRetry': False, 'volumesRemoved': False, 'automaticDatabaseRestore': False}).encode()
        with patch.object(D, 'read', return_value=cleanup), patch.object(D, 'public_state', return_value={'status': 'ready'}), patch.object(S, 'run', side_effect=AssertionError('unexpected command')), self.assertRaisesRegex(ValueError, 'RENEW_RUNTIME_NOT_STOPPED'):
            S.preflight(T)


if __name__ == '__main__':
    unittest.main()
