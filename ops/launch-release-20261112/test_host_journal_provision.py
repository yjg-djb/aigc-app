"""Disposable real-Linux filesystem tests; synthetic credentials never leave it.

Explicit cached desktop-linux image, network=none, readonly root, narrow source
mounts and tmpfs only. No SSH, host credential mount, image pull or server change.
"""
import base64
import contextlib
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys

HERE = Path(__file__).resolve().parent


def load():
    spec = importlib.util.spec_from_file_location('journal_provision_subject', HERE / 'host-journal-provision.py')
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


@contextlib.contextmanager
def patch(owner, name, value):
    previous = getattr(owner, name)
    setattr(owner, name, value)
    try:
        yield previous
    finally:
        setattr(owner, name, previous)


def linux_fixture():
    B = load()
    assert sys.platform == 'linux' and os.geteuid() == 0 and B.socket.gethostname() == B.HOST
    assert Path('/input/test_host_journal_provision.py').is_file()
    checks, rejected = [], []
    active = False
    events, forbidden_events = [], []
    marker = b'SYNTHETIC_PRIVATE_ERROR_MUST_NOT_ESCAPE'

    def audit(event, args):
        if not active:
            return
        if event in ('subprocess.Popen', 'os.system', 'os.posix_spawn', 'os.exec', 'socket.connect', 'socket.bind',
                     'os.remove', 'os.rmdir', 'os.rename', 'os.link', 'os.symlink'):
            forbidden_events.append(event)
            raise AssertionError('forbidden provision event: ' + event)
        if event == 'open' and isinstance(args[0], str) and Path(args[0]).name == 'key':
            flags = args[2]
            if flags & os.O_ACCMODE != os.O_WRONLY or not all(flags & flag for flag in (os.O_EXCL, os.O_CREAT, os.O_NOFOLLOW)):
                forbidden_events.append('key-read-or-nonexclusive-open')
                raise AssertionError('key open boundary')
            events.append('exclusive-key-write-open')
        if event in ('os.mkdir', 'os.chmod', 'os.chown'):
            events.append(event)
            path = args[0]
            if isinstance(path, int):
                actual = Path(os.readlink('/proc/self/fd/' + str(path)))
            else:
                parent = args[2] if event == 'os.mkdir' else args[-1]
                actual = Path(os.readlink('/proc/self/fd/' + str(parent))) / path if parent != -1 else Path(path)
            if not any(actual == root or actual.is_relative_to(root) for root in (B.KEY_TOP, B.JOURNAL_TOP)):
                forbidden_events.append('mutation-outside-fixed-roots')
                raise AssertionError('mutation boundary')
    sys.addaudithook(audit)

    def clean():
        assert not active
        for root in (B.KEY_TOP, B.JOURNAL_TOP):
            if root.is_symlink() or root.is_file():
                root.unlink()
            elif root.exists():
                shutil.rmtree(root)
        for path in (Path('/etc'), Path('/var'), Path('/var/lib')):
            os.chown(path, 0, 0)
            path.chmod(0o755)

    def execute(args=None):
        nonlocal active
        active = True
        try:
            result = B.execute(['provision'] if args is None else args)
        finally:
            active = False
        assert not forbidden_events, forbidden_events
        assert marker.decode() not in json.dumps(result)
        assert result[1]['keyIncluded'] is False and result[1]['keyHashIncluded'] is False
        assert result[1]['coverageInitialized'] is False and result[1]['offHostKeyRecoveryTested'] is False
        assert result[1]['deploymentReady'] is False
        return result

    def refuse(label, code=None, partial=False, args=None):
        result = execute(args)
        assert result[0] == 1, label
        assert result[1]['partialStateMayRemain'] is partial, (label, result)
        assert result[1]['automaticRetryAllowed'] is False
        if code:
            assert result[1]['code'] == code, (label, result)
        rejected.append(label)
        return result

    def state():
        result = {}
        for root in (B.KEY_TOP, B.JOURNAL_TOP):
            if not root.exists() and not root.is_symlink():
                continue
            paths = [root] if not root.is_dir() or root.is_symlink() else [root, *root.rglob('*')]
            for path in paths:
                value = path.lstat()
                data = path.read_bytes() if stat.S_ISREG(value.st_mode) else None
                result[str(path)] = (B.file_identity(value), data)
        return result

    def verify_success(report):
        assert report['status'] == 'host-journal-provisioned-not-enabled'
        assert report['credentialReadBack'] is False and report['writerQuiescenceVerified'] is False
        assert report['baselineBackupVerified'] is False and report['servicesChanged'] is False
        assert report['databaseWrites'] == 0 and report['scope'] == B.SCOPE
        assert len(report['createdPaths']) in (4, 5, 6)
        key = B.KEY.read_bytes()  # Test fixture only; the provisioner never reads it.
        assert len(key) == 44 and base64.b64encode(base64.b64decode(key, validate=True)) == key
        assert len(base64.b64decode(key)) == 32 and b'\n' not in key
        assert key.decode() not in json.dumps(report) and hashlib.sha256(key).hexdigest() not in json.dumps(report)
        value = B.KEY.stat()
        assert (value.st_uid, value.st_gid, stat.S_IMODE(value.st_mode), value.st_nlink) == (1000, 1000, 0o400, 1)
        value = B.JOURNAL.stat()
        assert (value.st_uid, value.st_gid, stat.S_IMODE(value.st_mode)) == (1000, 1000, 0o700)
        assert list(B.JOURNAL.iterdir()) == []
        for path in (B.KEY.parent, B.JOURNAL.parent):
            value = path.stat()
            assert (value.st_uid, value.st_gid, stat.S_IMODE(value.st_mode)) == (0, 0, 0o700)
        return key

    clean()
    cli = subprocess.run([sys.executable, '-I', '-B', str(HERE / 'host-journal-provision.py'), 'provision'],
                         capture_output=True, timeout=15)
    assert cli.returncode == 0 and cli.stderr == b''
    key = verify_success(json.loads(cli.stdout))
    assert key not in cli.stdout + cli.stderr
    before = state()
    again = subprocess.run([sys.executable, '-I', '-B', str(HERE / 'host-journal-provision.py'), 'provision'],
                           capture_output=True, timeout=15)
    assert again.returncode == 1 and again.stdout == b''
    assert json.loads(again.stderr)['code'] == 'EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW'
    assert state() == before and key not in again.stderr and b'Traceback' not in again.stderr
    checks.append('real CLI exit0 install, exit1 duplicate, exact disk key format/uid/gid/modes and no secret output')
    rejected.append('real CLI duplicate preserves bytes and metadata')

    clean()
    command = [sys.executable, '-I', '-B', str(HERE / 'host-journal-provision.py'), 'provision']
    processes = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(2)]
    results = [(process, process.communicate(timeout=15)) for process in processes]
    assert sorted(process.returncode for process, _ in results) == [0, 1]
    winner = next(json.loads(output[0]) for process, output in results if process.returncode == 0)
    verify_success(winner)
    checks.append('two real concurrent CLI processes produce exactly one successful installation')
    rejected.append('real concurrent loser refused')

    clean()
    result = execute()
    assert result[0] == 0
    verify_success(result[1])
    before, reads = state(), events.count('exclusive-key-write-open')
    refuse('existing full installation', 'EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW')
    assert state() == before and events.count('exclusive-key-write-open') == reads
    checks.append('audit forbids key read, subprocess/network/delete/rename/link and mutations outside fixed roots')

    clean()
    for args in ([], ['check'], ['provision', '--overwrite'], ['provision', '/tmp/key']):
        refuse('invalid arguments ' + repr(args), 'EXPLICIT_PROVISION_REQUIRED', args=args)
        assert not B.KEY_TOP.exists() and not B.JOURNAL_TOP.exists()
    with patch(B.socket, 'gethostname', lambda: 'wrong-host'):
        refuse('wrong hostname', 'FIXED_ROOT_LINUX_HOST_REQUIRED')
    with patch(B.sys, 'platform', 'darwin'):
        refuse('non Linux', 'FIXED_ROOT_LINUX_HOST_REQUIRED')
    with patch(B.os, 'geteuid', lambda: 1000):
        refuse('non root', 'FIXED_ROOT_LINUX_HOST_REQUIRED')
    with patch(B.os, 'getegid', lambda: 1000):
        refuse('non root group', 'FIXED_ROOT_LINUX_HOST_REQUIRED')
    class UnsafeLibc:
        def prctl(self, *_):
            return -1
    with patch(B.ctypes, 'CDLL', lambda *a, **kw: UnsafeLibc()):
        refuse('process hardening failure', 'PROCESS_PROTECTION_FAILED')
    assert not B.KEY_TOP.exists() and not B.JOURNAL_TOP.exists()

    for label, path, action in (
        ('unsafe etc ancestor', Path('/etc'), lambda p: p.chmod(0o777)),
        ('unsafe var ancestor', Path('/var'), lambda p: p.chmod(0o775)),
        ('unsafe lib ancestor', Path('/var/lib'), lambda p: p.chmod(0o757)),
        ('foreign-owned ancestor', Path('/var/lib'), lambda p: os.chown(p, 1000, 1000))):
        clean(); action(path)
        refuse(label, 'DIRECTORY_METADATA_REFUSED')
        assert not B.KEY_TOP.exists() and not B.JOURNAL_TOP.exists()
    clean()
    for top in (B.KEY_TOP, B.JOURNAL_TOP):
        for kind in ('symlink', 'file', 'foreign-owner', 'writable'):
            clean()
            if kind == 'symlink':
                top.symlink_to('/tmp')
            elif kind == 'file':
                top.write_bytes(marker)
            else:
                top.mkdir(mode=0o700)
                if kind == 'foreign-owner':
                    os.chown(top, 1000, 1000)
                else:
                    top.chmod(0o777)
            before = state()
            refuse(str(top) + ' ' + kind)
            assert state() == before
    clean()
    for top in (B.KEY_TOP, B.JOURNAL_TOP):
        for kind in ('directory', 'file', 'symlink', 'hardlink'):
            clean(); top.mkdir(mode=0o700)
            target = top / B.ID
            if kind == 'directory':
                target.mkdir(mode=0o700)
            elif kind == 'file':
                target.write_bytes(marker)
            elif kind == 'symlink':
                target.symlink_to('/tmp')
            else:
                (top / 'existing-secret').write_bytes(marker)
                os.link(top / 'existing-secret', target)
            before = state()
            refuse('existing claim ' + str(top) + ' ' + kind, 'EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW')
            assert state() == before
    checks.append('all existing deployment parents rejected before writes, including files, links and journal-only state')

    clean()
    for top in (B.KEY_TOP, B.JOURNAL_TOP):
        top.mkdir(mode=0o755)
        (top / 'unrelated-deployment-note').write_bytes(marker)
    result = execute()
    assert result[0] == 0 and len(result[1]['createdPaths']) == 4
    verify_success(result[1])
    assert all((top / 'unrelated-deployment-note').read_bytes() == marker for top in (B.KEY_TOP, B.JOURNAL_TOP))
    checks.append('safe root-owned shared tops reused without altering unrelated children')

    clean()
    original_write = B.os.write
    with patch(B.os, 'write', lambda fd, data: original_write(fd, data[:7])):
        result = execute()
    assert result[0] == 0
    verify_success(result[1])
    checks.append('short writes completed and durable final metadata checked')

    def no_retry(label):
        before = state()
        refuse(label + ' subsequent attempt', 'EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW')
        assert state() == before

    clean()
    with patch(B.os, 'write', lambda *_: 0):
        refuse('zero write', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    assert B.KEY.exists() and B.KEY.stat().st_size == 0
    no_retry('zero write')

    clean()
    secret_error = []
    def leaked_underlying_error(fd, data):
        secret_error.append(bytes(data).decode('ascii'))
        raise RuntimeError(secret_error[-1])
    with patch(B.os, 'write', leaked_underlying_error):
        report = refuse('underlying exception contains generated key', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    assert secret_error and secret_error[0] not in json.dumps(report)
    no_retry('underlying key exception')

    clean()
    with patch(B.os, 'urandom', lambda _: b'x' * 31):
        refuse('short random input', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    assert not B.KEY.exists() and B.KEY.parent.exists()
    no_retry('short random input')

    for operation in ('fchown', 'fchmod', 'fsync'):
        clean()
        original = getattr(B.os, operation)
        def fail_key(fd, *args, original=original):
            if stat.S_ISREG(os.fstat(fd).st_mode):
                raise OSError(marker.decode())
            return original(fd, *args)
        with patch(B.os, operation, fail_key):
            refuse('key ' + operation + ' failure', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
        assert B.KEY.exists() and B.KEY.stat().st_size == 44
        no_retry('key ' + operation + ' failure')
    checks.append('partial key writes/ownership/mode/fsync failures retain all objects and cannot reset/retry')

    clean()
    original_fsync = B.os.fsync
    with patch(B.os, 'fsync', lambda _: (_ for _ in ()).throw(OSError(marker.decode()))):
        refuse('shared top fsync failure before claim', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    assert B.KEY_TOP.exists() and not B.KEY.parent.exists()
    checks.append('pre-claim shared-top failure reports partial review; no cross-filesystem atomicity claimed')

    @contextlib.contextmanager
    def injection():
        nonlocal active
        previous = active
        active = False
        try:
            yield
        finally:
            active = previous

    clean()
    original_check = B.Directories.check
    replaced = False
    def replace_parent(self):
        nonlocal replaced
        if not replaced and B.KEY.parent.exists():
            replaced = True
            with injection():
                B.KEY.parent.rename(B.KEY_TOP / (B.ID + '-original'))
                B.KEY.parent.mkdir(mode=0o700)
        original_check(self)
    with patch(B.Directories, 'check', replace_parent):
        refuse('held parent path replaced', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    assert replaced and not B.KEY.exists()
    no_retry('held parent replacement')

    clean()
    original_open = B.os.open
    collided = False
    def collision(name, flags, *args, **kwargs):
        nonlocal collided
        if name == 'key' and flags & os.O_CREAT and not collided:
            collided = True
            with injection():
                fd = original_open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400, **kwargs)
                original_write(fd, marker); os.close(fd)
        return original_open(name, flags, *args, **kwargs)
    with patch(B.os, 'open', collision):
        refuse('concurrent key creator', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    assert collided and B.KEY.read_bytes() == marker
    no_retry('concurrent key creator')

    for kind in ('hardlink', 'replacement'):
        clean(); injected = False
        def tamper_key(fd):
            nonlocal injected
            original_fsync(fd)
            info = os.fstat(fd)
            if not injected and stat.S_ISREG(info.st_mode) and info.st_size == 44:
                injected = True
                with injection():
                    if kind == 'hardlink':
                        os.link(B.KEY, B.KEY.parent / 'key-alias')
                    else:
                        B.KEY.rename(B.KEY.parent / 'key-original')
                        B.KEY.write_bytes(marker)
                        B.KEY.chmod(0o400)
                        os.chown(B.KEY, 1000, 1000)
        with patch(B.os, 'fsync', tamper_key):
            refuse('new key ' + kind, 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
        assert injected
        no_retry('new key ' + kind)
    checks.append('real parent/inode replacement, hardlink and exclusive key race are detected without cleanup')

    clean()
    original_create_key = B.Provision.create_key
    def journal_changed(self, parent):
        original_create_key(self, parent)
        with injection():
            (B.JOURNAL / 'unexpected').write_bytes(marker)
    with patch(B.Provision, 'create_key', journal_changed):
        refuse('journal populated during installation', 'PARTIAL_PROVISION_REQUIRES_READONLY_REVIEW', partial=True)
    no_retry('journal populated during installation')
    clean()

    print(json.dumps(dict(status='host-journal-provision-linux-tests-passed', realLinux=True,
                          fixture='synthetic-disposable-filesystem-not-server-evidence', positiveGroups=len(checks),
                          negativeCases=len(rejected), checks=checks, negatives=rejected,
                          forbiddenProvisionEvents=forbidden_events, serverChanged=False,
                          offHostKeyRecoveryTested=False, deploymentReady=False), sort_keys=True))


def desktop_context(raw):
    try:
        values = json.loads(raw)
        if not isinstance(values, list) or len(values) != 1 or values[0]['Name'] != 'desktop-linux' or values[0]['Endpoints']['docker']['Host'] != 'npipe:////./pipe/dockerDesktopLinuxEngine':
            raise ValueError('LOCAL_DESKTOP_ENDPOINT_REQUIRED')
    except (AssertionError, ValueError, KeyError, TypeError):
        raise ValueError('LOCAL_DESKTOP_ENDPOINT_REQUIRED') from None


def local_runner():
    if sys.platform != 'win32':
        raise ValueError('LOCAL_WINDOWS_DESKTOP_TEST_RUNNER_REQUIRED')
    executable = Path('C:/Program Files/Docker/Docker/resources/bin/docker.exe')
    if not executable.is_file():
        raise ValueError('LOCAL_DOCKER_EXECUTABLE_REQUIRED')
    docker = [str(executable), '--context', 'desktop-linux']
    environment = {key: value for key, value in os.environ.items() if not key.upper().startswith('DOCKER_')}
    for value in ([], [{'Name': 'desktop-linux', 'Endpoints': {'docker': {'Host': 'tcp://remote:2376'}}}],
                  [{'Name': 'different', 'Endpoints': {'docker': {'Host': 'npipe:////./pipe/dockerDesktopLinuxEngine'}}}]):
        try:
            desktop_context(json.dumps(value))
        except ValueError:
            pass
        else:
            raise AssertionError('nonlocal test context accepted')
    context = subprocess.check_output(docker + ['context', 'inspect', 'desktop-linux'], env=environment, timeout=15)
    desktop_context(context)
    image = subprocess.check_output(docker + ['image', 'inspect', 'python:3.12-slim', '--format', '{{.Id}}'],
                                    env=environment, timeout=15, text=True).strip()
    assert image.startswith('sha256:') and len(image) == 71
    common = docker + ['run', '--rm', '--pull=never', '--network=none', '--read-only', '--cap-drop=ALL',
                       '--security-opt=no-new-privileges', '--hostname=ido-staging-app-01',
                       '--volume', str(HERE / 'host-journal-provision.py') + ':/input/host-journal-provision.py:ro',
                       '--entrypoint=python', image, '-I', '-B']
    # Fixture needs DAC_OVERRIDE solely to inspect UID1000/0400 generated keys;
    # all mounts are synthetic tmpfs or these two readonly public source files.
    fixture = common[:common.index('--entrypoint=python')] + ['--user=0:0', '--cap-add=CHOWN', '--cap-add=DAC_OVERRIDE',
                  '--tmpfs', '/etc:rw,mode=755', '--tmpfs', '/var:rw,mode=755', '--tmpfs', '/tmp:rw,mode=1777',
                  '--volume', str(Path(__file__).resolve()) + ':/input/test_host_journal_provision.py:ro']
    fixture += ['--entrypoint=python', image, '-I', '-B', '/input/test_host_journal_provision.py', '--linux-fixture']
    result = subprocess.run(fixture, capture_output=True, timeout=90, env=environment)
    assert result.returncode == 0, result.stderr.decode(errors='replace')[-6000:]
    report = json.loads(result.stdout)
    nonroot = common[:common.index('--entrypoint=python')] + ['--user=1000:1000'] + common[common.index('--entrypoint=python'):]
    result = subprocess.run(nonroot + ['/input/host-journal-provision.py', 'provision'], capture_output=True, timeout=20, env=environment)
    assert result.returncode == 1 and result.stdout == b''
    assert json.loads(result.stderr)['code'] == 'FIXED_ROOT_LINUX_HOST_REQUIRED'
    report.update(realNonRootCliRefused=True, localDockerContext='desktop-linux', localLinuxImage=image,
                  localDockerEndpoint='npipe:////./pipe/dockerDesktopLinuxEngine', localContextBindingNegativeCases=3,
                  dockerEnvironmentOverridesRemoved=True, dockerExecutable=str(executable))
    print(json.dumps(report, sort_keys=True))


if __name__ == '__main__':
    if sys.argv[1:] == ['--linux-fixture']:
        # /var is a private tmpfs; create the normal root-owned anchor for tests.
        Path('/var/lib').mkdir(mode=0o755)
        linux_fixture()
    else:
        assert not sys.argv[1:]
        local_runner()
