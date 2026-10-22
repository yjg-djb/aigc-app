"""Real R11 deployment lease and stop boundary. Authenticated loader only.

Uses the existing deployment lock, pinned unit/state algorithms, and runtime
bytes verified by the pure R11 derivation. Never restores a source database.
No standalone command and no permissive default host adapter.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import sys
import time
import types

ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
HISTORICAL_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
PRIVATE = '/var/lib/ido-ai-deployment-' + ID
BEFORE = '/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review11-20261021-v1'
OLD_TEMPLATE = 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6'
NEW_TEMPLATE = 'dee81e8dcc22b6c51176e694ef005d33f9507d861aae9d2b7903ff2fa445e64e'
PARENT = '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0'
RETENTION = 'ido-creation-review10-retention-' + ID
RETENTION_SCRIPT_SHA = 'c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2'
RETENTION_UNIT_PINS = {
    'service': 'c06699056c392fd6ac67f23e24996a870571b5292adaa8f738e9fc6d14f7fbc8',
    'timer': 'bc9fa470cd2e668f626bd39d52a986f69b31d0c60744f7c0a06ba6d64812e46a',
}
IDENTITY_SQL = ("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='10s'; "
    "SELECT json_build_object('database',current_database(),'systemIdentifier',"
    "(SELECT system_identifier::text FROM pg_control_system()),'databaseOid',"
    "(SELECT oid::text FROM pg_database WHERE datname=current_database())); ROLLBACK;")
HEX = re.compile('[a-f0-9]{64}')


class HostRefused(Exception):
    pass


def require(ok, code='REFUSED'):
    if ok is not True:
        raise HostRefused('REVIEW11_HOST_' + code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def module(name, raw, path):
    result = types.ModuleType(name)
    result.__file__ = str(path)
    sys.modules[name] = result
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


class DeploymentLease:
    """The real shared old deployment lock is held throughout both new journals."""
    def __init__(self, common, *, wait_for_handoff=False):
        self.closed, self._pid = False, os.getpid()
        self.C = common
        require(type(wait_for_handoff) is bool, 'LEASE_WAIT_SCOPE')
        require(str(common.PRIVATE) == PRIVATE and common.ID == ID, 'COMMON_BINDING')
        common.target()
        os.umask(0o077)
        self.initial_raw = common.read(common.PRIVATE / 'progress.json', mode=0o600)
        self.initial = json.loads(self.initial_raw)
        require(self.initial['revision'] == 289 and self.initial['phase'] == 'opened'
                and self.initial.get('format') == 'ido-ai-deployment-progress-v1'
                and self.initial.get('executionId') == ID
                and type(self.initial.get('manifestSha256')) is str
                and HEX.fullmatch(self.initial['manifestSha256']) is not None, 'HISTORICAL_PROGRESS')
        if wait_for_handoff:
            # Persistent timers may fire while the switch is saving its final
            # receipt. Wait for the same existing lock; never retry SQL or an
            # action, never create another lock or renew a cutover window.
            import fcntl
            self.progress = common.Progress.__new__(common.Progress)
            self.progress.fd = os.open(common.PRIVATE / 'lock',
                os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
            try:
                identity = self._lock_identity()
                last = time.monotonic_ns()
                deadline = last + 30_000_000_000
                while True:
                    now = time.monotonic_ns()
                    require(last <= now < deadline and self._lock_identity() == identity, 'LEASE_WAIT')
                    last = now
                    try:
                        fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        time.sleep(0.1)
                self.progress.path = common.PRIVATE / 'progress.json'
                self.progress.value = json.loads(common.read(self.progress.path, mode=0o600))
            except BaseException:
                self.progress.close()
                raise HostRefused('REVIEW11_HOST_HANDOFF_LOCK') from None
        else:
            self.progress = common.Progress(self.initial['manifestSha256'])
        try:
            self.identity = self._lock_identity()
            self.recheck()
        except BaseException:
            self.progress.close()
            raise HostRefused('REVIEW11_HOST_LEASE_ACQUIRE') from None

    def _lock_identity(self):
        meta = os.fstat(self.progress.fd)
        named = (self.C.PRIVATE / 'lock').lstat()
        require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and meta.st_nlink == 1
                and stat.S_IMODE(meta.st_mode) == 0o600 and meta.st_size == 0
                and (meta.st_dev, meta.st_ino) == (named.st_dev, named.st_ino), 'LOCK')
        return meta.st_dev, meta.st_ino

    def recheck(self):
        require(not self.closed and os.getpid() == self._pid, 'LEASE_OWNER')
        require(self._lock_identity() == self.identity and self.progress.value == self.initial
                and self.C.read(self.C.PRIVATE / 'progress.json', mode=0o600) == self.initial_raw, 'LEASE_CHANGED')
        return True

    def close(self):
        if not self.closed:
            self.closed = True
            self.progress.close()


def host_class(base):
    """base is the sealed historical Switch; only selection/worker/web helpers reused."""
    base.BEFORE, base.AFTER = BEFORE, AFTER
    base.OLD_MANIFEST, base.OLD_TEMPLATE, base.NEW_TEMPLATE = PARENT, OLD_TEMPLATE, NEW_TEMPLATE

    class HostRuntime(base.Switch):
        def __init__(self, common, prepared, library_sources, lease, actions=None):
            self.C, self.prepared, self.shared_lease = common, prepared, lease
            require(lease.C is common and lease.recheck() is True, 'LEASE_BINDING')
            self.progress = lease.progress
            self.sources = dict(library_sources)
            self.actions = actions
            self.actionlog = actions
            self.deadline_ns = None
            self.cleanup_mode = False
            self.folder = common.PRIVATE / 'creation-review11-switch-20261022-v1'
            self._recorded = {}
            self._last_clock = time.monotonic_ns()
            self.verify_delivery(staged=False)
            raw = self.sources['designer-orders/maintenance-state-transition.py']
            require(raw.count(HISTORICAL_AUTHORITY.encode()) == 1, 'TRANSITION_SOURCE')
            self.sources['designer-orders/maintenance-state-transition.py'] = raw.replace(
                HISTORICAL_AUTHORITY.encode(), AUTHORITY.encode())
            self.source_pins = {name: sha(value) for name, value in self.sources.items()}
            self.units = self.module('mobile-candidate/session-review-unit-switch.py')
            self.units.BEFORE, self.units.AFTER = BEFORE, AFTER
            binding = self.module('mobile-candidate/session-review-runtime-binding.py')
            self.binding_module = binding
            self.binding = binding.RuntimeBinding(common, None, self.units)
            self.worker = self.module('mobile-candidate/session-review-transition-worker.py')
            loaded = self.worker.load_sources(self.worker_sources(False))
            reader = self.module('mobile-candidate/session-review-host.py')
            reader.TEMPLATES = {'before': OLD_TEMPLATE, 'after': NEW_TEMPLATE}
            self.reader = reader.StateReader({'before': loaded['old-state'], 'after': loaded['new-state']})
            self.runtimes, self.gates = {}, {}
            for key, root, files in (
                ('before', BEFORE, prepared.parent_files), ('after', AFTER, prepared.expected_files),
            ):
                self.runtimes[key] = {'manifest': json.loads(files['ai-deployment-manifest.json']),
                    'template': json.loads(files['runtime/linux-runtime-template.json']), 'state': self.reader.states[key]}
                self.gates[key] = module('review11_gate_' + key, files['runtime/linux-admission.py'],
                    Path(root) / 'runtime/linux-admission.py')
                require(self.gates[key].DIRECTORY == Path(root) / 'admission', 'GATE_PATH')
            self.health_module = self.module('mobile-candidate/session-review-health.py')
            self.health = self.health_module.RuntimeHealth(common, self.binding, self.runtimes,
                self.reader.read, self.admission)
            database = self.module('mobile-candidate/session-review-database.py')
            self.db = database.Database.__new__(database.Database)
            self.db.C, self.db.runtimes, self.db.read_state = common, self.runtimes, self.reader.read
            self.db.guard, self.db.allowed = self.lease, {}
            tls = self.module('designer-workspace/rollout-switch.py')
            require(tls.STARTUP_TLS_PROGRAM.count('RESERVE = 1800') == 1, 'TLS_SOURCE')
            self.tls_program = tls.STARTUP_TLS_PROGRAM.replace('RESERVE = 1800', 'RESERVE = 3600')

        def module(self, name):
            require(sha(self.sources[name]) == self.source_pins[name], 'SOURCE_CHANGED')
            value = module('review11_' + Path(name).stem.replace('-', '_'), self.sources[name],
                Path('/sealed-review11') / name)
            if hasattr(value, 'AUTHORITY'):
                require(value.AUTHORITY in (HISTORICAL_AUTHORITY, AUTHORITY), 'ALGORITHM_AUTHORITY')
                value.AUTHORITY = AUTHORITY
            return value

        def worker_sources(self, reverse):
            # Same pinned transition algorithm as base, but read authenticated in-memory
            # candidate bytes during preparation before its directory exists.
            a, b = ('after', 'before') if reverse else ('before', 'after')
            folders = {'before': BEFORE, 'after': AFTER}
            templates = {'before': OLD_TEMPLATE, 'after': NEW_TEMPLATE}
            files = {'before': self.prepared.parent_files, 'after': self.prepared.expected_files}
            raw = self.sources['designer-orders/maintenance-state-transition.py']
            for key, old, new in (
                ('BEFORE', '41484d9577a4d5bb8c71235a73f5c1bcf62f73de7f6854bb85f708310cd8a8a0', templates[a]),
                ('AFTER', '2f10cc8d26e25def6d89d9a39abdb1460e82e64f8c260e54a400a0571ec38886', templates[b]),
            ):
                marker = (key + ' = ' + repr(old)).encode()
                require(raw.count(marker) == 1, 'TRANSITION_MARKER')
                raw = raw.replace(marker, (key + ' = ' + repr(new)).encode())
            values = {'old-runtime': files[a]['runtime/linux-runtime.py'],
                'new-runtime': files[b]['runtime/linux-runtime.py'],
                'old-state': files[a]['runtime/linux-state.py'], 'new-state': files[b]['runtime/linux-state.py'],
                'transition': raw, 'channel': self.sources['mobile-candidate/session-review-transition-channel.py']}
            self.worker.PINS = {key: (Path(folders[a if key.startswith('old-') else b]) / 'runtime' /
                ('linux-' + key.split('-')[1] + '.py') if key.endswith(('-runtime', '-state'))
                else Path('/verified-memory') / (key + '.py'), sha(value)) for key, value in values.items()}
            self.worker.load_sources(values)
            return values

        def lease(self):
            return self.shared_lease.recheck()

        def admission(self):
            # Read-only preflight may run before the new public runtime is staged.
            # A missing candidate is accepted only while the fixed old runtime is selected.
            root = Path(AFTER)
            self.C.directory(root.parent)
            try:
                root.lstat()
            except FileNotFoundError:
                require(self.selected() == 'before', 'UNSTAGED_SELECTED')
                return self.gates['before'].verify()
            return super().admission()

        def https(self, method, path, limit=65536):
            require(method == 'GET' and path in ('/api/health', '/api/health/ready')
                    and type(limit) is int and 1 <= limit <= 65536, 'HTTP_SCOPE')
            self.lease()
            connection = self.health_module.LocalHTTPS('staging.fcztcx.com', timeout=15,
                context=ssl.create_default_context())
            try:
                connection.request('GET', '/mobile-candidate/app-api' + path,
                    headers={'Host': 'staging.fcztcx.com', 'Connection': 'close', 'Accept-Encoding': 'identity'})
                response = connection.getresponse()
                raw = response.read(limit + 1)
                require(len(raw) <= limit, 'HTTP_LIMIT')
                self.lease()
                return response.status, raw
            finally:
                connection.close()

        def preflight_tls(self):
            self.lease()
            roots = [BEFORE, BEFORE]
            proof = json.loads(self.C.command(['/usr/bin/python3', '-I', '-B', '-c', self.tls_program,
                json.dumps(roots), ID, AUTHORITY], timeout=45, limit=4096))
            require(proof.get('status') == 'startup-tls-verified' and proof['runtimes'] == roots
                    and proof['authoritySha256'] == AUTHORITY and proof['minimumRemainingSeconds'] == 7 * 86400
                    and proof['operationReserveSeconds'] == 3600, 'TLS')
            return proof

        def preflight_credentials(self):
            self.lease()
            parser = module('review11_preflight_credentials', self.prepared.parent_files['runtime/linux-credentials.py'],
                Path(BEFORE) / 'runtime/linux-credentials.py')
            raw = bytearray(self.C.systemd_secret('runtime', 'decrypt', self.C.read(
                Path('/etc/ido-mobile-candidate-v1/runtime.cred'), 16384, mode=0o400)))
            parsed = None
            try:
                parsed = parser.parse_credentials(raw, ID)
                self.lease()
                return True
            finally:
                raw[:] = b'\0' * len(raw)
                if parsed is not None:
                    parsed.close()

        def verify_release_inputs(self):
            self.verify_delivery()
            for root in (BEFORE, AFTER):
                program = ('import importlib.util,json;from pathlib import Path;'
                    'p=Path(' + repr(root) + ')/"runtime/linux-release.py";'
                    's=importlib.util.spec_from_file_location("review11_release",p);'
                    'm=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
                    'r=m.verify_release_inputs(' + repr(ID) + ',' + repr(AUTHORITY) + ');'
                    'print(json.dumps(r.recheck()));r.close()')
                proof = json.loads(self.C.command(['/usr/sbin/runuser', '-u', 'ecs-user', '--',
                    '/usr/bin/python3', '-I', '-B', '-c', program], timeout=30, limit=65536))
                require(proof['status'] == 'public-release-inputs-verified' and proof['credentialsRead'] is False
                        and proof['dockerActionsExecuted'] is False, 'RELEASE_INPUTS')
            return True

        def guard(self, action='select'):
            self.lease()
            now = time.monotonic_ns()
            require(now >= self._last_clock, 'CLOCK')
            self._last_clock = now
            require(self.deadline_ns is not None and (self.cleanup_mode or now < self.deadline_ns), 'WINDOW')
            require(not self.cleanup_mode or action not in ('start', 'open'), 'CLEANUP_CANNOT_START')
            require(self.actions is not None and self.actionlog is self.actions
                    and self.actions.recheck() is True, 'ACTION_LOG')
            return True

        def verify_delivery(self, staged=True):
            self.lease()
            self.prepared.recheck()
            if hasattr(self, 'source_pins'):
                require({name: sha(value) for name, value in self.sources.items()} == self.source_pins, 'SOURCE_CHANGED')
            require(sha(self.prepared.parent_files['ai-deployment-manifest.json']) == PARENT
                    and sha(self.prepared.parent_files['runtime/linux-runtime-template.json']) == OLD_TEMPLATE
                    and sha(self.prepared.expected_files['runtime/linux-runtime-template.json']) == NEW_TEMPLATE,
                    'RUNTIME_PINS')
            if staged:
                for name, raw in self.prepared.expected_files.items():
                    require(self.C.read(Path(AFTER) / name, mode=0o444) == raw, 'CANDIDATE_CHANGED')
            return True

        def systemctl(self, *args, timeout=30):
            self.lease()
            return self.C.command(['/usr/bin/systemctl', *args], timeout=timeout, limit=32768)

        def record(self, name, value):
            # Historical selector supplies a public owner-state receipt to the
            # surrounding already-claimed action; no second dispatch is hidden here.
            require(name in ('new-selected', 'old-selected') and name not in self._recorded, 'RECORD')
            self.guard()
            require(type(value) is dict and set(value) == {'state'} and value['state'] == self.reader.read(), 'RECORD_STATE')
            self._recorded[name] = sha(canonical(value))

        def close_gates(self):
            self.guard()
            for gate in self.gates.values():
                if gate.verify():
                    (gate.DIRECTORY / 'open.json').unlink()
                    self.C.fsync_directory(gate.DIRECTORY)
                require(gate.verify() is False, 'ENTRY_CLOSE')
            self.guard()
            return True

        def verify_retention(self, stopped=False):
            self.lease()
            root = Path('/etc/systemd/system')
            script = self.C.PRIVATE / 'creation-review10-switch-20261020-v1/maintenance.py'
            require(sha(self.C.read(script, mode=0o400)) == RETENTION_SCRIPT_SHA, 'RETENTION_SCRIPT')
            states = {}
            for kind, expected in RETENTION_UNIT_PINS.items():
                path = root / (RETENTION + '.' + kind)
                require(sha(self.C.read(path, mode=0o644)) == expected, 'RETENTION_UNIT')
                fields = self.systemctl('show', RETENTION + '.' + kind,
                    '--property=FragmentPath,DropInPaths,NeedDaemonReload,ActiveState,SubState,MainPID,ControlPID,UnitFileState').decode()
                rows = [line.split('=', 1) for line in fields.strip().splitlines()]
                state = dict(rows)
                require(len(rows) == len(state) and state['FragmentPath'] == str(path)
                        and state['DropInPaths'] == '' and state['NeedDaemonReload'] == 'no', 'RETENTION_EFFECTIVE_UNIT')
                states[kind] = state
            require(states['service']['ActiveState'] in ('inactive', 'failed')
                    and states['service']['MainPID'] == states['service']['ControlPID'] == '0', 'RETENTION_BUSY')
            expected = ('disabled', 'inactive') if stopped else ('enabled', 'active')
            require((states['timer']['UnitFileState'], states['timer']['ActiveState']) == expected, 'RETENTION_TIMER')
            return True

        def stop_retention(self):
            self.guard()
            self.verify_retention()
            self.systemctl('disable', '--now', RETENTION + '.timer')
            self.verify_retention(stopped=True)
            return True

        def stop_runtime(self):
            self.guard()
            require(all(g.verify() is False for g in self.gates.values()), 'ENTRY_OPEN')
            self.verify_retention(stopped=True)
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self.stopped()
            return True

        def emergency_close(self):
            # The controller has already claimed this independent stop-only action.
            # Closing an already closed gate is observation, never a new start.
            require(self.cleanup_mode is True, 'EMERGENCY_MODE')
            return self.close_gates()

        def _emergency_runtime_binding(self):
            self.binding.baseline_units()
            U = self.units
            for unit in U.UNITS:
                folder = U.ROOT / (unit + '.d')
                self.C.directory(folder)
                require({p.name for p in folder.iterdir()} == {U.THEME, U.DROPIN}, 'EMERGENCY_DROPINS')
                require(self.C.read(folder / U.DROPIN, mode=0o644) in
                        (U.dropins(BEFORE)[unit], U.dropins(AFTER)[unit]), 'EMERGENCY_DROPIN')
                raw = self.systemctl('show', unit,
                    '--property=FragmentPath,DropInPaths,NeedDaemonReload,ExecStart,ExecStopPost', '--all')
                rows = [line.split('=', 1) for line in raw.decode('ascii').splitlines()]
                value = dict(rows)
                require(len(rows) == len(value) and set(value) in (
                    {'FragmentPath', 'DropInPaths', 'NeedDaemonReload', 'ExecStart', 'ExecStopPost'},
                    {'FragmentPath', 'DropInPaths', 'NeedDaemonReload', 'ExecStart'}), 'EMERGENCY_UNIT_FIELDS')
                require(value['FragmentPath'] == str(U.ROOT / unit)
                        and value['DropInPaths'].split() == [str(folder / U.THEME), str(folder / U.DROPIN)]
                        and value['NeedDaemonReload'] in ('yes', 'no'), 'EMERGENCY_UNIT_ORIGIN')
                matches = 0
                for root in (BEFORE, AFTER):
                    runner = '/usr/bin/python3 -I -B ' + root + '/runtime/linux-runner.py'
                    suffix = ' ' + ID + ' ' + AUTHORITY
                    try:
                        self.binding_module.verify_command(value['ExecStart'], runner +
                            (' --run' if unit == U.MAIN else ' --recover') + suffix)
                        self.binding_module.verify_command(value.get('ExecStopPost', ''),
                            runner + ' --recover' + suffix if unit == U.MAIN else None)
                    except ValueError:
                        continue
                    matches += 1
                require(matches == 1, 'EMERGENCY_CACHED_COMMAND')
            return True

        def _emergency_retention_binding(self):
            R = self.runtime_component
            R._verify_old_retention(self)
            assets = R._retention_assets(self, self.controller_entry)
            for path, (raw, mode) in assets.items():
                self.C.directory(path.parent)
                if R._asset_present(path):
                    require(self.C.read(path, mode=mode) == raw, 'EMERGENCY_RETENTION_FILE')
            result = {}
            for name in (RETENTION, R.RETENTION):
                for kind in ('timer', 'service'):
                    path = Path('/etc/systemd/system') / (name + '.' + kind)
                    fields = 'LoadState,FragmentPath,DropInPaths,NeedDaemonReload,ActiveState,SubState'
                    if kind == 'service':
                        fields += ',MainPID,ControlPID'
                    rows = [line.split('=', 1) for line in self.systemctl('show', name + '.' + kind,
                        '--all', '--property=' + fields).decode('ascii').splitlines()]
                    value = dict(rows)
                    require(len(rows) == len(value) and set(value) == set(fields.split(',')), 'EMERGENCY_RETENTION_FIELDS')
                    if value['LoadState'] == 'not-found':
                        require(name == R.RETENTION and value['FragmentPath'] == '' and value['DropInPaths'] == ''
                                and value['ActiveState'] == 'inactive' and value['SubState'] == 'dead'
                                and (kind == 'timer' or value['MainPID'] == value['ControlPID'] == '0'),
                                'EMERGENCY_RETENTION_ABSENCE')
                    else:
                        require(value['LoadState'] == 'loaded' and value['FragmentPath'] == str(path)
                                and value['DropInPaths'] == '' and value['NeedDaemonReload'] in ('yes', 'no')
                                and R._asset_present(path), 'EMERGENCY_RETENTION_ORIGIN')
                    result[(name, kind)] = value
            return result

        def emergency_stop(self):
            require(self.cleanup_mode is True, 'EMERGENCY_MODE')
            self.guard()
            require(all(g.verify() is False for g in self.gates.values()), 'ENTRY_OPEN')
            # Only pinned units, including known partial selection/install states.
            # No daemon reload, database adoption, start, restore or gate opening.
            self._emergency_runtime_binding()
            states = self._emergency_retention_binding()
            for name in (RETENTION, self.runtime_component.RETENTION):
                path = Path('/etc/systemd/system') / (name + '.timer')
                if self.runtime_component._asset_present(path):
                    self.systemctl('disable', name + '.timer')
                if states[(name, 'timer')]['LoadState'] == 'loaded':
                    self.systemctl('stop', name + '.timer')
                if states[(name, 'service')]['LoadState'] == 'loaded':
                    self.systemctl('stop', name + '.service', timeout=120)
            self.systemctl('stop', *self.units.UNITS, timeout=630)
            self._emergency_runtime_binding()
            stopped = self._emergency_retention_binding()
            require(all(v['ActiveState'] in ('inactive', 'failed')
                        and (kind == 'timer' or v['MainPID'] == v['ControlPID'] == '0')
                        for (_, kind), v in stopped.items()), 'EMERGENCY_RETENTION_BUSY')
            require(all(g.verify() is False for g in self.gates.values())
                    and self.health.verify_all_stopped() is True, 'EMERGENCY_WRITERS')
            self.guard()
            return True

        def stopped(self):
            # This check allows the deliberately isolated maintenance DB owners;
            # the separate boundary verifies their exact claims and storage specs.
            self.guard()
            require(all(g.verify() is False for g in self.gates.values()), 'ENTRY_OPEN')
            self.verify_retention(stopped=True)
            require(self.health.verify_all_stopped() is True, 'WRITERS_NOT_STOPPED')
            self.guard()
            return True

        def capture_database_identities(self):
            """Both identities captured before stopping, while old binding is verified."""
            self.lease()
            require(self.selected() == 'before' and self.health.verify_ready('before', True) is True, 'PARENT_NOT_READY')
            before = self.reader.read()
            result = {}
            for role, user, database in (('app-db', 'postgres', 'ido_mobile_candidate_' + ID),
                                        ('identity-db', 'keycloak', 'keycloak')):
                bound = self.db.binding_role(before, role)
                cid = before['resources']['container'][role]
                require(type(bound) is tuple and bound[0] == cid and type(cid) is str
                        and HEX.fullmatch(cid) is not None, 'DATABASE_ID')
                value = self.C.inspect('container', cid)
                expected = self.runtimes['before']['template']['compose']['services'][role]
                volume = before['resources']['volume'][role]
                require(value['Id'] == cid and value['Image'] == expected['image']
                        and value['State']['Running'] is True and value['State']['Restarting'] is False
                        and any(m.get('Name') == volume and m.get('Destination') == '/var/lib/postgresql/data'
                                and m.get('Type') == 'volume' and m.get('RW') is True for m in value['Mounts']), 'DATABASE_BINDING')
                raw = self.C.docker(['exec', '-i', '--user', 'postgres', cid, 'psql', '-X', '--no-password',
                    '-h', '/var/run/postgresql', '-U', user, '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1',
                    '-v', 'VERBOSITY=sqlstate'], IDENTITY_SQL.encode(), timeout=20, limit=2048)
                identity = json.loads(raw)
                require(type(identity) is dict and set(identity) == {'database', 'systemIdentifier', 'databaseOid'}
                        and identity['database'] == database
                        and all(type(identity[k]) is str and re.fullmatch('[0-9]{1,20}', identity[k])
                                for k in ('systemIdentifier', 'databaseOid')), 'DATABASE_IDENTITY')
                if role == 'app-db':
                    require(identity['systemIdentifier'] == '7683155203019587622' and identity['databaseOid'] == '16384',
                        'APP_DATABASE_IDENTITY')
                # The strict binding excludes advancing health-log timestamps
                # and normalizes mount order, while retaining storage/config
                # identity. Do not reintroduce a raw-inspect ordering check.
                require(self.reader.read() == before and self.db.binding_role(before, role) == bound,
                        'DATABASE_CHANGED')
                result[role] = identity
            require(self.health.verify_ready('before', True) is True and self.reader.read() == before, 'PARENT_CHANGED')
            self.lease()
            return result

        def verify_startup_tls(self):
            self.lease()
            self.verify_delivery()
            proof = json.loads(self.C.command(['/usr/bin/python3', '-I', '-B', '-c', self.tls_program,
                json.dumps([BEFORE, AFTER]), ID, AUTHORITY], timeout=45, limit=4096))
            require(proof.get('status') == 'startup-tls-verified' and proof['runtimes'] == [BEFORE, AFTER]
                    and proof['authoritySha256'] == AUTHORITY and proof['minimumRemainingSeconds'] == 7 * 86400
                    and proof['operationReserveSeconds'] == 3600, 'TLS')
            if hasattr(self, '_tls'):
                require(self._tls == proof, 'TLS_CHANGED')
            self._tls = proof
            return proof

        def credentials(self):
            self.guard()
            parser = module('review11_bound_credentials', self.prepared.parent_files['runtime/linux-credentials.py'],
                Path(BEFORE) / 'runtime/linux-credentials.py')
            cipher = self.C.read(Path('/etc/ido-mobile-candidate-v1/runtime.cred'), 16384, mode=0o400)
            secret = bytearray(self.C.systemd_secret('runtime', 'decrypt', cipher))
            original = None
            try:
                original = parser.parse_credentials(secret, ID)
                self.guard()
                host = self
                class BoundCredentials:
                    execution_id = host.execution_id
                    def frame(self, role):
                        require(role in ('app-db', 'identity-db'), 'CREDENTIAL_ROLE')
                        host.guard()
                        return original.frame(role)
                    def close(self):
                        original.close()
                return BoundCredentials()
            except BaseException:
                if original is not None:
                    original.close()
                raise HostRefused('REVIEW11_HOST_CREDENTIAL_REFUSED') from None
            finally:
                secret[:] = b'\0' * len(secret)

        def open_entry(self, key):
            require(key in ('before', 'after'), 'OPEN_TARGET')
            self.guard('open')
            require(self.selected() == key and self.health.verify_ready(key, False) is True
                    and self.web_health(key) is True, 'OPEN_HEALTH')
            gate = self.gates[key]
            self.C.write_new(gate.DIRECTORY / 'open.json', gate.RECORD, 0o444)
            require(self.health.verify_ready(key, True) is True, 'OPEN_READBACK')
            self.guard('open')
            return True

        def apply(self, *args, **kwargs):
            raise HostRefused('REVIEW11_HOST_LEGACY_DISPATCH_FORBIDDEN')

        start = reopen = restore_old = apply

    return HostRuntime


def target():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'TARGET')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)


if __name__ == '__main__':
    raise SystemExit('REVIEW11_AUTHENTICATED_CONTROLLER_REQUIRED')
