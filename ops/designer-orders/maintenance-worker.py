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
import tempfile
import copy
import hashlib
import json
import re

spec = importlib.util.spec_from_file_location('designer_worker_channel', Path(__file__).with_name('maintenance-channel.py'))
CHANNEL = importlib.util.module_from_spec(spec)
spec.loader.exec_module(CHANNEL)


def require(ok):
    if not ok:
        raise ValueError('DESIGNER_MAINTENANCE_WORKER_REFUSED')


class OwnedWorker:
    """Durable single dispatch of the fixed entry; loader verifies mounted source.

    A lost create reply can recover the same never-started container. Once a
    dispatch claim exists, only observation/recovery is allowed, never restart.
    No credentials are persisted or passed to Docker configuration.
    """
    def __init__(self, common, journal, plan, source, source_directory, verify_sources, guard):
        self.C, self.journal = common, journal
        self.plan = copy.deepcopy(plan)
        self.guard, self.verify_sources = guard, verify_sources
        require(set(plan) == {'executionId', 'databaseIdentity', 'deliverySha256', 'image', 'backupSha256'})
        sha = hashlib.sha256(json.dumps([plan[k] for k in ('executionId', 'databaseIdentity',
            'deliverySha256', 'image', 'backupSha256')], separators=(',', ':')).encode()).hexdigest()
        require(sha == journal.plan_sha and plan['executionId'] == common.ID)
        require(re.fullmatch('sha256:[a-f0-9]{64}', plan['image']) is not None)
        require(re.fullmatch('[a-f0-9]{64}', source['containerId']) is not None)
        require(all(re.fullmatch('[a-zA-Z0-9_]+', source[k]) for k in ('user', 'database')))
        require(Path(source_directory).is_absolute() and ',' not in str(source_directory))
        self.check()
        image = common.inspect('image', plan['image'])
        require(image['Id'] == plan['image'])
        labels = dict(image['Config'].get('Labels') or {})
        labels.update({'io.ido.designer-migration.plan': sha, 'io.ido.designer-migration.role': 'schema-worker'})
        self.spec = dict(databaseContainerId=source['containerId'], planSha256=sha,
            executionId=common.ID, image=plan['image'], name='ido-designer-migration-' + common.ID,
            labels=labels, environment=list(image['Config'].get('Env') or []),
            command=['/app/ops/designer-orders/maintenance-entry.ts', common.canonical(plan).decode(),
                     common.canonical({k: source[k] for k in ('user', 'database')}).decode()],
            mounts={'/app/ops/designer-orders': dict(source=str(source_directory), type='bind', rw=False)})
        self.binding = None

    def check(self):
        require(self.journal.assert_lease() is True and self.guard() is True and self.verify_sources() is True)

    def path(self, suffix):
        return self.C.PRIVATE / ('designer-worker-' + suffix + '.json')

    def record(self, suffix, value):
        self.check()
        path = self.path(suffix)
        if not path.exists() and not path.is_symlink():
            self.C.write_new(path, self.C.canonical(value), 0o400)
        require(self.C.read(path, mode=0o400) == self.C.canonical(value))

    def ensure(self):
        self.check()
        rows = self.C.docker(['container', 'ls', '-aq', '--no-trunc', '--filter',
                             'name=^/' + self.spec['name'] + '$']).decode().split()
        require(len(rows) <= 1 and all(re.fullmatch('[a-f0-9]{64}', cid) for cid in rows))
        require(not rows or self.path('create').exists())
        self.record('create', dict(format='ido-designer-worker-create-v1', spec=self.spec))
        if self.path('binding').exists() or self.path('binding').is_symlink():
            require(len(rows) == 1)
            binding = {**self.spec, 'containerId': rows[0]}
            self.record('binding', binding)
        else:
            require(not self.path('dispatch').exists() and not self.path('dispatch').is_symlink())
            if not rows:
                args = ['container', 'create', '--interactive', '--name', self.spec['name'], '--network',
                    'container:' + self.spec['databaseContainerId'], '--user', '1000:1000', '--read-only',
                    '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--restart', 'no',
                    '--log-driver', 'none', '--memory', '384m', '--pids-limit', '64']
                for key, value in self.spec['labels'].items():
                    args += ['--label', key + '=' + value]
                args += ['--mount', 'type=bind,source=' + self.spec['mounts']['/app/ops/designer-orders']['source'] +
                         ',target=/app/ops/designer-orders,readonly', '--entrypoint', 'node', self.spec['image'],
                         *self.spec['command']]
                self.check()
                cid = self.C.docker(args).decode().strip()
                require(re.fullmatch('[a-f0-9]{64}', cid) is not None)
            else:
                cid = rows[0]
            binding = {**self.spec, 'containerId': cid}
            require(container_state(self.C, binding)['Status'] == 'created')
            self.record('binding', binding)
        state = container_state(self.C, binding)
        require(state['Status'] == 'created' or self.path('dispatch').exists())
        self.check()
        self.binding = binding
        return copy.deepcopy(binding)

    def run_once(self, evidence, readback, credentials):
        self.ensure()
        claim = dict(format='ido-designer-worker-dispatch-v1', binding=self.binding)
        if self.path('dispatch').exists() or self.path('dispatch').is_symlink():
            self.record('dispatch', claim)
            # An uncertain dispatch must use explicit recovery. A finished one
            # is accepted only with both durable completion and fresh DB state.
            state = container_state(self.C, self.binding)
            require(state['Status'] == 'exited' and state['Running'] is False)
            require(self.journal.read() == {'planSha256': self.journal.plan_sha, 'stage': 'migration-complete'})
            evidence()
            require(self.target(readback()) is True)
            self.check()
            return dict(status='migration-complete', admissionOpened=False)
        secret = credentials()
        try:
            require(secret.execution_id == self.C.ID)
            self.record('dispatch', claim)
            return run_verified_container(self.C, self.binding, self.journal, evidence, self.check_true,
                lambda code, ended: self.target(readback()), secret)
        finally:
            secret.close()

    def stop_only(self, readback):
        """Reopen existing claims, stop owned work and record outcome; no ensure/CAS."""
        self.check()
        require(self.C.read(self.path('create'), mode=0o400) == self.C.canonical(
            dict(format='ido-designer-worker-create-v1', spec=self.spec)))
        binding = json.loads(self.C.read(self.path('binding'), mode=0o400))
        require(set(binding) == {*self.spec, 'containerId'}
                and {key: binding[key] for key in self.spec} == self.spec)
        require(self.C.read(self.path('dispatch'), mode=0o400) == self.C.canonical(
            dict(format='ido-designer-worker-dispatch-v1', binding=binding)))
        self.binding = binding
        def save(value):
            self.record('cleanup', value)
            return True
        return recover_verified_container(self.C, binding, self.journal, self.check_true,
            expected_plan_sha256=self.journal.plan_sha, expected_database_identity=self.plan['databaseIdentity'],
            readback=readback, record=save)

    def check_true(self):
        self.check()
        return True

    def recover(self, evidence, readback):
        """Within the original window, reconcile a claimed dispatch; never restart.

        Post-expiry cleanup uses recover_verified_container with its separately
        verified cleanup boundary. This method cannot grant that authorization.
        """
        self.ensure()
        require(self.path('dispatch').exists())
        self.record('dispatch', dict(format='ido-designer-worker-dispatch-v1', binding=self.binding))
        def save(value):
            self.record('recovery', value)
            return True
        result = recover_verified_container(self.C, self.binding, self.journal, self.check_true,
            expected_plan_sha256=self.journal.plan_sha, expected_database_identity=self.plan['databaseIdentity'],
            readback=readback, record=save)
        evidence()
        require(self.target(result['outcome']) is True)
        before = self.journal.read()
        require(before in ({'planSha256': self.journal.plan_sha, 'stage': 'migration-intent'},
                           {'planSha256': self.journal.plan_sha, 'stage': 'migration-complete'}))
        require(self.target(readback()) is True)
        self.check()
        if before['stage'] == 'migration-intent':
            self.journal.compare_and_set(before, {'planSha256': self.journal.plan_sha, 'stage': 'migration-complete'})
        self.check()
        return dict(status='migration-complete', admissionOpened=False)

    def target(self, outcome):
        return outcome == dict(state='target', schema='0138_designer_order_intents',
            databaseIdentity=self.plan['databaseIdentity'], admissionOpened=False)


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
        self.write_bytes(text.encode('utf-8'))

    def write_bytes(self, raw):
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


