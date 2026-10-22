"""Linux filesystem/replay tests; systemd calls are simulated, never host dispatch."""
import base64
import gzip
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    sys.modules[name] = value
    spec.loader.exec_module(value)
    return value


E = module('recovery_export', HERE / 'prepare-previous-recovery.py')


class Delivery(unittest.TestCase):
    def test_export_is_bound_to_exact_sources_and_commit(self):
        files, manifest = E.assemble('a' * 40, lambda c, p: (HERE / Path(p).name).read_bytes())
        archive = json.loads(gzip.decompress(files[E.FILENAME]))
        run = base64.b64decode(archive['run.py'])
        pack = E.literal(run, 'PACK')
        self.assertEqual(pack['toolCommit'], 'a' * 40)
        self.assertEqual(base64.b64decode(pack['files']['previous-runtime-recovery.py']['data']), (HERE / 'recover-previous.py').read_bytes())
        self.assertEqual(E.pin(run), manifest['run'])
        self.assertEqual(E.pin(base64.b64decode(archive['launcher.py'])), manifest['launcher'])
        for name in ('05-recover-previous.txt', '06-recovery-status.txt'):
            body = files[name].decode().split('\n', 1)[1].rsplit('\n', 2)[0]
            compile(body, name, 'exec')
        second, _ = E.assemble('a' * 40, lambda c, p: (HERE / Path(p).name).read_bytes())
        self.assertEqual(files[E.FILENAME], second[E.FILENAME])


@unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0, 'real root POSIX semantics required')
class Launcher(unittest.TestCase):
    def setUp(self):
        os.umask(0o077)
        self.home = Path('/test-work') / self._testMethodName
        self.home.mkdir(mode=0o700)
        self.addCleanup(lambda: shutil.rmtree(self.home))
        self.L = module('launcher_' + self._testMethodName, HERE / 'recovery-launcher-template.py')
        self.run = b"import json\nprint(json.dumps({'status':'previous-runtime-restored','oldRuntimeReopened':True,'rolloutReady':False}))\nraise SystemExit(0)\n"
        self.original = self.home / 'original.py'
        self.original.write_bytes(b'original')
        self.original.chmod(0o400)
        self.L.SPEC = {'root': str(self.home / 'sealed'), 'run': E.pin(self.run), 'unit': 'test-recovery',
            'toolCommit': 'a' * 40, 'original': {**E.pin(b'original'), 'path': str(self.original)}}
        self.launcher = E.seal((HERE / 'recovery-launcher-template.py').read_bytes(), 'SPEC', self.L.SPEC)
        self.root = Path(self.L.SPEC['root'])
        self.calls = []
        self.worker_present = False
        self.L.target = lambda: None  # Only hostname is substituted; real read/write/fsync/nofollow remain.
        self.L.command = self.command

    def command(self, args):
        self.calls.append(args)
        if args[0] == '/usr/bin/systemd-run':
            self.worker_present = True
            return 0, b''
        if 'test-recovery.service' in args and not self.worker_present:
            return 4, b'LoadState=not-found\nActiveState=inactive\nSubState=dead\nMainPID=0\nControlPID=0\n'
        return 0, b'LoadState=loaded\nActiveState=active\nSubState=exited\nResult=success\nExecMainStatus=0\nMainPID=0\nControlPID=0\n'

    def launch(self):
        return self.L.start(self.run, self.launcher)

    def dispatches(self):
        return [c for c in self.calls if c[0] == '/usr/bin/systemd-run']

    def test_once_only_start_survives_repeated_command(self):
        self.launch()
        with self.assertRaises(Exception):
            self.launch()
        self.assertEqual(len(self.dispatches()), 1)
        self.assertEqual((self.root / 'dispatch-claim.json').stat().st_mode & 0o777, 0o400)

    def test_dispatch_timeout_keeps_claim_and_prevents_retry(self):
        real = self.command
        def uncertain(args):
            result = real(args)
            if args[0] == '/usr/bin/systemd-run':
                raise subprocess.TimeoutExpired(args, 30)
            return result
        self.L.command = uncertain
        with self.assertRaises(subprocess.TimeoutExpired):
            self.launch()
        self.worker_present = False
        with self.assertRaises(FileExistsError):
            self.launch()
        self.assertEqual(len(self.dispatches()), 1)
        self.assertTrue((self.root / 'dispatch-claim.json').exists())

    def test_corrupt_entry_never_dispatches(self):
        with self.assertRaises(Exception):
            self.L.start(self.run + b' ', self.launcher)
        self.assertEqual(self.dispatches(), [])

    def test_changed_original_never_dispatches(self):
        self.original.write_bytes(b'different')
        with self.assertRaises(Exception):
            self.launch()
        self.assertEqual(self.dispatches(), [])

    def test_worker_claim_prevents_reexecution(self):
        self.launch()
        with patch('sys.argv', ['unused']):
            self.assertEqual(self.L.worker(E.sha(self.launcher)), 0)
        with self.assertRaises(FileExistsError):
            self.L.worker(E.sha(self.launcher))
        self.assertEqual(json.loads((self.root / 'receipt.json').read_bytes())['returnCode'], 0)

    def test_worker_changed_code_fails_after_consuming_once(self):
        self.launch()
        (self.root / 'run.py').write_bytes(b'raise SystemExit(0)')
        with self.assertRaises(Exception):
            self.L.worker(E.sha(self.launcher))
        self.assertTrue((self.root / 'entry-claim.json').exists())
        self.assertFalse((self.root / 'receipt.json').exists())

    def test_status_is_readonly_and_filters_arbitrary_output(self):
        self.launch()
        (self.root / 'recovery.log').write_text('do not print SECRET\n' + json.dumps({
            'status': 'recovery-required', 'failedPhase': 'recovery-database-identities', 'secret': 'SECRET',
            'containment': {'status': 'closed-stopped-recovery-required', 'writersCurrentlyStoppedVerified': True,
                            'arbitrary': 'SECRET'}}) + '\n')
        before = {p.name: E.sha(p.read_bytes()) for p in self.root.iterdir()}
        result = self.L.status(self.launcher)
        self.assertNotIn('SECRET', json.dumps(result))
        self.assertEqual(result['publicLogTail'][0]['failedPhase'], 'recovery-database-identities')
        self.assertEqual(before, {p.name: E.sha(p.read_bytes()) for p in self.root.iterdir()})
        self.assertEqual(len(self.dispatches()), 1)

    def test_status_rejects_unbound_receipt(self):
        self.launch()
        self.L.write(self.root / 'receipt.json', b'{"status":"previous-recovery-action-completed","returnCode":0}')
        with self.assertRaises(Exception):
            self.L.status(self.launcher)

    def test_symlink_original_refused(self):
        self.original.unlink()
        target = self.home / 'target'
        target.write_bytes(b'original')
        target.chmod(0o400)
        self.original.symlink_to(target)
        with self.assertRaises(OSError):
            self.launch()
        self.assertEqual(self.dispatches(), [])

    def test_hardlinked_original_refused(self):
        os.link(self.original, self.home / 'second')
        with self.assertRaises(Exception):
            self.launch()
        self.assertEqual(self.dispatches(), [])

    def test_group_writable_parent_refused(self):
        self.home.chmod(0o770)
        with self.assertRaises(Exception):
            self.launch()
        self.assertEqual(self.dispatches(), [])

    def test_live_original_worker_refused(self):
        real = self.command
        def running(args):
            code, raw = real(args)
            if 'ido-review11-switch-6bec579a3f0e.service' in args:
                raw = raw.replace(b'MainPID=0', b'MainPID=123')
            return code, raw
        self.L.command = running
        with self.assertRaises(Exception):
            self.launch()
        self.assertEqual(self.dispatches(), [])


if __name__ == '__main__':
    unittest.main(verbosity=2)
