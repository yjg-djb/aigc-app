"""Exercise the actual bounded pipe reader in local Linux, using synthetic Python children.

No Docker socket is exposed inside the test. No host directories are mounted.
The outer controller uses only the explicitly selected local Docker daemon.
"""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import types
import unittest
from unittest.mock import patch

DOCKER = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
CONTEXT = 'desktop-linux'
IMAGE = 'sha256:a6e34c598f2467ed0e9a8d349809fcd8b5c603269512df273a0bb1784edc11b1'
SECRET = 'SYNTHETIC_STDERR_MUST_NOT_ESCAPE'


def run_linux(source):
    if sys.platform != 'linux':
        raise RuntimeError('LOCAL_LINUX_REQUIRED')
    module = types.ModuleType('actual_linux_pipe_subject')
    module.__file__ = '/synthetic-tests/host-image-audit.py'
    exec(compile(source, module.__file__, 'exec'), module.__dict__)
    child_processes = []
    real_popen = module.subprocess.Popen

    def spawn(*args, **kwargs):
        process = real_popen(*args, **kwargs)
        child_processes.append(process)
        return process

    def perform(code):
        # Test-only injection is the existing pure command-construction seam.
        # The actual production run_readonly, selector, os.read and limits run unchanged.
        expected = [sys.executable, '-I', '-B', '-c', code]
        def arguments(kind, target=None):
            if kind != 'version' or target is not None:
                raise AssertionError('SYNTHETIC_CHILD_SCOPE')
            return expected
        with patch.object(module, 'command_args', arguments), patch.object(module.subprocess, 'Popen', spawn):
            return module.run_readonly('version')

    class LinuxPipeTests(unittest.TestCase):
        def test_normal_stream_and_successful_stderr_are_redacted(self):
            raw = perform("import sys;sys.stderr.write(" + repr(SECRET) + ");sys.stdout.write('{\\\"ok\\\":true}\\n')")
            self.assertEqual(json.loads(raw), {'ok': True})
            self.assertNotIn(SECRET.encode(), raw)
            self.assertEqual(child_processes[-1].poll(), 0)

        def test_over_one_megabyte_is_refused_and_child_reaped(self):
            with self.assertRaisesRegex(module.Refused, '^AUDIT_COMMAND_SIZE$'):
                perform("import sys,time;sys.stdout.buffer.write(b'x'*1000001);sys.stdout.flush();time.sleep(60)")
            self.assertIsNotNone(child_processes[-1].poll())

        def test_nonzero_command_does_not_leak_stderr(self):
            with self.assertRaises(module.Refused) as caught:
                perform("import sys;sys.stderr.write(" + repr(SECRET) + ");sys.exit(9)")
            self.assertEqual(str(caught.exception), 'AUDIT_COMMAND_FAILED')
            self.assertNotIn(SECRET, str(caught.exception))
            self.assertEqual(child_processes[-1].poll(), 9)

        def test_actual_timeout_kills_and_reaps_child(self):
            import time
            started = time.monotonic()
            with self.assertRaisesRegex(module.Refused, '^AUDIT_COMMAND_TIMEOUT$'):
                perform('import time;time.sleep(60)')
            self.assertGreaterEqual(time.monotonic()-started, 19)
            self.assertLess(time.monotonic()-started, 30)
            self.assertIsNotNone(child_processes[-1].poll())

        def test_actual_fixed_proc_and_statvfs_resources_are_not_capacity_approval(self):
            value = module.read_resources()
            self.assertGreater(value['memory']['totalBytes'], 0)
            self.assertGreater(value['archiveFilesystem']['totalBytes'], 0)
            self.assertEqual(value['archiveFilesystem']['path'], '/var/lib')
            self.assertFalse(value['archivePeakCapacityVerified'])
            self.assertTrue(value['imageSizeIsNotPeakWorkspaceEstimate'])

    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(LinuxPipeTests))
    alive = [p.pid for p in child_processes if p.poll() is None]
    report = dict(status='actual-local-linux-pipe-tests-passed' if result.wasSuccessful() and not alive else 'actual-local-linux-pipe-tests-failed',
        testsRun=result.testsRun, failures=len(result.failures), errors=len(result.errors), skipped=len(result.skipped),
        childrenSpawned=len(child_processes), childrenRemaining=len(alive), productionReaderUnmodified=True,
        injectedCommands='fixed synthetic Python child processes only', inputModuleSha256=hashlib.sha256(source).hexdigest(),
        serverChanged=False, archiveSaved=False, imageBuilt=False, paidCalls=0)
    print(json.dumps(report, sort_keys=True), flush=True)
    return 0 if result.wasSuccessful() and not alive else 1


def main():
    if sys.platform != 'win32':
        raise RuntimeError('LOCAL_WINDOWS_CONTROLLER_REQUIRED')
    env = os.environ.copy()
    for key in ('DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'BUILDX_BUILDER', 'BUILDKIT_HOST'):
        env.pop(key, None)
    context = subprocess.run([DOCKER, 'context', 'inspect', CONTEXT], env=env, capture_output=True, timeout=30)
    if context.returncode or json.loads(context.stdout)[0]['Endpoints']['docker']['Host'] != 'npipe:////./pipe/dockerDesktopLinuxEngine':
        raise RuntimeError('LOCAL_DOCKER_CONTEXT_REQUIRED')
    source = Path(__file__).with_name('host-image-audit.py').read_bytes()
    tests = Path(__file__).read_bytes()
    program = ("import base64,sys\nnamespace={'__name__':'synthetic_pipe_test_library'}\nexec(compile(base64.b64decode(" + repr(base64.b64encode(tests).decode()) + "),'/synthetic-tests/test_host_image_audit_linux.py','exec'),namespace)\nsys.exit(namespace['run_linux'](base64.b64decode(" + repr(base64.b64encode(source).decode()) + ")))\n").encode()
    command = [DOCKER, '--context', CONTEXT, 'run', '--rm', '--pull=never', '--network=none', '--read-only',
        '--user=1000:1000', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=64', '--memory=128m',
        '--label', 'io.ido.host-image-audit.linux-test=20261114-v1', '-i', '--entrypoint=python', IMAGE, '-I', '-B', '-']
    result = subprocess.run(command, input=program, env=env, capture_output=True, timeout=90)
    sys.stdout.buffer.write(result.stdout)
    sys.stderr.buffer.write(result.stderr)
    remaining = subprocess.run([DOCKER, '--context', CONTEXT, 'ps', '-aq', '--filter',
        'label=io.ido.host-image-audit.linux-test=20261114-v1'], env=env, capture_output=True, timeout=30)
    if remaining.returncode or remaining.stdout.strip():
        raise RuntimeError('LOCAL_TEST_CONTAINER_REMAINS')
    return result.returncode


if __name__ == '__main__':
    sys.exit(main())