def container_state(common, binding):
    """Exact, pre-created owned worker. Binding and mounted files are verified by the loader."""
    value = common.inspect('container', binding['containerId'])
    host, config = value['HostConfig'], value['Config']
    require(value['Id'] == binding['containerId'] and value['Image'] == binding['image']
            and value['Name'] == '/' + binding['name'])
    require(config['Labels'] == binding['labels'] and config['Entrypoint'] == ['node']
            and config['Cmd'] == binding['command'] and config['Env'] == binding['environment']
            and config['User'] == '1000:1000' and config['OpenStdin'] is True and config['Tty'] is False)
    require(host['NetworkMode'] == 'container:' + binding['databaseContainerId']
            and not host['PortBindings'] and host['PublishAllPorts'] is False
            and host['ReadonlyRootfs'] is True and host['Privileged'] is False
            and host['CapDrop'] == ['ALL'] and not host.get('CapAdd') and not host.get('Devices')
            and not host.get('DeviceRequests') and host.get('PidMode', '') == ''
            and host['SecurityOpt'] in (['no-new-privileges'], ['no-new-privileges=true'])
            and host['RestartPolicy']['Name'] == 'no' and host['LogConfig']['Type'] == 'none'
            and host['Memory'] == 384 * 1024 * 1024 and host['PidsLimit'] == 64 and host['AutoRemove'] is False)
    require(len(value['Mounts']) == len(binding['mounts']))
    actual = {m['Destination']: {'source': m['Source'], 'type': m['Type'], 'rw': m['RW']} for m in value['Mounts']}
    require(actual == binding['mounts'] and all(m['type'] == 'bind' and m['rw'] is False for m in actual.values()))
    return value['State']


