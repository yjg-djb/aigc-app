"""Read-only probe guards: no Docker/process call on a wrong host; exact baseline hashes required."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('cover_probe', Path(__file__).with_name('host-preflight.py'))
P = importlib.util.module_from_spec(spec)
spec.loader.exec_module(P)


class ProbeTests(unittest.TestCase):
    def test_wrong_host_refuses_before_read_or_process(self):
        with patch.object(P.sys, 'platform', 'linux'), patch.object(P.os, 'geteuid', return_value=0, create=True), \
                patch.object(P.socket, 'gethostname', return_value='some-other-host'), patch.object(P, 'run') as run, \
                patch.object(P, 'read') as read:
            with self.assertRaisesRegex(ValueError, '^PREFLIGHT_WRONG_HOST$'): P.main()
            run.assert_not_called()
            read.assert_not_called()

    def test_unprivileged_refuses_before_read_or_process(self):
        with patch.object(P.sys, 'platform', 'linux'), patch.object(P.os, 'geteuid', return_value=1000, create=True), \
                patch.object(P, 'run') as run, patch.object(P, 'read') as read:
            with self.assertRaisesRegex(ValueError, '^PREFLIGHT_WRONG_HOST$'): P.main()
            run.assert_not_called()
            read.assert_not_called()

    def test_all_baseline_fields_and_file_hashes_are_required(self):
        fields = {'manifestSha256': 'manifest', 'templateSha256': 'template', 'apiImage': 'api', 'agentImage': 'agent',
                  'schema': '0148', 'sourceFiles': {'bootstrap': 'hash'}}
        with patch.object(P, 'EXPECTED', fields):
            self.assertTrue(P.pins_match(dict(fields)))
            for key in fields:
                with self.subTest(key=key):
                    bad = dict(fields); bad[key] = 'different'
                    self.assertFalse(P.pins_match(bad))
                    missing = dict(fields); del missing[key]
                    self.assertFalse(P.pins_match(missing))

    def test_failed_process_does_not_expose_stderr(self):
        with patch.object(P.subprocess, 'run', return_value=type('R', (), {'returncode': 1, 'stderr': b'secret'})()):
            with self.assertRaisesRegex(ValueError, '^PREFLIGHT_COMMAND_FAILED$'): P.run(['/usr/bin/docker', 'inspect'])


if __name__ == '__main__': unittest.main()
