"""DB-only lifecycle library for a future sealed formal runtime owner.

No deployment CLI, no temporary database owners, no volume creation/deletion,
no migration, no gate opening and no promotion until real gates are connected.
The caller supplies independently authenticated runtime pins and owns systemd
selection. Existing published runtime files are never modified by this module.
"""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import time


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


P = load('launch0149_staged_protocol', Path(__file__).with_name('staged-protocol.py'))
require = P.require
ROLES, NETWORKS = P.ROLES, P.NETWORKS


class StagedFailure(ValueError):
    def __init__(self, code, *, database_stop_confirmed=False, attachments_closed=False):
        super().__init__(code)
        self.databaseStopConfirmed = database_stop_confirmed
        self.attachmentsClosed = attachments_closed


class RuntimeInputs:
    """Pins come from a verified caller, never an editable host observation JSON."""
    def __init__(self, directory, manifest_sha256, template_sha256):
        self.root = Path(directory)
        require(self.root.is_absolute() and P.hash_value(manifest_sha256) and P.hash_value(template_sha256), 'STAGED_RUNTIME_INPUT')
        self.pins = {'manifest': manifest_sha256, 'template': template_sha256}
        raw = self.read('ai-deployment-manifest.json')
        require(hashlib.sha256(raw).hexdigest() == manifest_sha256, 'STAGED_MANIFEST_HASH')
        manifest = json.loads(raw)
        require(manifest['destination'] == str(self.root) and manifest['newTemplateSha256'] == template_sha256, 'STAGED_RUNTIME_ROOT')
        self.files = {'ai-deployment-manifest.json': raw}
        require(type(manifest['files']) is dict and 0 < len(manifest['files']) <= 300, 'STAGED_MANIFEST_LIMIT')
        for name, pin in manifest['files'].items():
            data = self.read(name)
            require({'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()} == pin, 'STAGED_RUNTIME_FILE_HASH')
            self.files[name] = data
        require(hashlib.sha256(self.files['runtime/linux-runtime-template.json']).hexdigest() == template_sha256, 'STAGED_TEMPLATE_HASH')
        self.verify_tree()
        self.modules = {name: load('staged_original_' + name, self.root / 'runtime' / (name + '.py'))
                        for name in ('linux-docker', 'linux-state', 'linux-start', 'linux-credentials', 'linux-recovery', 'linux-admission')}
        require(all(self.modules[name].RUNTIME.TEMPLATE_SHA256 == template_sha256 for name in ('linux-docker', 'linux-state')), 'STAGED_MODULE_BINDING')
        self.recheck()

    def read(self, name):
        require(type(name) is str and not name.startswith('/') and '\\' not in name
                and all(part not in ('', '.', '..') for part in name.split('/')), 'STAGED_RUNTIME_PATH')
        target = self.root / name
        for parent in (target.parent, *target.parent.parents):
            info = parent.lstat()
            require(stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o022 and info.st_uid == 0 and info.st_gid == 0, 'STAGED_RUNTIME_DIRECTORY')
        fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        try:
            info = os.fstat(fd)
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_uid == 0 and info.st_gid == 0
                    and stat.S_IMODE(info.st_mode) == 0o444 and 0 <= info.st_size <= 8_000_000, 'STAGED_RUNTIME_METADATA')
            with os.fdopen(fd, 'rb', closefd=False) as stream:
                data = stream.read(8_000_001)
            after = os.fstat(fd)
            require(len(data) == info.st_size and (info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns) ==
                    (after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns), 'STAGED_RUNTIME_CHANGED')
            return data
        finally:
            os.close(fd)

    def verify_tree(self):
        observed, directories = set(), set()
        expected_directories = {'admission'}
        for name in self.files:
            expected_directories.update(parent.as_posix() for parent in Path(name).parents if str(parent) != '.')
        for path in self.root.rglob('*'):
            item = path.lstat()
            relative = path.relative_to(self.root).as_posix()
            require('__pycache__' not in path.relative_to(self.root).parts and path.suffix not in ('.pyc', '.pyo'), 'STAGED_RUNTIME_CACHE_FORBIDDEN')
            if stat.S_ISDIR(item.st_mode):
                require(item.st_uid == 0 and item.st_gid == 0 and not item.st_mode & 0o022, 'STAGED_RUNTIME_DIRECTORY')
                directories.add(relative)
            else:
                require(stat.S_ISREG(item.st_mode), 'STAGED_RUNTIME_TREE_TYPE')
                observed.add(path.relative_to(self.root).as_posix())
        require(observed == set(self.files) and directories == expected_directories, 'STAGED_RUNTIME_TREE_MEMBERS')

    def recheck(self):
        self.verify_tree()
        for name, data in self.files.items():
            require(self.read(name) == data, 'STAGED_RUNTIME_CHANGED')


def database_plan(runtime, execution_id, authority):
    full = runtime.render_template(execution_id, authority)
    plan = copy.deepcopy(full)
    plan['compose']['services'] = {role: full['compose']['services'][role] for role in ROLES}
    plan['compose']['networks'] = {role: full['compose']['networks'][role] for role in NETWORKS}
    plan['networks'] = {role: full['networks'][role] for role in NETWORKS}
    plan['volumes'] = {role: full['volumes'][role] for role in ROLES}
    require(all(plan['networks'][role]['internal'] is True for role in NETWORKS), 'STAGED_NETWORK_NOT_INTERNAL')
    require('@PROXY_ADDRESS@' not in json.dumps(plan['compose']), 'STAGED_PROXY_NOT_NEEDED')
    for role, network in zip(ROLES, NETWORKS):
        service = plan['compose']['services'][role]
        require(service['networks'] == [network] and not service.get('ports') and service['restart'] == 'no'
                and service['command'] == [role] and service['entrypoint'] == ['/bin/bash', '/candidate-start.sh']
                and set(service['environment']) == {'POSTGRES_USER', 'POSTGRES_DB'}, 'STAGED_DB_SPEC')
    return plan


def config_digest(value):
    host = copy.deepcopy(value['HostConfig'])
    # The original verifier explicitly permits Docker's false -> null normalization.
    if host.get('OomKillDisable') is None:
        host['OomKillDisable'] = False
    return P.digest(dict(Config=value['Config'], HostConfig=host,
                         Mounts=sorted(value['Mounts'], key=lambda item: item['Destination']), Image=value['Image'], Name=value['Name']))


class DbOnlyOwner:
    """Same formal names/volumes, original Journal/Attachment/credential parser.

    Construction never starts anything. The caller holds the original owner
    Journal until close. This first stage deliberately has no promotion path.
    """
    def __init__(self, inputs, journal, operation_id, plan_sha256, *, window_seconds=1800,
                 lifecycle_callback=None, operation_guard=None, startup_timeout=None):
        require(type(inputs) is RuntimeInputs and type(window_seconds) is int and 0 < window_seconds <= 1800, 'STAGED_OWNER_INPUT')
        require(lifecycle_callback is None or callable(lifecycle_callback), 'STAGED_LIFECYCLE_CALLBACK')
        require(operation_guard is None or callable(operation_guard), 'STAGED_OPERATION_GUARD')
        require(startup_timeout is None or (type(startup_timeout) is int and 0 < startup_timeout <= 180), 'STAGED_STARTUP_TIMEOUT')
        self.inputs, self.journal = inputs, journal
        self.D = inputs.modules['linux-docker']
        self.S = inputs.modules['linux-start']
        self.R = inputs.modules['linux-recovery']
        self.credentials = inputs.modules['linux-credentials']
        self.gate = inputs.modules['linux-admission']
        self.plan = database_plan(self.D.RUNTIME, journal.id, journal.pin)
        self.phase = P.PhaseStore(journal, operation_id, plan_sha256)
        self.window = window_seconds
        self.attachments = {}
        self.closed = False
        self._cancelled = lambda: False
        self.lifecycle_callback, self.operation_guard = lifecycle_callback, operation_guard
        self.startup_timeout, self.startup_deadline = startup_timeout, None
        self.client = self.D.Resources(journal.id, None, journal.pin, self.command)
        # Explicit new DB bootstrap projection; no fabricated proxy, API, or edge.
        self.client._plan = copy.deepcopy(self.plan)
        self.client._containers = {identifier: self.plan['compose']['services'][role]['container_name']
                                   for role, identifier in journal.snapshot['resources']['container'].items() if role in ROLES}
        self.guard()
        require(journal.snapshot['runtimeTemplateSha256'] == inputs.pins['template'], 'STAGED_JOURNAL_TEMPLATE')

    def guard(self):
        require(not self.closed, 'STAGED_OWNER_CLOSED')
        self.journal.recheck()
        require(self.gate.verify() is False, 'STAGED_ADMISSION_OPEN')
        state = self.journal.snapshot
        require(set(state['resources']['container']).issubset(ROLES) and set(state['resources']['network']).issubset(NETWORKS)
                and state['resources']['volume'] == {role: self.plan['volumes'][role]['name'] for role in ROLES}, 'STAGED_OWNER_SCOPE')
        if self.phase.value is not None:
            require(self.phase.read() == self.phase.value, 'STAGED_PHASE_CHANGED')
            P.correlate(self.phase.value, state)

    def command(self, args, timeout=30):
        self.guard()
        stopping = self.phase.value is not None and self.phase.value['phase'] in ('stopping', 'stopped', 'recovery-required')
        self.external_guard('stop' if stopping else 'run')
        if not stopping and self.startup_deadline is not None:
            timeout = min(timeout, self.startup_remaining())
        creation = args[:2] in (['container', 'create'], ['network', 'create'])
        if creation:
            require(not self._cancelled(), 'STAGED_CANCELLED')
            require(self.phase.value['phase'] == 'db-starting' and time.time() < self.phase.value['expiresAt'], 'STAGED_CREATE_PHASE')
            kind = args[0]
            name = args[args.index('--name') + 1] if kind == 'container' else args[-1]
            specs = self.plan['compose']['services'] if kind == 'container' else self.plan['networks']
            role = next((role for role, spec in specs.items() if spec.get('container_name', spec.get('name')) == name), None)
            require(role is not None, 'STAGED_CREATE_SCOPE')
            self.journal.begin(kind, role)
        require(args[:2] != ['volume', 'create'] and args[:2] != ['volume', 'rm'], 'STAGED_VOLUME_MUTATION_FORBIDDEN')
        raw = self.D.bounded_command(args, timeout=timeout)
        if creation:
            identifier = self.D.resource_id(raw.decode('ascii').strip())
            self.journal.acknowledge(kind, role, identifier)
        return raw

    def external_guard(self, action):
        if self.operation_guard is not None:
            require(self.operation_guard(action) is True, 'STAGED_EXTERNAL_GUARD_REFUSED')

    def startup_remaining(self):
        remaining = 180 if self.startup_deadline is None else self.startup_deadline - time.monotonic()
        require(remaining > 0, 'STAGED_STARTUP_DEADLINE_EXCEEDED')
        return remaining

    def resources(self, *, allow_confirmed_absent=False):
        state = self.journal.snapshot
        recovery = self.R.Recovery(self.journal, command=self.command) if allow_confirmed_absent else None
        if recovery is not None:
            require(self.phase.value['phase'] in ('stopping', 'recovery-required'), 'STAGED_ABSENCE_PHASE')
        def present(kind, role, identifier):
            if recovery is None:
                return True
            value = recovery._present(kind, self.R.STATE.name(self.journal.id, role), identifier)
            require(value in (None, identifier), 'STAGED_RECORDED_ID_CHANGED')
            return value is not None
        networks = {role: self.client._inspect('network', identifier) for role, identifier in state['resources']['network'].items()
                    if present('network', role, identifier)}
        current_containers = {role: identifier for role, identifier in state['resources']['container'].items()
                              if present('container', role, identifier)}
        volumes = {role: self.client._inspect('volume', name) for role, name in state['resources']['volume'].items()}
        members = {identifier: self.plan['compose']['services'][role]['container_name'] for role, identifier in current_containers.items()}
        for role, network in networks.items():
            self.D.verify_network(network, self.plan['networks'][role], members)
            require(network['Id'] == state['resources']['network'][role], 'STAGED_NETWORK_ID')
        for role, volume in volumes.items():
            self.D.verify_volume(volume, self.plan['volumes'][role])
            peers = self.command(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + volume['Name']]).decode().split()
            expected = [current_containers[role]] if role in current_containers else []
            require(peers == expected, 'STAGED_FOREIGN_VOLUME_OWNER')
        return networks, volumes

    def bind_created(self, role, value):
        require(value['Id'] == self.journal.snapshot['resources']['container'][role], 'STAGED_CONTAINER_ID')
        bindings = copy.deepcopy(self.phase.value['containers'])
        require(role not in bindings, 'STAGED_CONTAINER_ALREADY_BOUND')
        bindings[role] = dict(id=value['Id'], configSha256=config_digest(value), startDispatched=False)
        self.phase.advance('db-starting', containers=bindings)

    def start(self):
        if self.startup_timeout is not None:
            self.startup_deadline = time.monotonic() + self.startup_timeout
        self.guard(); self.inputs.recheck()
        state = self.journal.snapshot
        require(state['status'] in ('prepared', 'stopped') and state['pending'] is None
                and not state['resources']['container'] and not state['resources']['network'], 'STAGED_START_NOT_STOPPED')
        self.phase.claim(int(time.time()) + self.window)
        self.phase.advance('db-starting')  # Durable once-only start claim before any create.
        secret = None
        try:
            self.resources()
            for role in ROLES:
                self.client.image(role)
                self.client._absent('container', self.plan['compose']['services'][role]['container_name'])
            for role in NETWORKS:
                self.client._absent('network', self.plan['networks'][role]['name'])
            self.journal.status('starting')
            for role in NETWORKS:
                self.client.create_network(role)
            for role in ROLES:
                networks, volumes = self.resources()
                value = self.client.create_container(role, networks, volumes)
                self.S.inspect_public_mounts(self.command, value, self.plan['compose']['services'][role],
                                            json.loads(self.inputs.files['runtime/linux-runtime-template.json'])['launchers'])
                self.bind_created(role, value)
            # No private material is consumed until BOTH exact containers pass.
            self.external_guard('run')
            if self.startup_deadline is not None: self.startup_remaining()
            secret = self.credentials.read_credentials(self.journal.id)
            for role in ROLES:
                bindings = copy.deepcopy(self.phase.value['containers'])
                require(bindings[role]['startDispatched'] is False, 'STAGED_START_ALREADY_DISPATCHED')
                bindings[role]['startDispatched'] = True
                self.phase.advance('db-starting', containers=bindings)
                self.guard()
                self.external_guard('run')
                require(not self._cancelled(), 'STAGED_CANCELLED')
                remaining = self.startup_remaining() if self.startup_deadline is not None else 8
                attachment = self.S.Attachment(bindings[role]['id'])
                self.attachments[role] = attachment
                frame = secret.frame(role)
                try:
                    attachment.send(frame, role, self.journal.id, timeout=min(8, remaining))
                finally:
                    frame[:] = b'\0' * len(frame)
                deadline = min(time.monotonic() + 100, time.monotonic() + self.phase.value['expiresAt'] - time.time())
                while True:
                    self.guard()
                    if self.startup_deadline is not None: self.startup_remaining()
                    require(not self._cancelled(), 'STAGED_CANCELLED')
                    value = self.client._inspect('container', bindings[role]['id'])
                    require(config_digest(value) == bindings[role]['configSha256'], 'STAGED_CONTAINER_CONFIG_CHANGED')
                    require(attachment.poll() in (None, 0), 'STAGED_ATTACHMENT_EXITED')
                    if value['State']['Running'] is True and value['State'].get('Health', {}).get('Status') == 'healthy':
                        break
                    require(value['State']['Status'] in ('created', 'running') and time.monotonic() < deadline, 'STAGED_DB_START_FAILED')
                    time.sleep(.2)
            if self.startup_deadline is not None: self.startup_remaining()
            self.phase.advance('db-ready')
            result = self.check()
            self.startup_deadline = None
            return result
        except BaseException:
            try:
                self.stop()
            except BaseException as cleanup_error:
                # Persisted phase/state may have advanced despite a lost fsync
                # acknowledgement. Never say stopped or replay this start.
                raise StagedFailure('STAGED_START_OUTCOME_UNKNOWN',
                    database_stop_confirmed=getattr(cleanup_error, 'databaseStopConfirmed', False),
                    attachments_closed=not self.attachments) from None
            raise
        finally:
            if secret is not None:
                secret.close()

    def check(self):
        self.guard()
        require(self.phase.value['phase'] == 'db-ready' and time.time() < self.phase.value['expiresAt'], 'STAGED_DB_NOT_READY')
        networks, volumes = self.resources()
        state = self.journal.snapshot
        for role in ROLES:
            value = self.client._inspect('container', state['resources']['container'][role])
            self.D.verify_container(value, self.plan, role, self.client.image(role), networks, volumes, running=True)
            require(config_digest(value) == self.phase.value['containers'][role]['configSha256']
                    and value['State'].get('Health', {}).get('Status') == 'healthy', 'STAGED_DB_NOT_HEALTHY')
        self.guard()
        result = self.report()
        if self.startup_deadline is not None: self.startup_remaining()
        if self.lifecycle_callback is not None:
            self.lifecycle_callback(result)
        return result

    def report(self):
        return dict(status='staged-' + self.phase.value['phase'], operationId=self.phase.operation,
                    planSha256=self.phase.plan, phaseRevision=self.phase.value['revision'],
                    runtimeStateSha256=P.digest(self.journal.snapshot), databaseIds={role: row['id'] for role,row in self.phase.value['containers'].items()},
                    servicesReady=False, admissionOpen=False, promotionImplemented=False, deploymentReady=False,
                    databaseVolumeDeletionExecuted=False, temporaryDatabaseOwnersCreated=False,
                    systemdIntegrationVerified=False, databaseStopConfirmed=self.phase.value['phase'] == 'stopped',
                    attachmentsClosed=not self.attachments)

    def promote(self, *_args, **_kwargs):
        P.reject_promotion()

    def stop(self):
        result = None
        try:
            result = self._stop()
        finally:
            # One broken attach process must not strand its peer. Retain only
            # failed handles for an explicit later close; never restart a DB.
            for role, attachment in list(self.attachments.items()):
                try:
                    attachment.close()
                except Exception:
                    continue
                del self.attachments[role]
            if self.attachments:
                raise StagedFailure('STAGED_ATTACHMENT_CLOSE_UNCONFIRMED',
                    database_stop_confirmed=result is not None and result['status'] == 'staged-stopped') from None
        result['attachmentsClosed'] = True
        return result

    def _stop(self):
        self.guard()
        require(self.phase.value is not None and self.phase.value['phase'] != 'claimed', 'STAGED_START_NOT_CLAIMED')
        if self.phase.value['phase'] == 'stopped':
            return self.report()
        self.phase.advance('stopping')
        try:
            # Resolve ONLY original Journal create intents; a lost start response
            # is never another credential dispatch. All identities are rechecked.
            recovery = self.R.Recovery(self.journal, command=self.command)
            recovery._resolve_pending()
            networks, volumes = self.resources(allow_confirmed_absent=True)
            for role, identifier in self.journal.snapshot['resources']['container'].items():
                present = recovery._present('container', self.R.STATE.name(self.journal.id, role), identifier)
                require(present in (None, identifier), 'STAGED_RECORDED_ID_CHANGED')
                if present is None:
                    continue
                value = self.client._inspect('container', identifier)
                binding = self.phase.value['containers'].get(role)
                if binding is None:
                    self.D.verify_container(value, self.plan, role, self.client.image(role), networks, volumes)
                else:
                    require(identifier == binding['id'] and config_digest(value) == binding['configSha256'], 'STAGED_RECOVERY_CONTAINER_CHANGED')
            result = self.R.Recovery(self.journal, command=self.command).run()
            require(result['stopConfirmed'] is True, 'STAGED_STOP_UNCONFIRMED')
            self.phase.advance('stopped')
            return self.report()
        except BaseException:
            self.phase.advance('recovery-required')
            raise

    def serve(self, stop_event):
        """Bounded DB supervision; caller owns signals and original Journal.

        No systemd readiness or promotion is advertised by this library.
        """
        require(hasattr(stop_event, 'is_set') and hasattr(stop_event, 'wait'), 'STAGED_STOP_EVENT')
        self._cancelled = stop_event.is_set
        failed, cancelled, confirmed, db_stopped = False, False, False, False
        try:
            if not stop_event.is_set():
                self.start()
                while not stop_event.wait(10):
                    self.check()
        except Exception as error:
            failed = True
            cancelled = type(error) is ValueError and str(error) == 'STAGED_CANCELLED' and stop_event.is_set()
        finally:
            try:
                if self.phase.value is not None and self.phase.value['phase'] != 'claimed':
                    confirmed = self.stop()['status'] == 'staged-stopped'
                    db_stopped = confirmed
                else:
                    confirmed = not self.journal.snapshot['resources']['container'] and not self.journal.snapshot['resources']['network']
                    db_stopped = confirmed
            except Exception as error:
                confirmed = False
                db_stopped = getattr(error, 'databaseStopConfirmed', False)
            self._cancelled = lambda: False
        return dict(status='staged-owner-stopped' if confirmed and (not failed or cancelled) else 'staged-owner-failed',
                    stopConfirmed=confirmed, databaseStopConfirmed=db_stopped, attachmentsClosed=not self.attachments,
                    outcomeUnknown=not confirmed, stopRequested=stop_event.is_set(),
                    operationFailed=failed and not cancelled, cancelledDuringOperation=cancelled,
                    automaticInProcessRetry=False, servicesReady=False, promotionImplemented=False,
                    systemdIntegrationVerified=False, deploymentReady=False)

    def close(self):
        # Original Journal lifetime belongs to the caller, just like the old runner.
        if not self.closed:
            if self.phase.value is not None and self.phase.value['phase'] != 'claimed':
                self.stop()
            self.closed = True


if __name__ == '__main__':
    print(json.dumps(dict(status='staged-owner-library-only', deploymentReady=False,
                          servicesStarted=False, promotionImplemented=False)))