def attach_container(identifier, config):
    return subprocess.Popen(['/usr/bin/docker', '--config', config, '--host', 'unix:///var/run/docker.sock',
                             'start', '--attach', '--interactive', identifier],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                            close_fds=True, cwd='/', env={'PATH': '/usr/bin:/bin', 'LANG': 'C', 'LC_ALL': 'C'})


def stop_verified_container(common, binding):
    """Confirm daemon-side termination before any database classification."""
    current = container_state(common, binding)
    require(current['Status'] in ('created', 'running', 'exited')
            and current['Paused'] is False and current['Restarting'] is False)
    if current['Running'] is True:
        common.docker(['container', 'kill', '--signal', 'KILL', binding['containerId']], timeout=15)
        common.docker(['container', 'wait', binding['containerId']], timeout=15)
    final = container_state(common, binding)
    require(final['Running'] is False and final['Status'] in ('created', 'exited')
            and final['Restarting'] is False and final['Paused'] is False)
    return final


def recover_verified_container(common, binding, lease, source_guard, *, expected_plan_sha256,
                               expected_database_identity, readback, record):
    """Recover a DURABLY PINNED binding after reacquiring the original maintenance lock.

    The loader verifies the binding's provenance, mounted sources and fresh lease.
    source_guard must prove admission/writers remain stopped and the database source
    is still owned. It must not require an unexpired migration window: stopping an
    abandoned worker is needed even after that window closes. This never starts a
    worker, completes a migration journal, restores a database or opens admission.
    record(outcome) must durably persist and read back that exact outcome before True.
    """
    import copy
    import re
    binding = copy.deepcopy(binding)
    require(all(isinstance(v, str) and re.fullmatch('[a-f0-9]{64}', v) is not None
                for v in (expected_plan_sha256, expected_database_identity, binding['containerId'],
                          binding['databaseContainerId'])))
    require(binding['planSha256'] == expected_plan_sha256
            and binding['labels'].get('io.ido.designer-migration.plan') == expected_plan_sha256
            and binding['labels'].get('io.ido.designer-migration.role') == 'schema-worker')
    require(lease.assert_lease() is True and source_guard() is True)
    final = stop_verified_container(common, binding)
    require(lease.assert_lease() is True and source_guard() is True)
    outcome = readback()
    require(isinstance(outcome, dict) and set(outcome) == {'state', 'schema', 'databaseIdentity', 'admissionOpened'})
    require(outcome['state'] in ('source', 'target', 'unknown')
            and outcome['schema'] == {'source': '0123_management_account_domains',
                                      'target': '0138_designer_order_intents', 'unknown': None}[outcome['state']]
            and outcome['databaseIdentity'] == expected_database_identity and outcome['admissionOpened'] is False)
    evidence = {'format': 'ido-designer-worker-recovery-v1', 'planSha256': expected_plan_sha256,
                'containerId': binding['containerId'], 'exitCode': final['ExitCode'],
                'outcome': copy.deepcopy(outcome)}
    require(container_state(common, binding) == final)
    require(lease.assert_lease() is True and source_guard() is True)
    require(record(copy.deepcopy(evidence)) is True)
    require(lease.assert_lease() is True and source_guard() is True)
    require(container_state(common, binding) == final)
    return evidence


