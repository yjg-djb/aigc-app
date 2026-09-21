"""Supervise a caller-verified direct worker; no CLI, command discovery or live defaults.

Caller retains Progress ownership through this function and subsequent recovery.
Worker must not daemonize, fork independent writers, or be a Docker CLI wrapper.
"""
import importlib.util
import os
from pathlib import Path
import select
import signal
import subprocess
import time

spec = importlib.util.spec_from_file_location('designer_worker_channel', Path(__file__).with_name('maintenance-channel.py'))
CHANNEL = importlib.util.module_from_spec(spec)
spec.loader.exec_module(CHANNEL)


def require(ok):
    if not ok:
        raise ValueError('DESIGNER_MAINTENANCE_WORKER_REFUSED')


class Pipe:
    def __init__(self, reader, writer, deadline):
        self.reader, self.writer, self.deadline = reader, writer, deadline
        self.pending = b''

    def wait(self, writing=False):
        remaining = self.deadline - time.monotonic()
        require(remaining > 0)
        readable, writable, _ = select.select([] if writing else [self.reader],
                                             [self.writer] if writing else [], [], remaining)
        require(bool(writable if writing else readable))

    def readline(self, limit):
        while b'\n' not in self.pending:
            self.wait()
            block = os.read(self.reader, min(4096, limit - len(self.pending)))
            if not block:
                require(not self.pending)
                return ''
            self.pending += block
            require(len(self.pending) < limit)
        line, self.pending = self.pending.split(b'\n', 1)
        return (line + b'\n').decode('utf-8', errors='strict')

    def write(self, text):
        raw = text.encode('utf-8')
        require(len(raw) <= CHANNEL.LIMIT)
        while raw:
            self.wait(True)
            size = os.write(self.writer, raw[:select.PIPE_BUF])
            require(size > 0)
            raw = raw[size:]

    def flush(self):
        pass


def run_verified_worker(command, uid, gid, journal, inspect, reconcile, timeout=120):
    """reconcile(exit_code, protocol_ended) re-reads authoritative DB state under the same lock.

    It must return True only for the exact committed target. Always called after child exit,
    including failed/uncertain runs. It must not open admission or release the lease.
    Source/command/uid bindings and all imported modules must be verified by the outer loader.
    """
    require(os.geteuid() == 0 and type(uid) is int and uid > 0 and type(gid) is int and gid > 0)
    require(isinstance(command, list) and bool(command) and all(isinstance(v, str) and '\0' not in v for v in command)
            and command[0].startswith('/'))
    require(type(timeout) in (int, float) and 0 < timeout <= 120)
    # Root inside a restricted service/container can lack CAP_KILL for another uid.
    # Refuse before spawn rather than discovering that cleanup is impossible later.
    capabilities = [line.split(':', 1)[1].strip() for line in Path('/proc/self/status').read_text().splitlines()
                    if line.startswith('CapEff:')]
    require(len(capabilities) == 1 and int(capabilities[0], 16) & (1 << 5) != 0)
    require(journal.assert_lease() is True)
    fd = journal.progress.fd
    deadline = time.monotonic() + timeout
    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               user=uid, group=gid, extra_groups=[], start_new_session=True,
                               close_fds=True, pass_fds=(fd,), cwd='/',
                               env={'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'})
    ended, clean_exit = False, False
    try:
        pipe = Pipe(process.stdout.fileno(), process.stdin.fileno(), deadline)
        ended = CHANNEL.serve(pipe, pipe, journal, inspect) is True
        require(ended)
        require(process.wait(timeout=max(0.01, deadline - time.monotonic())) == 0)
        # Child exit is insufficient: reject buffered or trailing stdout as protocol drift.
        require(not pipe.pending and pipe.readline(CHANNEL.LIMIT + 1) == '')
        clean_exit = True
    except Exception:
        # No raw process/protocol exception is returned; recovery still runs below.
        pass
    finally:
        if process.poll() is None:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait(timeout=3)
        process.stdin.close()
        process.stdout.close()
    # Never release the lock here. Even a failed write may have committed in the DB.
    # Reconciliation owns fresh-read recovery when the journal object is poisoned.
    verified = reconcile(process.returncode, ended)
    require(journal.assert_lease() is True)
    require(clean_exit and verified is True)
    require(journal.read() == {'planSha256': journal.plan_sha, 'stage': 'migration-complete'})
    return {'status': 'migration-complete', 'admissionOpened': False}
