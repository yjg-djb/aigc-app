"""Real Linux filesystem tests in disposable fixed-path tmpfs; synthetic NSS UID."""
import contextlib
import errno
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import socket
import stat
import subprocess
import sys
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('metadata_subject', HERE / 'lifecycle-file-metadata.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
STATE = Path(M.SPECS['ownerState'][0])
PROGRESS = Path(M.SPECS['deploymentProgress'][0])
FIXTURE_NAMES = {'ido-mobile-candidate-v1', 'ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867',
                 'state-original', 'state-replacement', 'unrelated-metadata-test'}
SECRET = 'SYNTHETIC_FILE_CONTENT_MUST_NEVER_BE_READ'
AUDIT = {'active': False, 'opens': [], 'violations': []}


def audit_hook(event, args):
    if not AUDIT['active']:
        return
    if event == 'open':
        flags = args[2]
        if type(flags) is not int or not flags & os.O_PATH or flags & (os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_RDWR):
            AUDIT['violations'].append(event)
            raise AssertionError('DIAGNOSTIC_OPENED_CONTENT_OR_WROTE')
        AUDIT['opens'].append(flags)
    if event in ('os.remove', 'os.rmdir', 'os.mkdir', 'os.rename', 'os.chmod', 'os.chown',
                 'os.link', 'os.symlink', 'os.truncate', 'subprocess.Popen', 'socket.__new__'):
        AUDIT['violations'].append(event)
        raise AssertionError('DIAGNOSTIC_MUTATION_OR_EXTERNAL_CALL')


sys.addaudithook(audit_hook)


def clear_fixture():
    # Only disposable /var/lib tmpfs entries named by this test are removed.
    for name in FIXTURE_NAMES:
        path = Path('/var/lib') / name
        if path.parent != Path('/var/lib') or path.name not in FIXTURE_NAMES:
            raise RuntimeError('FIXTURE_CLEANUP_SCOPE')
        if path.is_symlink() or path.exists() and not path.is_dir():
            path.unlink()
        elif path.is_dir():
            shutil.rmtree(path)
    os.chown('/var/lib', 0, 0)
    os.chmod('/var/lib', 0o755)


def create_file(path, uid, size=None):
    path.write_bytes(SECRET.encode())
    if size is not None:
        with path.open('r+b') as stream:
            stream.truncate(size)
    os.chown(path, uid, 1234)  # GID is observed, never an extra reader requirement.
    os.chmod(path, 0o600)


def initialize():
    clear_fixture()
    for path, uid in ((STATE, 1000), (PROGRESS, 0)):
        path.parent.mkdir(mode=0o700)
        os.chown(path.parent, uid, 1234)
        create_file(path, uid)


def collect():
    with patch.object(M, 'owner_uid', return_value=1000):
        return M.collect()


def leaf(report, role='ownerState'):
    return report['paths'][role]['nodes'][-1]


class RealFilesystemTests(unittest.TestCase):
    def setUp(self):
        initialize()

    def tearDown(self):
        AUDIT['active'] = False
        clear_fixture()

    def test_real_linux_fixed_host_root_and_exact_two_paths(self):
        self.assertEqual(sys.platform, 'linux')
        self.assertEqual((os.geteuid(), os.getegid(), socket.gethostname()), (0, 0, M.HOST))
        report = collect()
        self.assertEqual(report['status'], 'metadata-observed')
        self.assertEqual(set(report['paths']), {'ownerState', 'deploymentProgress'})
        for role, path in (('ownerState', STATE), ('deploymentProgress', PROGRESS)):
            chain = report['paths'][role]
            self.assertEqual(chain['path'], str(path))
            self.assertEqual(len(chain['nodes']), 5)
            self.assertTrue(chain['oldObserverMetadataCompatible'])
            self.assertTrue(chain['metadataStable'])
            self.assertFalse(chain['directoryEntriesContinuouslyStable'])
            self.assertEqual(chain['issues'], [])
            self.assertEqual(leaf(report, role)['metadata']['gid'], 1234)
        self.assertEqual(report['paths']['ownerState']['expected']['oldObserverLimit'], 16384)
        expected = report['paths']['deploymentProgress']['expected']
        self.assertEqual((expected['oldObserverLimit'], expected['originalWriterReadLimit']), (65536, 4194304))
        for key in ('contentsRead', 'credentialFilesRead', 'authorityAuthenticated', 'writerQuiescenceVerified',
                    'continuouslyProtected', 'crossPathAtomic', 'lockAcquired', 'servicesChanged',
                    'permissionsChanged', 'deploymentReady', 'buildReady'):
            self.assertIs(report[key], False)
        self.assertNotIn(SECRET, json.dumps(report))

    def test_each_target_0644_reports_exact_mode_without_hiding_other_chain(self):
        for role, path in (('ownerState', STATE), ('deploymentProgress', PROGRESS)):
            with self.subTest(role=role):
                os.chmod(path, 0o644)
                report = collect()
                row = leaf(report, role)
                self.assertEqual(row['metadata']['mode'], '0644')
                self.assertFalse(row['checks']['mode0600'])
                self.assertTrue(row['checks']['isRegularFile'])
                other = 'deploymentProgress' if role == 'ownerState' else 'ownerState'
                self.assertTrue(report['paths'][other]['oldObserverMetadataCompatible'])
                self.assertTrue(report['paths'][role]['metadataStable'])
                os.chmod(path, 0o600)

    def test_wrong_uid_is_reported_for_each_target_gid_is_not_a_constraint(self):
        for role, path, wanted in (('ownerState', STATE, 1000), ('deploymentProgress', PROGRESS, 0)):
            with self.subTest(role=role):
                os.chown(path, 123, 4321)
                report = collect()
                self.assertFalse(leaf(report, role)['checks']['ownerUidMatches'])
                self.assertEqual(leaf(report, role)['metadata']['gid'], 4321)
                os.chown(path, wanted, 4321)
                self.assertTrue(collect()['paths'][role]['oldObserverMetadataCompatible'])

    def test_private_directory_mode_mismatch_still_observes_leaf(self):
        os.chmod(STATE.parent, 0o755)
        report = collect()
        chain = report['paths']['ownerState']
        self.assertFalse(chain['nodes'][-2]['checks']['privateMode0700'])
        self.assertTrue(chain['pathWalkComplete'])
        self.assertEqual(leaf(report)['metadata']['mode'], '0600')

    def test_unsafe_ancestor_mode_or_uid_does_not_hide_fixed_descendants(self):
        for change, predicate in ((lambda: os.chmod('/var/lib', 0o777), 'notGroupOrOtherWritable'),
                                  (lambda: os.chown('/var/lib', 123, 0), 'ownerUidAllowed')):
            with self.subTest(predicate=predicate):
                change()
                report = collect()
                for chain in report['paths'].values():
                    self.assertFalse(chain['nodes'][2]['checks'][predicate])
                    self.assertTrue(chain['pathWalkComplete'])
                    self.assertFalse(chain['oldObserverMetadataCompatible'])
                os.chown('/var/lib', 0, 0)
                os.chmod('/var/lib', 0o755)

    def test_hardlinked_leaf_is_reported_not_read(self):
        os.link(STATE, STATE.parent / 'alias')
        report = collect()
        self.assertEqual(leaf(report)['metadata']['nlink'], 2)
        self.assertFalse(leaf(report)['checks']['linkCountOne'])

    def test_size_limits_distinguish_observer_and_original_writer(self):
        for role, path, uid, size, old_ok, writer_ok in (
                ('ownerState', STATE, 1000, 0, False, None),
                ('ownerState', STATE, 1000, 16384, True, None),
                ('ownerState', STATE, 1000, 16385, False, None),
                ('deploymentProgress', PROGRESS, 0, 65536, True, True),
                ('deploymentProgress', PROGRESS, 0, 65537, False, True),
                ('deploymentProgress', PROGRESS, 0, 4194304, False, True),
                ('deploymentProgress', PROGRESS, 0, 4194305, False, False)):
            with self.subTest(role=role, size=size):
                create_file(path, uid, size)
                row = leaf(collect(), role)
                self.assertEqual(row['metadata']['size'], size)
                self.assertIs(row['checks']['sizeWithinOldObserverLimit'], old_ok)
                if writer_ok is not None:
                    self.assertIs(row['checks']['sizeWithinOriginalWriterReadLimit'], writer_ok)

    def test_symlink_leaf_is_not_followed_or_link_target_disclosed(self):
        target = STATE.parent / SECRET
        STATE.rename(target)
        STATE.symlink_to(target)
        with patch.object(M.os, 'readlink', side_effect=AssertionError('LINK_TARGET_READ')):
            report = collect()
        self.assertEqual(leaf(report)['metadata']['type'], 'symlink')
        self.assertFalse(leaf(report)['checks']['isRegularFile'])
        self.assertNotIn(SECRET, json.dumps(report))
        self.assertTrue(report['paths']['ownerState']['pathWalkComplete'])

    def test_fifo_and_directory_leaf_are_metadata_only_without_blocking(self):
        STATE.unlink()
        os.mkfifo(STATE, 0o600)
        self.assertEqual(leaf(collect())['metadata']['type'], 'fifo')
        STATE.unlink()
        STATE.mkdir(mode=0o600)
        self.assertEqual(leaf(collect())['metadata']['type'], 'directory')

    def test_symlink_or_nondirectory_ancestor_stops_only_its_chain(self):
        original = Path('/var/lib/state-original')
        STATE.parent.rename(original)
        STATE.parent.symlink_to(original)
        report = collect()
        chain = report['paths']['ownerState']
        self.assertEqual(chain['nodes'][-1]['metadata']['type'], 'symlink')
        self.assertTrue(chain['descendantsUnobserved'])
        self.assertFalse(chain['pathWalkComplete'])
        self.assertTrue(report['paths']['deploymentProgress']['oldObserverMetadataCompatible'])
        STATE.parent.unlink()
        STATE.parent.write_bytes(b'x')
        self.assertEqual(collect()['paths']['ownerState']['nodes'][-1]['metadata']['type'], 'regular')

    def test_missing_leaf_and_missing_ancestor_are_distinct_fixed_paths(self):
        STATE.unlink()
        report = collect()
        self.assertEqual(leaf(report)['path'], str(STATE))
        self.assertEqual(report['paths']['ownerState']['issues'][-1]['code'], 'METADATA_PATH_MISSING')
        STATE.parent.rmdir()
        report = collect()
        self.assertEqual(leaf(report)['path'], str(STATE.parent))
        self.assertTrue(report['paths']['deploymentProgress']['oldObserverMetadataCompatible'])

    def test_leaf_replacement_is_detected_by_held_fd_and_parent_name(self):
        replacement = STATE.parent / 'replacement'
        create_file(replacement, 1000)
        original_stat = os.stat
        calls = 0
        def stat_with_replacement(path, *args, **kwargs):
            nonlocal calls
            if path == STATE.name:
                calls += 1
                if calls == 2:
                    os.replace(replacement, STATE)
            return original_stat(path, *args, **kwargs)
        with patch.object(M.os, 'stat', side_effect=stat_with_replacement):
            report = collect()
        chain = report['paths']['ownerState']
        self.assertFalse(chain['metadataStable'])
        self.assertFalse(leaf(report)['identityStable'])
        self.assertIn('METADATA_SNAPSHOT_CHANGED', [row['code'] for row in chain['issues']])

    def test_directory_inode_replacement_is_detected(self):
        replacement = Path('/var/lib/state-replacement')
        replacement.mkdir(mode=0o700)
        os.chown(replacement, 1000, 1234)
        create_file(replacement / STATE.name, 1000)
        original_stat = os.stat
        calls = 0
        def stat_with_replacement(path, *args, **kwargs):
            nonlocal calls
            if path == STATE.parent.name:
                calls += 1
                if calls == 2:
                    os.rename(STATE.parent, '/var/lib/state-original')
                    os.rename(replacement, STATE.parent)
            return original_stat(path, *args, **kwargs)
        with patch.object(M.os, 'stat', side_effect=stat_with_replacement):
            report = collect()
        chain = report['paths']['ownerState']
        self.assertFalse(chain['metadataStable'])
        self.assertFalse(chain['nodes'][-2]['identityStable'])

    def test_unrelated_directory_child_activity_is_not_path_replacement(self):
        original_stat = os.stat
        calls = 0
        def stat_with_unrelated_activity(path, *args, **kwargs):
            nonlocal calls
            if path == 'lib':
                calls += 1
                if calls == 2:
                    Path('/var/lib/unrelated-metadata-test').mkdir()
            return original_stat(path, *args, **kwargs)
        with patch.object(M.os, 'stat', side_effect=stat_with_unrelated_activity):
            report = collect()
        self.assertEqual(report['status'], 'metadata-observed')
        self.assertFalse(report['paths']['ownerState']['directoryEntriesContinuouslyStable'])

    def test_fixed_io_errors_and_unknown_owner_do_not_leak_diagnostics(self):
        original_stat = os.stat
        def refused(path, *args, **kwargs):
            if path == STATE.name:
                raise PermissionError(errno.EACCES, SECRET)
            return original_stat(path, *args, **kwargs)
        with patch.object(M.os, 'stat', side_effect=refused):
            report = collect()
        self.assertNotIn(SECRET, json.dumps(report))
        self.assertEqual(report['paths']['ownerState']['issues'][-1]['code'], 'METADATA_ACCESS_REFUSED')
        self.assertTrue(report['paths']['deploymentProgress']['oldObserverMetadataCompatible'])
        with patch.object(M, 'owner_uid', side_effect=KeyError(SECRET)):
            report = M.collect()
        self.assertIsNone(report['paths']['ownerState']['expected']['ownerUid'])
        self.assertFalse(leaf(report)['checks']['ownerUidKnown'])
        self.assertTrue(report['paths']['deploymentProgress']['oldObserverMetadataCompatible'])

    def test_audit_hook_proves_only_opath_opens_no_content_or_mutation(self):
        before = {str(p): p.stat() for p in (STATE, PROGRESS)}
        AUDIT['active'] = True
        try:
            report = collect()
        finally:
            AUDIT['active'] = False
        self.assertEqual(report['status'], 'metadata-observed')
        self.assertEqual(AUDIT['violations'], [])
        self.assertTrue(AUDIT['opens'])
        self.assertTrue(all(flags & os.O_PATH and flags & os.O_NOFOLLOW for flags in AUDIT['opens']))
        for path in (STATE, PROGRESS):
            self.assertEqual(before[str(path)].st_atime_ns, path.stat().st_atime_ns)

    def test_all_held_descriptors_are_closed_on_success_and_refusal(self):
        count = len(os.listdir('/proc/self/fd'))
        for _ in range(12):
            collect()
        os.chmod(STATE, 0o644)
        for _ in range(12):
            collect()
        self.assertEqual(len(os.listdir('/proc/self/fd')), count)

    def test_scope_host_root_and_action_guards(self):
        with self.assertRaisesRegex(M.Refused, '^METADATA_PATH_SCOPE$'):
            M.inspect_chain('arbitrary', 0)
        for target, name, value in ((M.os, 'geteuid', 1000), (M.os, 'getegid', 1000),
                                    (M.socket, 'gethostname', 'wrong-host')):
            with patch.object(target, name, return_value=value):
                with self.assertRaisesRegex(M.Refused, '^METADATA_WRONG_HOST$'):
                    M.collect()
        with patch.object(M.sys, 'platform', 'win32'):
            with self.assertRaisesRegex(M.Refused, '^METADATA_LINUX_REQUIRED$'):
                M.collect()
        for args in ([], ['collect'], ['inspect', '--path', '/etc/passwd']):
            with patch.object(M.sys, 'argv', ['tool', *args]), contextlib.redirect_stdout(io.StringIO()) as stream:
                self.assertEqual(M.main(), 1)
                self.assertEqual(json.loads(stream.getvalue())['code'], 'METADATA_ARGUMENTS')

    def test_actual_cli_serializes_one_bounded_report_and_exit_status(self):
        program = "import importlib.util,sys;s=importlib.util.spec_from_file_location('t','/input/lifecycle-file-metadata.py');m=importlib.util.module_from_spec(s);s.loader.exec_module(m);m.owner_uid=lambda:1000;sys.argv=['tool','inspect'];sys.exit(m.main())"
        for mode, expected in ((0o600, 0), (0o644, 1)):
            os.chmod(STATE, mode)
            result = subprocess.run([sys.executable, '-I', '-B', '-c', program], capture_output=True, timeout=10)
            self.assertEqual(result.returncode, expected, result.stderr)
            self.assertEqual(result.stderr, b'')
            self.assertEqual(len(result.stdout.splitlines()), 1)
            self.assertLessEqual(len(result.stdout), M.OUTPUT_LIMIT)
            self.assertNotIn(SECRET.encode(), result.stdout)
            self.assertFalse(json.loads(result.stdout)['contentsRead'])


if __name__ == '__main__':
    M.host_guard()
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(RealFilesystemTests))
    print(json.dumps(dict(status='local-real-linux-metadata-tests-passed' if result.wasSuccessful() else 'local-real-linux-metadata-tests-failed',
                         testsRun=result.testsRun, failures=len(result.failures), errors=len(result.errors), skipped=len(result.skipped),
                         syntheticNssUid=1000, realFilesystem=True, fixedPathsInDisposableTmpfs=True,
                         moduleSha256=hashlib.sha256((HERE/'lifecycle-file-metadata.py').read_bytes()).hexdigest(),
                         auditHookViolations=len(AUDIT['violations']), onlyOPathOpensDuringAuditedCollect=True,
                         serverChanged=False, targetFileContentsRead=False)))
    sys.exit(0 if result.wasSuccessful() else 1)