def run_verified_container(common, binding, journal, inspect, source_guard, reconcile, credentials, timeout=120):
    """Start a frozen, pre-created migration container; never confuse Docker CLI exit with worker exit.

    Caller persists the exact container binding before calling, holds Progress, and
    handles parent-crash recovery. Keep the stopped container until readback is recorded.
    """
    import copy
    import re
    binding = copy.deepcopy(binding)
    require(type(timeout) in (int, float) and 0 < timeout <= 120)
    require(all(isinstance(binding[key], str) and re.fullmatch('[a-f0-9]{64}', binding[key]) is not None
                for key in ('containerId', 'databaseContainerId', 'planSha256')))
    require(binding['planSha256'] == journal.plan_sha)
    require(re.fullmatch('[a-f0-9]{32}', binding['executionId']) is not None
            and credentials.execution_id == binding['executionId'])
    require(binding['labels'].get('io.ido.designer-migration.plan') == binding['planSha256']
            and binding['labels'].get('io.ido.designer-migration.role') == 'schema-worker')
    require(journal.assert_lease() is True and source_guard() is True)
    initial = container_state(common, binding)
    require(initial['Status'] == 'created' and initial['Running'] is False)
    deadline = time.monotonic() + timeout
    ended, clean_exit, process = False, False, None
    with tempfile.TemporaryDirectory(prefix='designer-docker-', dir='/run') as config:
        try:
            process = attach_container(binding['containerId'], config)
            pipe = Pipe(process.stdout.fileno(), process.stdin.fileno(), deadline)
            # Only the existing verified credential provider may supply this role.
            # No credential is part of Docker's command, environment or persisted binding.
            password = credentials.frame('app-db')
            frame = bytearray()
            try:
                require(isinstance(password, bytearray) and re.fullmatch(b'[a-f0-9]{64}\n', password) is not None)
                frame.extend(('ido-designer-private-input-v1 ' + binding['planSha256'] + '\n').encode('ascii'))
                frame.extend(password)
                require(journal.assert_lease() is True and source_guard() is True)
                pipe.write_bytes(frame)
            finally:
                if isinstance(password, bytearray):
                    password[:] = b'\0' * len(password)
                frame[:] = b'\0' * len(frame)
            ended = CHANNEL.serve(pipe, pipe, journal, inspect) is True
            require(ended)
            require(process.wait(timeout=max(0.01, deadline - time.monotonic())) == 0)
            require(not pipe.pending and pipe.readline(CHANNEL.LIMIT + 1) == '')
            final = container_state(common, binding)
            require(final['Status'] == 'exited' and final['Running'] is False and final['ExitCode'] == 0
                    and final['OOMKilled'] is False and final['Error'] == '')
            clean_exit = True
        except Exception:
            pass
        finally:
            # Kill the verified container, not just the Docker attachment client.
            try:
                final = stop_verified_container(common, binding)
            finally:
                if process is not None:
                    if process.poll() is None:
                        process.kill()
                    process.wait(timeout=3)
                    process.stdin.close()
                    process.stdout.close()
    # On any unconfirmed stop, the block above raises before reconciliation.
    verified = reconcile(final['ExitCode'], ended)
    require(journal.assert_lease() is True)
    require(clean_exit and verified is True)
    require(journal.read() == {'planSha256': journal.plan_sha, 'stage': 'migration-complete'})
    return {'status': 'migration-complete', 'admissionOpened': False}
