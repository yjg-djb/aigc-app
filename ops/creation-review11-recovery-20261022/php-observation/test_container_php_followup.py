import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('followup', HERE / 'container-php-followup.py')
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class FollowupTests(unittest.TestCase):
    def tree(self, root):
        for pid, comm in ((1, 'systemd'), (20, 'postgres'), (21, 'php-fpm8.3'), (30, 'redis')):
            folder = root / str(pid)
            folder.mkdir()
            (folder / 'comm').write_text(comm + '\n')

    def test_first_top_format_never_requests_arguments(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            root = Path(tmp)
            self.tree(root)
            calls = []
            def runner(args):
                calls.append(args)
                return 'PID\n20\n21\n'
            result = MODULE.process_names('a' * 64, 20, '', root, runner)
            self.assertEqual(calls, [['top', 'a' * 64, '-eo', 'pid']])
            self.assertEqual(result['phpCommNames'], ['php-fpm8.3'])
            self.assertTrue(result['complete'])

    def test_second_top_format(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            root = Path(tmp)
            self.tree(root)
            def runner(args):
                if '-eo' in args:
                    raise ValueError()
                return 'PID\n20\n'
            result = MODULE.process_names('a' * 64, 20, '', root, runner)
            self.assertEqual(result['dockerTopAttempts'], ['pid-format-unavailable'])
            self.assertEqual(result['commNames'], ['postgres'])

    def test_namespace_fallback_does_not_include_other_container(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            root = Path(tmp)
            self.tree(root)
            def runner(args):
                raise ValueError()
            def readlink(path):
                pid = Path(path).parts[-3]
                return 'pid:[container]' if pid in ('20', '21') else 'pid:[other]'
            with patch.object(MODULE.os, 'readlink', side_effect=readlink):
                result = MODULE.process_names('a' * 64, 20, '', root, runner)
            self.assertEqual(result['commNames'], ['php-fpm8.3', 'postgres'])
            self.assertEqual(result['source'], 'host-proc-same-pid-namespace')

    def test_shared_namespace_refused_without_top(self):
        result = MODULE.process_names('a' * 64, 20, 'host', runner=lambda args: (_ for _ in ()).throw(ValueError()))
        self.assertFalse(result['complete'])
        self.assertEqual(result['reason'], 'shared-pid-namespace')

    def test_host_namespace_not_misattributed(self):
        with patch.object(MODULE.os, 'readlink', return_value='pid:[same]'):
            result = MODULE.process_names('a' * 64, 20, '', runner=lambda args: (_ for _ in ()).throw(ValueError()))
        self.assertEqual(result['reason'], 'host-pid-namespace')

    def test_invalid_default_top_output_not_leaked(self):
        secret = 'sensitive_argument_must_not_be_returned'
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            root = Path(tmp)
            self.tree(root)
            result = MODULE.process_names('a' * 64, 20, 'host', root,
                lambda args: 'UID PID CMD\nroot 20 ' + secret)
        self.assertNotIn(secret, repr(result))
        self.assertFalse(result['complete'])

    def test_vanished_comm_not_complete(self):
        with tempfile.TemporaryDirectory(dir=HERE) as tmp:
            result = MODULE.process_names('a' * 64, 20, '', Path(tmp), lambda args: 'PID\n20\n')
        self.assertEqual(result['vanished'], 1)
        self.assertFalse(result['complete'])

    def test_dpkg_returns_php_metadata_only(self):
        raw = b'Package: php8.3-fpm\nVersion: 8.3.6-0ubuntu1\nStatus: install ok installed\nDescription: secret\n\nPackage: postgres\nVersion: 16\n\nPackage: php-common\nVersion: 2:93\nStatus: deinstall ok config-files\n'
        result = MODULE.package_rows(raw, 'dpkg')
        self.assertEqual(len(result), 2)
        self.assertTrue(result[0]['installed'])
        self.assertFalse(result[1]['installed'])
        self.assertNotIn('secret', repr(result))
        self.assertNotIn('postgres', repr(result))

    def test_apk_returns_php_metadata_only(self):
        raw = b'P:php83\nV:8.3.28-r0\nT:secret\n\nP:busybox\nV:1.0\n'
        self.assertEqual(MODULE.package_rows(raw, 'apk'), [{'name': 'php83', 'version': '8.3.28-r0', 'installed': True}])

    def test_invalid_package_metadata_not_printed(self):
        self.assertEqual(MODULE.package_rows(b'P:php83\nV:secret with spaces\n', 'apk'), [])


if __name__ == '__main__':
    unittest.main()
