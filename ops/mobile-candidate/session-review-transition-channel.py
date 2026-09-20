"""Private parent/child pipes for a verified non-root state-transition worker.

No CLI or production worker loader. Caller verifies worker command/source and
ecs-user uid/gid, holds the deployment lease, and supplies real guards/readback.
Parent must retain permission to signal the selected child uid for cleanup.
The child inherits ONLY the maintenance-lock FD plus its private stdio pipes.
"""
import hashlib
import json
import os
import secrets
import select
import stat
import subprocess
import time

LIMIT = 16384
MAX_GUARDS = 8


def require(value):
    if value is not True:
        raise ValueError('SESSION_TRANSITION_CHANNEL_REFUSED')


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def digest(value):
    return hashlib.sha256(canonical(value)).hexdigest()


class Channel:
    def __init__(self, reader, writer, deadline):
        self.reader, self.writer, self.deadline = reader, writer, deadline
        self.pending = b''

    def wait(self, writing=False):
        remaining = self.deadline - time.monotonic()
        require(remaining > 0)
        readable, writable, _ = select.select([] if writing else [self.reader], [self.writer] if writing else [], [], remaining)
        require(bool(writable if writing else readable))

    def send(self, value):
        raw = canonical(value) + b'\n'
        require(len(raw) <= LIMIT)
        while raw:
            self.wait(True)
            count = os.write(self.writer, raw[:select.PIPE_BUF])
            require(count > 0)
            raw = raw[count:]

    def receive(self):
        while b'\n' not in self.pending:
            self.wait()
            block = os.read(self.reader, 4096)
            require(bool(block))
            self.pending += block
            require(len(self.pending) <= LIMIT)
        raw, self.pending = self.pending.split(b'\n', 1)
        def unique(pairs):
            result = {}
            for key, value in pairs:
                require(key not in result)
                result[key] = value
            return result
        value = json.loads(raw, object_pairs_hook=unique)
        require(isinstance(value, dict))
        return value


def lock_identity(fd):
    value = os.fstat(fd)
    require(stat.S_ISREG(value.st_mode) and value.st_uid == 0 and value.st_nlink == 1
            and stat.S_IMODE(value.st_mode) == 0o600 and value.st_size == 0)
    return [value.st_dev, value.st_ino]


def run_worker(command, uid, gid, lock_fd, observed, guard, verify_result, timeout=120):
    require(os.geteuid() == 0 and type(uid) is int and uid > 0 and type(gid) is int and gid > 0)
    require(isinstance(command, list) and bool(command) and command[0].startswith('/'))
    require(type(timeout) in (int, float) and 0 < timeout <= 120)
    require(guard())
    identity = lock_identity(lock_fd)
    nonce = secrets.token_hex(32)
    deadline = time.monotonic() + timeout
    process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               user=uid, group=gid, extra_groups=[], close_fds=True, pass_fds=(lock_fd,),
                               cwd='/', env={'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C', 'PYTHONDONTWRITEBYTECODE': '1'})
    try:
        channel = Channel(process.stdout.fileno(), process.stdin.fileno(), deadline)
        channel.send({'kind': 'begin', 'nonce': nonce, 'parentPid': os.getpid(), 'uid': uid, 'gid': gid,
                      'lockFd': lock_fd, 'lockIdentity': identity, 'observedSha256': digest(observed)})
        sequence = 0
        while True:
            message = channel.receive()
            require(message.get('nonce') == nonce)
            if message.get('kind') == 'guard':
                require(set(message) == {'kind', 'nonce', 'sequence'})
                require(type(message['sequence']) is int and message['sequence'] == sequence + 1)
                sequence += 1
                require(sequence <= MAX_GUARDS and lock_identity(lock_fd) == identity)
                require(guard())
                channel.send({'kind': 'grant', 'nonce': nonce, 'sequence': sequence})
            else:
                require(set(message) == {'kind', 'nonce', 'sequence', 'state'}
                        and message['kind'] == 'result' and type(message['sequence']) is int
                        and message['sequence'] == sequence and sequence >= 2)
                require(process.wait(timeout=max(0.01, deadline - time.monotonic())) == 0)
                require(channel.pending == b'' and os.read(process.stdout.fileno(), LIMIT) == b'')
                require(guard() and verify_result(message['state']))
                return message['state']
    finally:
        process.stdin.close()
        process.stdout.close()
        if process.poll() is None:
            process.terminate()
            try:
                process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                process.kill()
                process.wait(timeout=3)


def serve(transition, older, newer, read_observed):
    require(os.getuid() == os.geteuid() and os.geteuid() != 0 and os.getgroups() == [])
    channel = Channel(0, 1, time.monotonic() + 120)
    begin = channel.receive()
    require(set(begin) == {'kind', 'nonce', 'parentPid', 'uid', 'gid', 'lockFd', 'lockIdentity', 'observedSha256'})
    require(begin['kind'] == 'begin' and begin['parentPid'] == os.getppid()
            and begin['uid'] == os.getuid() and begin['gid'] == os.getgid()
            and lock_identity(begin['lockFd']) == begin['lockIdentity'])
    observed = read_observed()
    require(digest(observed) == begin['observedSha256'])
    sequence = 0
    def guard():
        nonlocal sequence
        require(os.getppid() == begin['parentPid'] and lock_identity(begin['lockFd']) == begin['lockIdentity'])
        sequence += 1
        require(sequence <= MAX_GUARDS)
        channel.send({'kind': 'guard', 'nonce': begin['nonce'], 'sequence': sequence})
        require(channel.receive() == {'kind': 'grant', 'nonce': begin['nonce'], 'sequence': sequence})
        require(os.getppid() == begin['parentPid'])
        return True
    result = transition(older, newer, observed, guard)
    channel.send({'kind': 'result', 'nonce': begin['nonce'], 'sequence': sequence, 'state': result})
