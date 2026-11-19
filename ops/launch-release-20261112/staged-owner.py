"""Formal runtime maintenance owner with a once-only service promotion path.

No deployment CLI, no temporary database owners, no volume creation/deletion.
Promotion and bounded admission need authenticated controller callbacks.
The caller supplies independently authenticated runtime pins and owns systemd
selection. Existing published runtime files are never modified by this module.
"""
import ast
import copy
from datetime import datetime, timezone
import hashlib
import importlib.util
import json
import os
import re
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
        # Check tree membership before importing runtime code. The live old
        # directory can already contain its sole mutable admission record.
        # Read RECORD as data from the pinned source; do not require modules
        # which are deliberately loaded only after this first tree check.
        tree = ast.parse(self.files['runtime/linux-admission.py'])
        records = [node.value for node in tree.body if isinstance(node, ast.Assign)
                   and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name)
                   and node.targets[0].id == 'RECORD']
        require(len(records) == 1, 'STAGED_ADMISSION_SOURCE_RECORD')
        self.admission_record = ast.literal_eval(records[0])
        require(type(self.admission_record) is bytes and 0 < len(self.admission_record) <= 4096,
                'STAGED_ADMISSION_SOURCE_RECORD')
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
        return RuntimeInputs._read_file(target)

    @staticmethod
    def _read_file(target, *, dir_fd=None):
        fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=dir_fd)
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
        pending = [(str(self.root), '')]
        while pending:
            directory, prefix = pending.pop()
            with os.scandir(directory) as entries:
                for entry in entries:
                    item = entry.stat(follow_symlinks=False)
                    relative = prefix + entry.name
                    require(entry.name != '__pycache__' and os.path.splitext(entry.name)[1] not in ('.pyc', '.pyo'),
                            'STAGED_RUNTIME_CACHE_FORBIDDEN')
                    if stat.S_ISDIR(item.st_mode):
                        require(item.st_uid == item.st_gid == 0 and not item.st_mode & 0o022, 'STAGED_RUNTIME_DIRECTORY')
                        directories.add(relative)
                        pending.append((entry.path, relative + '/'))
                    else:
                        require(stat.S_ISREG(item.st_mode), 'STAGED_RUNTIME_TREE_TYPE')
                        if relative == 'admission/open.json':
                            require(self.read(relative) == self.admission_record, 'STAGED_ADMISSION_RECORD_INVALID')
                            if hasattr(self, 'modules'):
                                require(self.modules['linux-admission'].RECORD == self.admission_record
                                        and self.modules['linux-admission'].verify() is True, 'STAGED_ADMISSION_RECORD_INVALID')
                            continue
                        observed.add(relative)
        require(observed == set(self.files) and directories == expected_directories, 'STAGED_RUNTIME_TREE_MEMBERS')

    def recheck(self):
        self.verify_tree()
        # This pass holds fresh directory handles, not a cache across requests.
        # Read every file's bytes/metadata as before. Shared ancestors need one
        # checked handle per pass instead of one path walk per file. Compare
        # their path and descriptor identity again before returning.
        parents = {parent for name in self.files for parent in (self.root / name).parents}
        handles = {}
        def identity(info):
            return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid)
        try:
            for parent in sorted(parents, key=lambda p: (len(p.parts), str(p))):
                info = parent.lstat()
                require(stat.S_ISDIR(info.st_mode) and not info.st_mode & 0o022
                        and info.st_uid == info.st_gid == 0, 'STAGED_RUNTIME_DIRECTORY')
                fd = os.open(parent, os.O_PATH | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
                handles[parent] = (fd, identity(info))
                require(identity(os.fstat(fd)) == identity(info), 'STAGED_RUNTIME_DIRECTORY_CHANGED')
            for name, data in self.files.items():
                target = self.root / name
                require(self._read_file(target.name, dir_fd=handles[target.parent][0]) == data,
                        'STAGED_RUNTIME_CHANGED')
            for parent, (fd, expected) in handles.items():
                require(identity(parent.lstat()) == identity(os.fstat(fd)) == expected,
                        'STAGED_RUNTIME_DIRECTORY_CHANGED')
        finally:
            for fd, _ in handles.values(): os.close(fd)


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


def failure_location(error):
    """Only built-in category and sealed source locations; never exception text."""
    types=(TimeoutError,ValueError,TypeError,KeyError,AssertionError,RuntimeError,
           PermissionError,FileNotFoundError,BrokenPipeError,ConnectionResetError,OSError)
    category=next((kind.__name__ for kind in types if type(error) is kind),'Exception')
    files={'staged-owner.py','staged-protocol.py','staged-runner.py','staged_service_entry.py',
           'maintenance_owner_channel.py','linux-docker.py','linux-state.py','linux-start.py'}
    frames=[];trace=error.__traceback__
    while trace is not None:
        name=Path(trace.tb_frame.f_code.co_filename).name
        if name in files:frames.append(dict(module=name,line=trace.tb_lineno))
        trace=trace.tb_next
    return dict(type=category,frames=frames[-8:],exceptionTextReturned=False)


class DbOnlyOwner:
    """Same formal names/volumes, original Journal/Attachment/credential parser.

    Construction never starts anything. The caller holds the original owner
    Journal until close. Promotion preserves its two database IDs and attachments.
    """
    def __init__(self, inputs, journal, operation_id, plan_sha256, *, window_seconds=14400,
                 lifecycle_callback=None, operation_guard=None, startup_timeout=None, promotion_health_callback=None):
        require(type(inputs) is RuntimeInputs and type(window_seconds) is int and 0 < window_seconds <= 14400, 'STAGED_OWNER_INPUT')
        require(lifecycle_callback is None or callable(lifecycle_callback), 'STAGED_LIFECYCLE_CALLBACK')
        require(promotion_health_callback is None or callable(promotion_health_callback), 'STAGED_PROMOTION_HEALTH_CALLBACK')
        self.promotion_health_callback = promotion_health_callback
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
        if self.phase.value is not None and self.phase.value['promotion'] is not None:
            self.plan = self.D.RUNTIME.render_template(journal.id, journal.pin)
        self.window = window_seconds
        self.attachments = {}
        self.materials = []
        self.promotion_guard = None
        self.activation = None
        self.health = None
        self.pid = os.getpid()
        self.closed = False
        self._cancelled = lambda: False
        self.lifecycle_callback, self.operation_guard = lifecycle_callback, operation_guard
        self.startup_timeout, self.startup_deadline = startup_timeout, None
        self.client = self.D.Resources(journal.id, None, journal.pin, self.command)
        # Explicit new DB bootstrap projection; no fabricated proxy, API, or edge.
        self.client._plan = copy.deepcopy(self.plan)
        self.client._containers = {identifier: self.plan['compose']['services'][role]['container_name']
                                   for role, identifier in journal.snapshot['resources']['container'].items()}
        self.guard()
        require(journal.snapshot['runtimeTemplateSha256'] == inputs.pins['template'], 'STAGED_JOURNAL_TEMPLATE')

    def guard(self):
        require(not self.closed, 'STAGED_OWNER_CLOSED')
        require(self.pid == os.getpid(), 'STAGED_OWNER_PROCESS_CHANGED')
        self.journal.recheck()
        expected_open = self.activation is not None and self.activation.expected_open
        require(self.gate.verify() is expected_open, 'STAGED_ADMISSION_STATE_CHANGED' if expected_open else 'STAGED_ADMISSION_OPEN')
        state = self.journal.snapshot
        full = self.phase.value is not None and self.phase.value['promotion'] is not None
        require(set(state['resources']['container']).issubset(P.SERVICES if full else ROLES)
                and set(state['resources']['network']).issubset(P.ALL_NETWORKS if full else NETWORKS)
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
            phase = self.phase.value['phase']
            require(phase in ('db-starting', 'services-starting') and time.time() < self.phase.value['expiresAt'], 'STAGED_CREATE_PHASE')
            kind = args[0]
            name = args[args.index('--name') + 1] if kind == 'container' else args[-1]
            specs = self.plan['compose']['services'] if kind == 'container' else self.plan['networks']
            role = next((role for role, spec in specs.items() if spec.get('container_name', spec.get('name')) == name), None)
            require(role is not None, 'STAGED_CREATE_SCOPE')
            if phase == 'services-starting':
                require(role not in (ROLES if kind == 'container' else NETWORKS), 'STAGED_DATABASE_RECREATE_FORBIDDEN')
            self.journal.begin(kind, role)
        require(args[:2] != ['volume', 'create'] and args[:2] != ['volume', 'rm'], 'STAGED_VOLUME_MUTATION_FORBIDDEN')
        raw = self.D.bounded_command(args, timeout=timeout)
        if creation:
            identifier = self.D.resource_id(raw.decode('ascii').strip())
            self.journal.acknowledge(kind, role, identifier)
        return raw

    def external_guard(self, action):
        if action == 'run' and self.activation is not None and self.activation.runtime is not None:
            self.activation.runtime.guard()
            return
        if self.operation_guard is not None:
            require(self.operation_guard(action) is True, 'STAGED_EXTERNAL_GUARD_REFUSED')
        if action == 'run' and self.phase.value is not None and self.phase.value['promotion'] is not None:
            require(callable(self.promotion_guard) and self.promotion_guard(copy.deepcopy(self.phase.value)) is True,
                    'STAGED_PROMOTION_GATE_REFUSED')
            self.guard()

    def startup_remaining(self):
        remaining = 180 if self.startup_deadline is None else self.startup_deadline - time.monotonic()
        require(remaining > 0, 'STAGED_STARTUP_DEADLINE_EXCEEDED')
        return remaining

    def inspect_many(self, kind, identifiers):
        """One guarded read, with exact membership checked for every result.

        Docker inspect supports multiple identifiers. Never include a write,
        use a partial result, or retain this observation beyond its caller.
        """
        require(kind in ('network', 'volume', 'container', 'image'), 'STAGED_INSPECT_KIND')
        require(type(identifiers) is list and len(identifiers) <= 6
                and all(type(v) is str and v and not v.startswith('-') for v in identifiers)
                and len(set(identifiers)) == len(identifiers), 'STAGED_INSPECT_IDENTIFIERS')
        if not identifiers:
            return {}
        raw = self.command([kind, 'inspect', *identifiers])
        return self.decode_inspections(kind, identifiers, raw)

    def decode_inspections(self, kind, identifiers, raw):
        rows = self.D.RUNTIME.decode(raw, self.D.LIMIT)
        key = 'Name' if kind == 'volume' else 'Id'
        require(type(rows) is list and len(rows) == len(identifiers)
                and all(type(row) is dict and type(row.get(key)) is str for row in rows),
                'STAGED_INSPECT_RESULTS')
        result = {row[key]: row for row in rows}
        require(len(result) == len(rows) and set(result) == set(identifiers), 'STAGED_INSPECT_MEMBERS')
        return result

    def images(self, roles):
        expected = {role: self.plan['compose']['services'][role]['image'] for role in roles}
        values = self.inspect_many('image', list(dict.fromkeys(expected.values())))
        return {role: self.D.verify_image(values[identifier], identifier) for role, identifier in expected.items()}

    def absent_many(self, kind, names):
        require(kind in ('container', 'network') and type(names) is list and 0 < len(names) <= 6
                and all(type(v) is str and v for v in names) and len(set(names)) == len(names),
                'STAGED_ABSENCE_SCOPE')
        raw = self.command([kind, 'ls', *(['--all'] if kind == 'container' else []), '--format', '{{json .}}'])
        require(len(raw) <= self.D.LIMIT, 'STAGED_ABSENCE_LIMIT')
        for line in raw.splitlines():
            row = self.D.RUNTIME.decode(line, self.D.LIMIT)
            actual = row['Names'] if kind == 'container' else row['Name']
            require(actual not in names, 'STAGED_NAME_ALREADY_EXISTS')

    def resource_snapshot(self, network_ids, volume_names):
        """Bracket a fixed read-only group; results stay private until rechecked.

        Only inspect and per-volume peer listing can appear in this group.
        Every Docker call retains local phase/state/cancellation/deadline checks.
        Root authorizes before and after; no create, start, credentials or journal
        write occurs between those grants. Stop-only recovery uses command().
        """
        state = copy.deepcopy(self.journal.snapshot)
        require(network_ids == list(state['resources']['network'].values())
                and volume_names == list(state['resources']['volume'].values()), 'STAGED_RESOURCE_READ_SCOPE')
        require(self.phase.value['phase'] not in ('stopping', 'stopped', 'recovery-required'), 'STAGED_RESOURCE_READ_PHASE')
        queries = ([('networks', ['network', 'inspect', *network_ids])] if network_ids else [])
        queries += [('volumes', ['volume', 'inspect', *volume_names])]
        queries += [(name, ['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + name]) for name in volume_names]
        def check():
            self.guard()
            require(self.journal.snapshot == state and not self._cancelled(), 'STAGED_RESOURCE_READ_CHANGED')
            return self.startup_remaining() if self.startup_deadline is not None else 30
        check(); self.external_guard('run'); check()
        result = {}
        for name, args in queries:
            remaining = check()
            result[name] = self.D.bounded_command(args, timeout=min(30, remaining))
            check()
        self.external_guard('run'); check()
        return result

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
        selected_networks = {role: identifier for role, identifier in state['resources']['network'].items()
                             if present('network', role, identifier)}
        batch = None if allow_confirmed_absent else self.resource_snapshot(
            list(selected_networks.values()), list(state['resources']['volume'].values()))
        network_rows = (self.inspect_many('network', list(selected_networks.values())) if batch is None else
                        self.decode_inspections('network', list(selected_networks.values()), batch['networks']) if selected_networks else {})
        networks = {role: network_rows[identifier] for role, identifier in selected_networks.items()}
        current_containers = {role: identifier for role, identifier in state['resources']['container'].items()
                              if present('container', role, identifier)}
        volume_rows = (self.inspect_many('volume', list(state['resources']['volume'].values())) if batch is None else
                       self.decode_inspections('volume', list(state['resources']['volume'].values()), batch['volumes']))
        volumes = {role: volume_rows[name] for role, name in state['resources']['volume'].items()}
        members = {identifier: self.plan['compose']['services'][role]['container_name'] for role, identifier in current_containers.items()}
        for role, network in networks.items():
            self.D.verify_network(network, self.plan['networks'][role], members)
            require(network['Id'] == state['resources']['network'][role], 'STAGED_NETWORK_ID')
        for role, volume in volumes.items():
            self.D.verify_volume(volume, self.plan['volumes'][role])
            peers = (self.command(['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + volume['Name']])
                     if batch is None else batch[volume['Name']]).decode().split()
            expected = [current_containers[role]] if role in current_containers else []
            require(peers == expected, 'STAGED_FOREIGN_VOLUME_OWNER')
        return networks, volumes

    def bind_created(self, role, value):
        require(value['Id'] == self.journal.snapshot['resources']['container'][role], 'STAGED_CONTAINER_ID')
        bindings = copy.deepcopy(self.phase.value['containers'])
        require(role not in bindings, 'STAGED_CONTAINER_ALREADY_BOUND')
        bindings[role] = dict(id=value['Id'], configSha256=config_digest(value), startDispatched=False)
        self.phase.advance(self.phase.value['phase'], containers=bindings)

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
            self.images(ROLES)
            self.absent_many('container', [self.plan['compose']['services'][role]['container_name'] for role in ROLES])
            self.absent_many('network', [self.plan['networks'][role]['name'] for role in NETWORKS])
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
        if self.phase.value['phase'] == 'services-ready':
            if self.activation is None or self.activation.runtime is None:
                require(time.time() < self.phase.value['expiresAt'], 'STAGED_SERVICE_WINDOW_EXPIRED')
            require(not self._cancelled(), 'STAGED_CANCELLED')
            self.external_guard('run')
            self._check_services()
            if self.activation is not None and self.activation.expected_open:
                self.activation.check()
            result = self.report()
            if self.lifecycle_callback is not None: self.lifecycle_callback(result)
            return result
        require(self.phase.value['phase'] == 'db-ready' and time.time() < self.phase.value['expiresAt'], 'STAGED_DB_NOT_READY')
        # A maintenance callback can spend minutes in guarded backup/migration
        # operations. Honor the runner's stop event at every DB-health guard;
        # otherwise SIGTERM waits for the whole callback and systemd kills it.
        require(not self._cancelled(), 'STAGED_CANCELLED')
        networks, volumes = self.resources()
        state = self.journal.snapshot
        containers = self.inspect_many('container', [state['resources']['container'][role] for role in ROLES])
        images = self.images(ROLES)
        for role in ROLES:
            value = containers[state['resources']['container'][role]]
            self.D.verify_container(value, self.plan, role, images[role], networks, volumes, running=True)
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
                    runtimeStateSha256=P.digest(self.journal.snapshot), databaseIds={role: row['id'] for role,row in self.phase.value['containers'].items() if role in ROLES},
                    servicesReady=self.phase.value['phase'] == 'services-ready',
                    admissionOpen=self.activation is not None and self.activation.expected_open,
                    sameProcessRuntimeHandoff=self.activation is not None and self.activation.runtime is not None,
                    coldStartAuthorized=False,
                    promotionImplemented=True, hostPromotionGatesImplemented=False, deploymentReady=False,
                    databaseVolumeDeletionExecuted=False, temporaryDatabaseOwnersCreated=False,
                    systemdIntegrationVerified=False, databaseStopConfirmed=self.phase.value['phase'] == 'stopped',
                    attachmentsClosed=not self.attachments, materialsClosed=not self.materials)

    def observe_database_quiescence(self):
        """Read both actual DB identities and reject other client/prepared work.

        This proves two bounded observations, not continuous global exclusion.
        The controller must keep its writer controls/lease for coverage and dumps.
        No session is killed and no account or database setting is changed.
        """
        require(self.phase.value is not None and self.phase.value['phase'] == 'db-ready', 'STAGED_DB_OBSERVATION_PHASE')
        before=self.check();observations={}
        sql="""BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT json_build_object(
 'database',current_database(),
 'databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),
 'systemIdentifier',(pg_control_system()).system_identifier::text,
 'serverVersion',current_setting('server_version_num')::int,
 'postmasterStartedAt',to_char(pg_postmaster_start_time() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'observedAt',to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'inRecovery',pg_is_in_recovery(),
 'transactionReadOnly',current_setting('transaction_read_only'),
 'otherClientBackends',(SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend'),
 'preparedTransactions',(SELECT count(*) FROM pg_prepared_xacts WHERE database=current_database()));
COMMIT;"""
        def unique(rows):
            value={}
            for key,item in rows:
                require(key not in value,'STAGED_DB_OBSERVATION_INVALID');value[key]=item
            return value
        for role in ROLES:
            self.external_guard('run');self.guard()
            env=self.plan['compose']['services'][role]['environment']
            identifier=before['databaseIds'][role]
            raw=self.command(['container','exec',identifier,'psql','-X','-qAt','-v','ON_ERROR_STOP=1',
                '-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',sql],timeout=15)
            require(type(raw) is bytes and 0<len(raw)<=16384,'STAGED_DB_OBSERVATION_INVALID')
            try:
                value=json.loads(raw,object_pairs_hook=unique,parse_constant=lambda _:None)
                require(type(value) is dict and set(value)=={'database','databaseOid','systemIdentifier','serverVersion',
                    'postmasterStartedAt','observedAt','inRecovery','transactionReadOnly','otherClientBackends','preparedTransactions'},
                    'STAGED_DB_OBSERVATION_INVALID')
                require(value['database']==env['POSTGRES_DB'] and value['inRecovery'] is False and value['transactionReadOnly']=='on',
                    'STAGED_DB_OBSERVATION_BINDING')
                for key,limit in (('databaseOid',2**32),('systemIdentifier',2**64)):
                    require(type(value[key]) is str and re.fullmatch('[1-9][0-9]{0,19}',value[key]) is not None
                        and 0<int(value[key])<limit,'STAGED_DB_OBSERVATION_IDENTITY')
                require(type(value['serverVersion']) is int and 160000<=value['serverVersion']<170000,'STAGED_DB_OBSERVATION_VERSION')
                dates=[]
                for key in ('postmasterStartedAt','observedAt'):
                    require(type(value[key]) is str and re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z',value[key]) is not None,
                        'STAGED_DB_OBSERVATION_TIME')
                    try:dates.append(datetime.fromisoformat(value[key].replace('Z','+00:00')))
                    except ValueError:raise ValueError('STAGED_DB_OBSERVATION_TIME') from None
                require(dates[0]<=dates[1] and dates[1].tzinfo==timezone.utc,'STAGED_DB_OBSERVATION_TIME')
                for key in ('otherClientBackends','preparedTransactions'):
                    require(type(value[key]) is int and 0<=value[key]<=100000,'STAGED_DB_OBSERVATION_INVALID')
                require(value['otherClientBackends']==0 and value['preparedTransactions']==0,'STAGED_DB_WRITERS_PRESENT')
            except (TypeError,KeyError,json.JSONDecodeError,UnicodeError,OverflowError):
                raise ValueError('STAGED_DB_OBSERVATION_INVALID') from None
            observations[role]=dict(containerId=identifier,**value)
        after=self.check()
        require(after['databaseIds']==before['databaseIds'] and after['runtimeStateSha256']==before['runtimeStateSha256'],
                'STAGED_DB_OBSERVATION_OWNER_CHANGED')
        return dict(format='ido-launch0149-maintenance-database-observation-v1',status='database-snapshots-verified',
            operationId=self.phase.operation,phaseRevision=self.phase.value['revision'],runtimeStateSha256=after['runtimeStateSha256'],
            databases=observations,otherClientsAbsentAtObservations=True,preparedTransactionsAbsent=True,
            crossDatabaseAtomic=False,writerQuiescenceVerified=False,coverageInitialized=False,backupVerified=False,
            databaseWrites=0,sessionsTerminated=0,deploymentReady=False)

    def _promotion_modules(self):
        # Only load files from the already authenticated complete runtime tree.
        names = ('linux-ai-credentials', 'linux-tls', 'linux-release', 'linux-health')
        self.inputs.recheck()
        return {name: load('promotion_' + name, self.inputs.root / 'runtime' / (name + '.py')) for name in names}

    def _inspect_public_mounts(self, role, container, release_files):
        """Read the sealed edge web assets in bounded, read-only groups."""
        service = self.plan['compose']['services'][role]
        if role != 'edge':
            return self.S.inspect_public_mounts(self.command, container, service, release_files)
        prefix = '/candidate-management-web/'
        ident = container['Id']
        expected_argument = ident + ':' + prefix
        # Bind the group to the exact container created by this journal, and
        # to file names authenticated when this runtime tree was opened.
        state = copy.deepcopy(self.journal.snapshot)
        def check():
            self.guard()
            require(not self._cancelled() and self.phase.value['phase'] == 'services-starting'
                    and self.journal.snapshot == state and state['pending'] is None
                    and state['resources']['container'].get(role) == ident, 'STAGED_WEB_READ_SCOPE')
            return self.startup_remaining()

        reads = 0
        checked_at = None
        def reauthorize():
            nonlocal checked_at, reads
            check(); self.external_guard('run'); check()
            reads = 0
            checked_at = time.monotonic()

        def read_asset(args):
            nonlocal reads
            if (len(args) != 4 or args[:2] != ['container', 'cp'] or args[3] != '-'
                    or not args[2].startswith(expected_argument)):
                if reads: reauthorize()
                return self.command(args)
            relative = args[2][len(expected_argument):]
            require(relative and 'management-web/' + relative in self.inputs.files
                    and all(x not in ('', '.', '..') for x in relative.split('/')),
                    'STAGED_WEB_READ_MEMBER')
            if checked_at is None or reads >= 8 or time.monotonic() - checked_at >= 5:
                reauthorize()
            remaining = check()
            raw = self.D.bounded_command(args, timeout=min(30, remaining))
            check()
            reads += 1
            if time.monotonic() - checked_at >= 5:
                reauthorize()
            return raw

        # The authenticated runtime verifier checks the source and readonly
        # destination mount, TAR shape, length and digest of every file.
        result = self.S.inspect_public_mounts(read_asset, container, service, release_files)
        if reads: reauthorize()
        return result

    def _check_services(self):
        require(self.health is not None, 'STAGED_SERVICE_HEALTH_NOT_BOUND')
        networks, volumes = self.resources()
        recorded = self.journal.snapshot['resources']['container']
        require(set(recorded) == set(P.SERVICES), 'STAGED_SERVICES_NOT_READY')
        observed = self.inspect_many('container', list(recorded.values()))
        images = self.images(recorded)
        for role, identifier in recorded.items():
            value = observed[identifier]
            self.D.verify_container(value, self.plan, role, images[role], networks, volumes, running=True)
            require(config_digest(value) == self.phase.value['containers'][role]['configSha256'], 'STAGED_CONTAINER_CONFIG_CHANGED')
            if role in ROLES:
                require(value['State'].get('Health', {}).get('Status') == 'healthy', 'STAGED_DB_NOT_HEALTHY')
        self.inputs.recheck()
        self.health.check_edge(); self.health.check_identity(); self.health.check_agent()
        require(bool(self.health.check_api()), 'STAGED_API_NOT_READY')
        self.guard()

    def _start_service(self, role, credentials, tls, release, health_module):
        require(role in ('edge', 'identity', 'agent', 'api'), 'STAGED_SERVICE_ROLE')
        self.external_guard('run'); self.inputs.recheck(); release.recheck()
        networks, volumes = self.resources()
        value = self.client.create_container(role, networks, volumes)
        self._inspect_public_mounts(role, value, release.report['files'])
        self.bind_created(role, value)
        bindings = copy.deepcopy(self.phase.value['containers'])
        bindings[role]['startDispatched'] = True
        self.phase.advance('services-starting', containers=bindings)
        release.recheck(); self.inputs.recheck()
        self.external_guard('run'); self.guard()
        require(not self._cancelled(), 'STAGED_CANCELLED')
        attachment = self.S.Attachment(value['Id']); self.attachments[role] = attachment
        frame = tls.edge_frame() if role == 'edge' else credentials.frame(role)
        try:
            self.S.validate_frame(frame, role, self.journal.id)
            attachment.send(frame, role, self.journal.id, timeout=min(8, self.startup_remaining()))
        finally:
            frame[:] = b'\0' * len(frame)
        probe = {'edge': self.health.check_edge, 'identity': self.health.check_identity,
                 'agent': self.health.check_agent, 'api': self.health.check_api}[role]
        while True:
            self.guard(); self.external_guard('run'); self.startup_remaining()
            require(not self._cancelled(), 'STAGED_CANCELLED')
            observed = self.client._inspect('container', value['Id'])
            require(config_digest(observed) == bindings[role]['configSha256'] and attachment.poll() in (None, 0),
                    'STAGED_SERVICE_START_FAILED')
            require(observed['State']['Status'] in ('created', 'running'), 'STAGED_SERVICE_START_FAILED')
            if observed['State']['Running'] is True:
                networks, volumes = self.resources()
                bindings = self.phase.value['containers']
                observed_rows = self.inspect_many('container', [binding['id'] for binding in bindings.values()])
                images = self.images(bindings)
                for current_role, binding in bindings.items():
                    current = observed_rows[binding['id']]
                    self.D.verify_container(current, self.plan, current_role, images[current_role], networks, volumes, running=True)
                    require(config_digest(current) == binding['configSha256'], 'STAGED_CONTAINER_CONFIG_CHANGED')
                    if current_role in ROLES:
                        require(current['State'].get('Health', {}).get('Status') == 'healthy', 'STAGED_DB_NOT_HEALTHY')
                try:
                    answer = probe()
                    if (bool(answer) if role == 'api' else answer is None):
                        break
                except health_module.Pending:
                    pass
            time.sleep(.2)

        # Both databases, every registered container configuration and this
        # service's real endpoint were checked in the successful iteration.
        # Only these four successful probes can renew the per-service budget.
        self.guard()
        self.external_guard('run')
        require(not self._cancelled(), 'STAGED_CANCELLED')
        self.startup_remaining()
        if self.promotion_health_callback is not None:
            self.promotion_health_callback(self.report())
        self.startup_remaining()
        self.startup_deadline = self._promotion_deadline()

    def _promotion_deadline(self):
        # A stalled service still has five minutes. The absolute maintenance
        # expiry caps every stage, including the final six-service check.
        remaining = self.phase.value['expiresAt'] - time.time()
        require(remaining > 0, 'STAGED_SERVICE_WINDOW_EXPIRED')
        return time.monotonic() + min(300, remaining)

    def promote(self, evidence=None, *, authenticate=None):
        """Trusted controller binds coverage/restore/migration evidence to this owner.

        A dict of success flags is not a gate. The callable is required before
        the durable claim and every dispatch. It must authenticate real evidence
        and the live maintenance lease; this library never supplies that proof.
        """
        require(P.hash_value(evidence) and callable(authenticate), 'STAGED_PROMOTION_GATE_REQUIRED')
        self.guard()
        require(self.phase.value['phase'] == 'db-ready' and self.phase.value['promotion'] is None
                and set(self.attachments) == set(ROLES), 'STAGED_PROMOTION_LIVE_OWNER_REQUIRED')
        self.check()
        before = copy.deepcopy(self.phase.value)
        require(authenticate(copy.deepcopy(before)) is True, 'STAGED_PROMOTION_GATE_REFUSED')
        self.guard(); require(self.phase.value == before, 'STAGED_PROMOTION_STATE_CHANGED')
        # This fsynced transition is the one-use claim. No failure below can
        # turn it back into db-ready or authorize another credential dispatch.
        self.phase.advance('services-starting', promotion_evidence=evidence)
        self.promotion_guard = authenticate
        self.startup_deadline = self._promotion_deadline()
        self.plan = self.D.RUNTIME.render_template(self.journal.id, self.journal.pin)
        self.client._plan = copy.deepcopy(self.plan)
        try:
            self.external_guard('run'); self.inputs.recheck()
            roles = ('edge', 'identity', 'agent', 'api')
            self.images(roles)
            self.absent_many('container', [self.plan['compose']['services'][role]['container_name'] for role in roles])
            self.absent_many('network', [self.plan['networks'][role]['name'] for role in ('edge', 'backend', 'ai-egress')])
            modules = self._promotion_modules()
            self.external_guard('run')
            secret = modules['linux-ai-credentials'].read_credentials(self.journal.id); self.materials.append(secret)
            tls = modules['linux-tls'].read_tls(self.journal.id, self.journal.pin); self.materials.append(tls)
            release = modules['linux-release'].verify_release_inputs(self.journal.id, self.journal.pin); self.materials.append(release)
            self.health = modules['linux-health'].EdgeHealth(self.journal.id, tls)
            for role in ('edge', 'backend'):
                self.client.create_network(role)
            self._start_service('edge', secret, tls, release, modules['linux-health'])
            networks, _ = self.resources()
            self.client.bind_running_edge(self.phase.value['containers']['edge']['id'], networks)
            self.plan = self.client.plan
            # Completing the proxy configuration must not change either DB spec.
            db = database_plan(self.D.RUNTIME, self.journal.id, self.journal.pin)
            require(all(self.plan['compose']['services'][role] == db['compose']['services'][role] for role in ROLES),
                    'STAGED_PROMOTION_DATABASE_SPEC_CHANGED')
            self.client.create_network('ai-egress')
            for role in ('identity', 'agent', 'api'):
                self._start_service(role, secret, tls, release, modules['linux-health'])
            self._check_services(); self.external_guard('run'); self.startup_remaining()
            self._close_materials()
            self.journal.status('ready')
            self.phase.advance('services-ready')
            result = self.report()
            # Full service health and the live authority were just verified.
            # Publish that completed check before the caller starts another
            # expensive acceptance pass; never notify for partial promotion.
            if self.lifecycle_callback is not None: self.lifecycle_callback(result)
            return result
        except BaseException:
            try: self.stop()
            except BaseException as cleanup_error:
                raise StagedFailure('STAGED_PROMOTION_OUTCOME_UNKNOWN',
                    database_stop_confirmed=getattr(cleanup_error, 'databaseStopConfirmed', False),
                    attachments_closed=not self.attachments) from None
            raise
        finally:
            self.startup_deadline = None

    def _close_materials(self):
        for material in list(reversed(self.materials)):
            try: material.close()
            except Exception: continue
            self.materials.remove(material)
        require(not self.materials, 'STAGED_PRIVATE_MATERIAL_CLOSE_UNCONFIRMED')

    def stop(self):
        result = None
        try:
            if self.activation is not None:
                self.activation.close()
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
            try: self._close_materials()
            except Exception:
                raise StagedFailure('STAGED_PRIVATE_MATERIAL_CLOSE_UNCONFIRMED',
                    database_stop_confirmed=result is not None and result['status'] == 'staged-stopped',
                    attachments_closed=not self.attachments) from None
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
                    if role in ROLES:
                        self.D.verify_container(value, self.plan, role, self.client.image(role), networks, volumes)
                    else:
                        # Pending create was authenticated by original Recovery.
                        # Proxy-dependent config may be unavailable after edge loss;
                        # retain the original name/image/labels stop-only contract.
                        recovery._container(identifier, role)
                else:
                    require(identifier == binding['id'] and config_digest(value) == binding['configSha256'], 'STAGED_RECOVERY_CONTAINER_CHANGED')
            result = self.R.Recovery(self.journal, command=self.command).run()
            require(result['stopConfirmed'] is True, 'STAGED_STOP_UNCONFIRMED')
            self.phase.advance('stopped')
            return self.report()
        except BaseException:
            self.phase.advance('recovery-required')
            raise

    def serve(self, stop_event, *, maintenance=None):
        """One owner for maintenance and service supervision; caller owns signals.

        The trusted maintenance callback performs backup/migration then promotes.
        No callback is supplied by the standalone, still-disabled host CLI.
        """
        require(hasattr(stop_event, 'is_set') and hasattr(stop_event, 'wait'), 'STAGED_STOP_EVENT')
        require(maintenance is None or callable(maintenance), 'STAGED_MAINTENANCE_CALLBACK')
        self._cancelled = stop_event.is_set
        failed, cancelled, confirmed, db_stopped = False, False, False, False
        operation_error, cleanup_error = None, None
        try:
            if not stop_event.is_set():
                self.start()
                if maintenance is not None and not stop_event.is_set():
                    maintenance(self)
                    require(self.phase.value['phase'] == 'services-ready', 'STAGED_MAINTENANCE_DID_NOT_PROMOTE')
                    self.check()
                while not stop_event.wait(10):
                    self.check()
        except Exception as error:
            failed = True
            operation_error = failure_location(error)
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
                cleanup_error = failure_location(error)
                db_stopped = getattr(error, 'databaseStopConfirmed', False)
            self._cancelled = lambda: False
        return dict(status='staged-owner-stopped' if confirmed and (not failed or cancelled) else 'staged-owner-failed',
                    stopConfirmed=confirmed, databaseStopConfirmed=db_stopped, attachmentsClosed=not self.attachments,
                    outcomeUnknown=not confirmed, stopRequested=stop_event.is_set(),
                    operationFailed=failed and not cancelled, cancelledDuringOperation=cancelled,
                    operationError=operation_error, cleanupError=cleanup_error,
                    automaticInProcessRetry=False, servicesReady=False, promotionImplemented=True,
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
