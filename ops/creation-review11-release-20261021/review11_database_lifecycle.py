"""R11 maintenance-only dual database lifecycle, with durable one-use actions.

No business runtime start, installation, schema change, prune, payment, or volume
removal. The caller keeps both deployment locks and the stop barrier held. Every
mutation is claimed before dispatch. Any failure stops this object permanently;
there is no adoption, automatic retry, resume, or automatic failure cleanup.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import selectors
import signal
import socket
import subprocess
import sys
import time


ROLES = ('app-db', 'identity-db')
HEX = re.compile(r'[0-9a-f]{64}\Z')
ENV = {'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8', 'HOME': '/nonexistent', 'DOCKER_CONFIG': '/nonexistent'}
DOCKER = ('/usr/bin/docker', '--host', 'unix:///var/run/docker.sock')
READY_SQL = b"BEGIN READ ONLY; SET LOCAL statement_timeout='3s'; SELECT 1; ROLLBACK;\n"


class LifecycleRefused(Exception):
    def __init__(self):
        super().__init__('REVIEW11_DATABASE_LIFECYCLE_RECOVERY_REQUIRED')


def require(ok):
    if ok is not True:
        raise LifecycleRefused()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def sha(value):
    return hashlib.sha256(canonical(value)).hexdigest()


def create_args(runtime, role):
    require(runtime.verify() is True and role in ROLES)
    spec = runtime.role(role)
    # Docker inherits the authenticated image's Env/Labels; only these fixed
    # public role overrides are supplied. No credential is an argv/env value.
    args = ['container', 'create', '--pull=never', '--name', runtime.container_name(role),
            '--interactive', '--network', 'none', '--ipc', 'private', '--restart', 'no',
            '--log-driver', 'none', '--memory', '512m', '--pids-limit', '128',
            '--security-opt', 'no-new-privileges']
    for key, value in (('io.ido.review11-maintenance', runtime.execution_id),
                       ('io.ido.review11-maintenance.scope', runtime.scope_sha256),
                       ('io.ido.review11-maintenance.role', role)):
        args += ['--label', key + '=' + value]
    for key, value in spec.environment:
        args += ['--env', key + '=' + value]
    args += ['--mount', 'type=volume,source=' + spec.volume + ',target=/var/lib/postgresql/data,volume-nocopy',
             '--mount', 'type=bind,source=' + runtime.launcher_path + ',target=/candidate-start.sh,readonly',
             '--entrypoint', '/bin/bash', spec.image, '/candidate-start.sh', role]
    return args


class DockerLifecycle:
    """Real fixed-endpoint Linux executor; constructor does not dispatch.

    start uses one private stdin frame through a Docker attach client. Closing
    that client is not container termination. Mutations cannot be repeated by
    this executor, even after an exception. Readiness probes alone may repeat.
    """
    def __init__(self, runtime):
        try:
            require(sys.platform == 'linux' and os.geteuid() == 0
                    and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
            require(runtime.verify() is True)
            self.runtime = runtime
            self._specs = {role: tuple(create_args(runtime, role)) for role in ROLES}
            self._ids, self._used, self._clients = {}, set(), []
        except BaseException:
            raise LifecycleRefused() from None

    def _once(self, operation, role, identifier=None):
        require(role in ROLES and (operation, role) not in self._used)
        require(self.runtime.verify() is True)
        require(tuple(create_args(self.runtime, role)) == self._specs[role])
        if identifier is not None:
            require(type(identifier) is str and HEX.fullmatch(identifier) is not None
                    and self._ids.get(role) == identifier)
        self._used.add((operation, role))

    @staticmethod
    def _run(args, *, data=None, timeout=20, limit=1024):
        """Bounded public output; private stdin and stderr are never returned."""
        process = None
        try:
            process = subprocess.Popen([*DOCKER, *args], env=ENV, start_new_session=True,
                stdin=subprocess.PIPE if data is not None else subprocess.DEVNULL,
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
            deadline, chunks, count = time.monotonic() + timeout, [], 0
            if data is not None:
                # Only the tiny fixed readiness statement uses this path.
                require(data == READY_SQL)
                process.stdin.write(data)
                process.stdin.close()
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdout, selectors.EVENT_READ)
                while True:
                    remaining = deadline - time.monotonic()
                    require(remaining > 0 and bool(selector.select(remaining)))
                    raw = os.read(process.stdout.fileno(), min(4096, limit - count + 1))
                    if not raw:
                        break
                    count += len(raw)
                    require(count <= limit)
                    chunks.append(raw)
            remaining = deadline - time.monotonic()
            require(remaining > 0)
            code = process.wait(timeout=remaining)
            return code, b''.join(chunks)
        except BaseException:
            raise LifecycleRefused() from None
        finally:
            if process is not None:
                try:
                    if process.poll() is None:
                        os.killpg(process.pid, signal.SIGKILL)
                        process.wait(timeout=2)
                    if process.stdin is not None and not process.stdin.closed:
                        process.stdin.close()
                    if process.stdout is not None:
                        process.stdout.close()
                except BaseException:
                    raise LifecycleRefused() from None

    def create(self, role):
        try:
            self._once('create', role)
            code, raw = self._run(list(self._specs[role]))
            identifier = raw.decode('ascii').strip()
            require(code == 0 and HEX.fullmatch(identifier) is not None)
            self._ids[role] = identifier
            return identifier
        except BaseException:
            raise LifecycleRefused() from None

    def start(self, role, identifier, frame):
        try:
            self._once('start', role, identifier)
            require(type(frame) is bytearray and len(frame) == 65 and frame[-1] == 10
                    and all(byte in b'0123456789abcdef' for byte in frame[:-1]))
            process = subprocess.Popen([*DOCKER, 'container', 'start', '--attach', '--interactive', identifier],
                env=ENV, start_new_session=True, stdin=subprocess.PIPE,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, bufsize=0)
            self._clients.append(process)
            deadline, offset = time.monotonic() + 8, 0
            os.set_blocking(process.stdin.fileno(), False)
            with selectors.DefaultSelector() as selector:
                selector.register(process.stdin, selectors.EVENT_WRITE)
                while offset < len(frame):
                    remaining = deadline - time.monotonic()
                    require(remaining > 0 and bool(selector.select(remaining)) and process.poll() is None)
                    try:
                        count = os.write(process.stdin.fileno(), memoryview(frame)[offset:])
                    except BlockingIOError:
                        continue
                    require(count > 0)
                    offset += count
            process.stdin.close()
            return True
        except BaseException:
            raise LifecycleRefused() from None
        finally:
            if type(frame) is bytearray:
                frame[:] = b'\0' * len(frame)

    def ready(self, role, identifier):
        try:
            require(role in ROLES and self._ids.get(role) == identifier)
            env = dict(self.runtime.role(role).environment)
            args = ['exec', '-i', '--user', 'postgres', identifier, 'psql', '-X', '--no-password',
                    '-h', '/var/run/postgresql', '-p', '5432', '-U', env['POSTGRES_USER'],
                    '-d', env['POSTGRES_DB'], '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate']
            code, raw = self._run(args, data=READY_SQL, timeout=5)
            require(code in (0, 1, 2))
            return code == 0 and raw.strip() == b'1'
        except BaseException:
            raise LifecycleRefused() from None

    def stop(self, role, identifier):
        return self._finish('stop', role, identifier)

    def remove(self, role, identifier):
        return self._finish('remove', role, identifier)

    def _finish(self, operation, role, identifier):
        try:
            self._once(operation, role, identifier)
            args = (['container', 'stop', '--time', '30', identifier] if operation == 'stop'
                    else ['container', 'rm', identifier])
            code, raw = self._run(args, timeout=40 if operation == 'stop' else 20)
            require(code == 0 and raw.decode('ascii').strip() == identifier)
            return True
        except BaseException:
            raise LifecycleRefused() from None

    def close_clients(self):
        failures = False
        for process in self._clients:
            try:
                if process.stdin is not None and not process.stdin.closed:
                    process.stdin.close()
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                process.wait(timeout=2)
            except BaseException:
                failures = True
        self._clients.clear()
        require(not failures)
        return True


class MaintenanceDatabases:
    def __init__(self, boundary, actions, docker, credentials, guard,
                 *, clock=time.monotonic, sleep=time.sleep):
        self._failed, self._takeover_used, self._release_used = False, False, False
        self._ids, self._states, self._captured, self._last_states = {}, {}, {}, {}
        self._phase, self._uncertain_action = 'initial', None
        try:
            require(boundary.runtime is docker.runtime and callable(credentials) and callable(guard)
                    and actions.execution_id == boundary.runtime.execution_id)
            self.boundary, self.actions, self.docker = boundary, actions, docker
            self.credentials, self.guard, self.clock, self.sleep = credentials, guard, clock, sleep
            self.runtime = boundary.runtime
            self._runtime_pin = sha({'execution': self.runtime.execution_id,
                'scope': self.runtime.scope_sha256, 'template': self.runtime.template_sha256,
                'launcher': self.runtime.launcher_sha256, 'launcherPath': self.runtime.launcher_path})
            self._check()
        except BaseException:
            self._failed = True
            raise LifecycleRefused() from None

    def _check(self):
        require(not self._failed and self.boundary.runtime is self.runtime and self.docker.runtime is self.runtime)
        require(self.actions.execution_id == self.runtime.execution_id)
        require(self.runtime.verify() is True and self.guard() is True and self.actions.recheck() is True)
        require(sha({'execution': self.runtime.execution_id, 'scope': self.runtime.scope_sha256,
                     'template': self.runtime.template_sha256, 'launcher': self.runtime.launcher_sha256,
                     'launcherPath': self.runtime.launcher_path}) == self._runtime_pin)
        require(self.boundary.guard() is True)

    def _partial(self, states):
        """Check both volumes and every existing owner before the next mutation.

        The existing public all-two verifier deliberately cannot accept a partial
        create/start/retire. This uses its unchanged per-role checks and foreign
        peer rules, twice, while validating unbound names and empty roles too.
        """
        self._check()
        require(set(states) == set(self._ids) and set(states) <= set(ROLES))
        boundary = self.boundary
        previous = None
        for _ in range(2):
            ids = boundary._rows()
            require(set(self._ids.values()) <= ids)
            volumes = {role: boundary._volume(self.runtime.role(role)) for role in ROLES}
            values = {}
            for role in ROLES:
                if role in self._ids:
                    values[role] = boundary._owned(role, self._ids[role], states[role], volumes[role])
                else:
                    require(boundary._rows(self.runtime.role(role).volume) == set())
            boundary._foreign_peers(ids, volumes, self._ids)
            for identifier in ids - set(self._ids.values()):
                peer = boundary._inspect('container', identifier)
                require(peer.get('Name') not in {'/' + self.runtime.container_name(role) for role in ROLES})
                labels = peer.get('Config', {}).get('Labels') or {}
                require(type(labels) is dict and labels.get('io.ido.review11-maintenance') != self.runtime.execution_id)
            observed = {'ids': sorted(ids), 'volumes': volumes, 'containers': values}
            if previous is not None:
                require(observed == previous)
            previous = observed
            self._check()
        self._last_states = dict(states)
        return sha(previous)

    def _claim(self, operation, role, extra=None):
        self._check()
        action = 'db-' + operation + '-' + role
        metadata = {'runtimePin': self._runtime_pin, 'operation': operation, 'role': role,
                    'containerId': self._ids.get(role), 'bindings': dict(self._ids), 'extra': extra}
        self._uncertain_action = action  # Set before the persistence boundary.
        value = self.actions.claim(action, {'scopeSha256': sha(metadata)})
        require(type(value) is dict and value.get('freshDispatchClaim') is True
                and type(value.get('claimSha256')) is str and HEX.fullmatch(value['claimSha256']) is not None)
        self._check()
        return action

    def _record(self, action, signature, role=None):
        metadata = {'verified': True, 'resultSha256': signature}
        if action.startswith('db-create-'):
            metadata.update(containerId=self._ids[role], role=role)
        result = self.actions.record(action, metadata)
        require(type(result) is dict and result.get('durableAcknowledged') is True
                and type(result.get('recordSha256')) is str and HEX.fullmatch(result['recordSha256']) is not None)
        self._check()
        self._uncertain_action = None

    def takeover(self):
        try:
            require(not self._takeover_used)
            self._takeover_used = True
            self._phase = 'create'
            self._partial({})
            for role in ROLES:
                self._partial(self._states)
                action = self._claim('create', role, create_args(self.runtime, role))
                identifier = self.docker.create(role)
                require(type(identifier) is str and HEX.fullmatch(identifier) is not None
                        and identifier not in self._ids.values())
                self._ids[role], self._states[role] = identifier, 'created'
                self._captured[role] = identifier
                signature = self._partial(self._states)
                self._record(action, signature, role)
            require(self.boundary.verify_owned(dict(self._ids), lifecycle='created').recheck() is True)
            self._phase = 'start'
            secret = None
            try:
                self._check()
                secret = self.credentials()
                require(secret.execution_id == self.runtime.execution_id)
                for role in ROLES:
                    self._partial(self._states)
                    action = self._claim('start', role)
                    frame = None
                    try:
                        frame = secret.frame(role)
                        require(type(frame) is bytearray and len(frame) == 65 and frame[-1] == 10
                                and all(byte in b'0123456789abcdef' for byte in frame[:-1]))
                        self._check()
                        require(self.docker.start(role, self._ids[role], frame) is True)
                    finally:
                        if type(frame) is bytearray:
                            frame[:] = b'\0' * len(frame)
                    deadline = self.clock() + 45
                    for attempt in range(226):
                        self._check()
                        require(self.clock() < deadline)
                        state = self.boundary._inspect('container', self._ids[role]).get('State', {})
                        status = state.get('Status')
                        require(status in ('created', 'running'))
                        observed = {**self._states, role: status}
                        signature = self._partial(observed)
                        if status == 'running' and self.docker.ready(role, self._ids[role]) is True:
                            self._states[role] = 'running'
                            signature = self._partial(self._states)
                            self._record(action, signature)
                            break
                        self.sleep(.2)
                    else:
                        raise LifecycleRefused()
            finally:
                if secret is not None:
                    secret.close()
            self._check()
            owned = self.boundary.verify_owned(dict(self._ids), lifecycle='running')
            require(owned.recheck() is True)
            self._phase = 'owned-running'
            return owned
        except BaseException:
            self._failed = True
            raise LifecycleRefused() from None

    def release(self):
        try:
            require(self._phase == 'owned-running' and not self._release_used)
            self._release_used = True
            self._phase = 'stop'
            self._partial(self._states)
            # Stop both before removing either. No force kill or volume deletion.
            for role in ROLES:
                self._partial(self._states)
                action = self._claim('stop', role)
                require(self.docker.stop(role, self._ids[role]) is True)
                self._states[role] = 'exited'
                self._record(action, self._partial(self._states))
            require(self.boundary.verify_owned(dict(self._ids), lifecycle='exited').recheck() is True)
            self._phase = 'remove'
            retired = {}
            for role in ROLES:
                self._partial(self._states)
                action = self._claim('remove', role)
                identifier = self._ids[role]
                require(self.docker.remove(role, identifier) is True)
                retired[role] = identifier
                del self._ids[role]
                del self._states[role]
                require(identifier not in self.boundary._rows())
                self._record(action, self._partial(self._states))
            require(self.boundary.verify_released() is True)
            require(self.docker.close_clients() is True)
            self._check()
            self._phase = 'released'
            return {'status': 'review11-maintenance-databases-released', 'bindings': retired,
                    'volumesPreserved': True, 'businessRuntimeStarted': False, 'rolloutReady': False}
        except BaseException:
            self._failed = True
            raise LifecycleRefused() from None

    def snapshot(self):
        return {'status': 'recovery-required' if self._failed else self._phase,
                'lastPhase': self._phase, 'knownBindings': dict(self._captured),
                'lastVerifiedLifecycle': dict(self._last_states), 'uncertainAction': self._uncertain_action,
                'currentLifecycleVerified': False, 'automaticRetry': False,
                'volumesRemoved': False, 'businessRuntimeStarted': False, 'rolloutReady': False}

    def close_clients(self):
        try:
            require(self.docker.close_clients() is True)
        except BaseException:
            self._failed = True
            raise LifecycleRefused() from None


if __name__ == '__main__':
    raise SystemExit('REVIEW11_DATABASE_LIFECYCLE_LIBRARY_ONLY_NO_SERVER_ENTRY')
