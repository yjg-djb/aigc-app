import importlib.util
import json
from pathlib import Path
import subprocess
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('diagnostic', HERE/'diagnose-failed-install.py')
M = importlib.util.module_from_spec(spec);spec.loader.exec_module(M)


class DiagnosticsTests(unittest.TestCase):
    def test_database_log_content_never_leaves_classifier(self):
        secret = b'not-for-public-output user@example.invalid SQL values'
        counts = M.log_counts(b'ERROR: canceling statement due to lock timeout\nSTATEMENT: '+secret+
                              b'\nFATAL: password authentication failed for user postgres\n')
        self.assertEqual(counts['lockTimeout'], 1)
        self.assertEqual(counts['passwordAuthenticationFailed'], 1)
        self.assertNotIn(secret.decode(), json.dumps(counts))

    def test_failed_auth_is_a_failure_not_a_success(self):
        v = dict(status='connection-probe-refused', phase='connect', code='28P01')
        self.assertEqual(M.probe_result(json.dumps(v).encode(), 1), v)
        with self.assertRaises(ValueError): M.probe_result(json.dumps(v).encode(), 0)

    def test_invalid_or_additional_output_is_rejected(self):
        for v in [dict(status='connection-probe-refused', phase='connect', code='PASSWORD_SECRET'),
                  dict(status='connection-probe-refused', phase='connect', code='28P01', message='secret'),
                  dict(status='connection-probe-passed', readOnly=True, identityMatched=False)]:
            with self.subTest(v=v), self.assertRaises(ValueError):
                M.probe_result(json.dumps(v).encode(), 1 if 'code' in v else 0)
        with self.assertRaises(ValueError): M.probe_result(b'{}'*3000, 1)

    def run_probe(self, output, rc=0, timeout=False, cleanup_failure=False):
        password=bytearray(b'1'*64);events=[]
        E=types.SimpleNamespace(database_password=lambda C:password,DB_NAME='test',D=types.SimpleNamespace(IMAGE='test-image'))
        def original(*args, **kw): events.append('ordinary-command');return b'not-overridden'
        C=types.SimpleNamespace(command=original, ENV={})
        def transient(args, image, frame, **kw):
            events.append('probe');self.assertNotIn('1'*64, ' '.join(args))
            self.assertEqual(json.loads(frame)['password'], '1'*64)
            self.assertIn('--network=container:db', args)
            try:
                C.command(['/usr/bin/docker','--config','test','--host','unix://test',*args],frame,kw['timeout'],kw['limit'])
            finally:
                events.append('cleanup')
                self.assertEqual(C.command(['/usr/bin/docker','--config','test','--host','unix://test','container','ls']),b'not-overridden')
                if cleanup_failure:raise RuntimeError('CLEANUP_FAILED')
        C.transient=transient
        def child(*args,**kw):
            if timeout:raise subprocess.TimeoutExpired(args[0],30)
            return types.SimpleNamespace(stdout=json.dumps(output).encode(),stderr=b'private diagnostic must be discarded',returncode=rc)
        with patch.object(M.subprocess,'run',child):
            try: result=M.connect_probe(C,E,'db')
            finally:
                self.assertIs(C.command,original);self.assertEqual(password,bytearray(64))
                self.assertEqual(events, ['probe','cleanup','ordinary-command'])
        return result

    def test_probe_returns_readonly_identity_proof_and_clears_secret(self):
        v=dict(status='connection-probe-passed', readOnly=True, identityMatched=True)
        self.assertEqual(self.run_probe(v),v)

    def test_nonzero_probe_result_and_cleanup_are_both_preserved(self):
        v=dict(status='connection-probe-refused',phase='connect',code='28P01')
        self.assertEqual(self.run_probe(v,rc=1),v)

    def test_timeout_is_incomplete_and_never_retries(self):
        self.assertEqual(self.run_probe({},timeout=True),dict(status='connection-probe-incomplete',code='TRANSPORT_TIMEOUT'))

    def test_cleanup_failure_is_never_reported_as_finished(self):
        with self.assertRaisesRegex(RuntimeError,'CLEANUP_FAILED'):
            self.run_probe(dict(status='connection-probe-passed',readOnly=True,identityMatched=True),cleanup_failure=True)


if __name__=='__main__':unittest.main()
