"""Persistent, once-only systemd maintenance fences under the original journal.

No standalone host authorization or CLI. A trusted loader must authenticate the
contract against the actual release sources, including reviewed stop semantics.
Source pins alone do not prove a script's complete dependency or writer closure.
"""
from concurrent.futures import ThreadPoolExecutor
import copy
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import time

import cooperative_unit_control as C
import maintenance_journal as M

LIMIT = 8 * 1024 * 1024
SYSTEMD = Path('/etc/systemd/system')
UNIT_FIELDS = ('Id', 'LoadState', 'FragmentPath', 'DropInPaths', 'NeedDaemonReload',
    'Transient', 'RefuseManualStart', 'RefuseManualStop', 'Conditions', 'Asserts',
    'Requires', 'Wants', 'BindsTo', 'PartOf', 'OnFailure', 'OnSuccess',
    'FailureAction', 'SuccessAction', 'StopWhenUnneeded')
SERVICE_FIELDS = ('Type', 'User', 'Group', 'Restart', 'KillMode', 'WatchdogUSec',
    'ExecStartPre', 'ExecStart', 'ExecStartPost', 'ExecStop', 'ExecStopPost', 'ExecReload')
TIMER_FIELDS = ('Unit', 'TimersMonotonic', 'TimersCalendar', 'AccuracyUSec',
    'RandomizedDelayUSec', 'Persistent', 'WakeSystem', 'RemainAfterElapse')


def require(value, code):
    if value is not True:
        raise ValueError('HOSTCONTROL_' + code)


def command(argv):
    value = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, timeout=30,
        env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C', 'SYSTEMD_PAGER': 'cat'})
    require(value.returncode == 0 and len(value.stdout) <= LIMIT, 'COMMAND_UNCONFIRMED')
    return value.stdout


def bus(args):
    return json.loads(command(['/usr/bin/busctl', '--system', '--json=short', *args]))


def configuration(name, *, read_bus=None):
    read_bus = bus if read_bus is None else read_bus
    require(C.unit_name(name, 'service') or C.unit_name(name, 'timer'), 'UNIT_NAME')
    result = read_bus(['call', 'org.freedesktop.systemd1', '/org/freedesktop/systemd1',
        'org.freedesktop.systemd1.Manager', 'LoadUnit', 's', name])
    require(result.get('type') == 'o' and len(result['data']) == 1, 'MANAGER_PATH')
    path = result['data'][0]
    # Only selected configuration is returned or recorded. Never log GetAll's
    # unfiltered result (Service may contain environment/credential metadata).
    def get(interface, fields):
        value = read_bus(['call', 'org.freedesktop.systemd1', path, 'org.freedesktop.DBus.Properties',
            'GetAll', 's', 'org.freedesktop.systemd1.' + interface])
        require(value.get('type') == 'a{sv}' and len(value['data']) == 1, 'MANAGER_PROPERTIES')
        return {key: value['data'][0][key]['data'] for key in fields}
    value = get('Unit', UNIT_FIELDS)
    for key in ('Conditions', 'Asserts'):
        value[key] = sorted([item[:4] for item in value[key]])  # omit evaluation result
    for key in ('Requires', 'Wants', 'BindsTo', 'PartOf', 'OnFailure', 'OnSuccess'):
        value[key] = sorted(value[key])
    if name.endswith('.service'):
        service = get('Service', SERVICE_FIELDS)
        # systemd exposes disabled watchdog as 0 for a running service and may
        # expose USEC_INFINITY after it has stopped/unloaded. Both mean disabled;
        # positive watchdog durations remain exact. Unit bytes stay pinned.
        if service['WatchdogUSec'] in (0, 18446744073709551615):
            service['WatchdogUSec'] = 0
        for key in SERVICE_FIELDS:
            if key.startswith('Exec'):
                service[key] = [item[:3] for item in service[key]]  # omit run timestamps/PIDs
        value['service'] = service
    else:
        timer = get('Timer', TIMER_FIELDS)
        for key in ('TimersMonotonic', 'TimersCalendar'):
            timer[key] = sorted(item[:2] for item in timer[key])  # omit next-elapse timestamps
        value['timer'] = timer
    require(value['Id'] == name and value['LoadState'] == 'loaded'
        and value['Transient'] is False and value['NeedDaemonReload'] is False, 'UNIT_NOT_STABLE')
    return value


BUS = 'org.freedesktop.systemd1'
MANAGER = '/org/freedesktop/systemd1'
PROPERTIES = 'org.freedesktop.DBus.Properties'

def persistent(connection, dbus):
    def unpack(v):
        if isinstance(v, dbus.Boolean):
            return bool(v)
        if isinstance(v, (list,tuple)):
            return [unpack(i) for i in v]
        if isinstance(v, str):
            return str(v)
        if isinstance(v, int):
            return int(v)
        raise ValueError('UNEXPECTED_PROPERTY_TYPE')

    def read(args):
        kind, service, path, interface, method, signature, arg = args
        require((kind,service,signature) == ('call',BUS,'s'),'READ_CALL')
        if interface == BUS+'.Manager':
            require(path == MANAGER and method == 'LoadUnit' and (C.unit_name(arg, 'service') or C.unit_name(arg, 'timer')),'UNIT_LOOKUP')
            value = connection.call_blocking(BUS,path,interface,method,'s',(arg,),timeout=10)
            require(isinstance(value, dbus.ObjectPath),'PATH_REPLY')
            return {'type':'o','data':[str(value)]}
        require(interface == PROPERTIES and method == 'GetAll' and path.startswith(MANAGER+'/unit/'),'PROPERTIES_REQUEST')
        selected = {BUS+'.Unit':UNIT_FIELDS, BUS+'.Service':SERVICE_FIELDS, BUS+'.Timer':TIMER_FIELDS}[arg]
        values = connection.call_blocking(BUS,path,interface,method,'s',(arg,),timeout=10)
        return {'type':'a{sv}', 'data':[{k:{'data':unpack(values[k])} for k in selected}]}
    return read


class InheritedConfigurationReader:
    """Read fresh loaded properties and verify all historical fences for each unit."""
    def __init__(self, check_inherited):
        self.check_inherited = check_inherited

    def __call__(self, name):
        return self.check_inherited(configuration, name)

    def read_many(self, names):
        import dbus
        require(0 < len(names) <= 128 and len(set(names)) == len(names), 'SNAPSHOT_MEMBERS')
        def read_group(group):
            connection = dbus.bus.BusConnection('unix:path=/run/dbus/system_bus_socket')
            try:
                read_bus = persistent(connection, dbus)
                def read_one(name):
                    return configuration(name, read_bus=read_bus)
                return [(name, self.check_inherited(read_one, name)) for name in group]
            finally:
                connection.close()

        width = (len(names) + 7) // 8
        groups = [names[i:i+width] for i in range(0, len(names), width)]
        with ThreadPoolExecutor(max_workers=len(groups)) as pool:
            return {name: value for group in pool.map(read_group, groups) for name, value in group}


def stopped_configuration(name, expected, observed):
    """WatchdogUSec reports runtime state, including zero after a notify stop.

    Source/drop-in bytes and all other loaded fields are still compared exactly.
    A positive duration can become zero only with an independently drained unit;
    this does not accept another duration or zero for a still-running process.
    """
    service = expected.get('service', {})
    if (service.get('Type') == 'notify' and type(service.get('WatchdogUSec')) is int
            and service['WatchdogUSec'] > 0
            and observed.get('service', {}).get('WatchdogUSec') == 0):
        require(C.drained(C.observe(name)), 'WATCHDOG_ZERO_WITH_LIVE_PROCESS')
        expected = copy.deepcopy(expected)
        expected['service']['WatchdogUSec'] = 0
    return expected


def safe_path(path):
    path = Path(path)
    require(path.is_absolute() and re.fullmatch(r'/[A-Za-z0-9_./-]+', str(path)) is not None
        and '..' not in path.parts and str(path) == os.path.normpath(str(path)), 'PATH')
    return path


def directory(path):
    path = safe_path(path)
    for node in (*reversed(path.parents), path):
        info = node.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0
            and not info.st_mode & 0o022, 'DIRECTORY_METADATA')
    return os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)


def read(path):
    path = safe_path(path)
    parent = directory(path.parent)
    try:
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= LIMIT, 'FILE_METADATA')
            data = bytearray()
            while len(data) <= LIMIT:
                block = os.read(fd, min(65536, LIMIT + 1 - len(data)))
                if not block: break
                data.extend(block)
            require(M.file_identity(before) == M.file_identity(os.fstat(fd)) ==
                M.file_identity(os.stat(path.name, dir_fd=parent, follow_symlinks=False))
                and len(data) == before.st_size, 'FILE_CHANGED')
            return bytes(data)
        finally:
            os.close(fd)
    finally:
        os.close(parent)


def new_file(path, raw, mode=0o600):
    parent = directory(path.parent)
    try:
        fd = os.open(path.name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
            mode, dir_fd=parent)
        try:
            os.fchmod(fd, mode)
            offset = 0
            while offset < len(raw):
                count = os.write(fd, raw[offset:]); require(count > 0, 'WRITE_ZERO'); offset += count
            os.fsync(fd)
        finally:
            os.close(fd)
        os.fsync(parent)
    finally:
        os.close(parent)


class HostUnitControl:
    """One instance, one parent attempt, no resume/unfence/start/permission repair.

    Every unit and reviewed entrypoint is pinned by the externally authenticated
    contract. 'fence' includes main + cooperative units; 'stop' additionally
    stops a noncooperative unit; 'observe' leaves infrastructure/recovery alone.
    A stopped unit's full cgroup must drain. This does not prove Docker resources
    stopped or all possible host writers discovered.
    """
    def __init__(self, journal, contract_raw, authenticate_contract, *, stop_timeout=90, configuration_reader=None):
        require(configuration_reader is None or callable(configuration_reader),'CONFIGURATION_READER')
        self.configuration_reader = configuration_reader
        require(type(journal) is M.MaintenanceJournal and journal.writable
            and journal.token is None, 'JOURNAL')
        require(type(contract_raw) is bytes and 0 < len(contract_raw) <= LIMIT
            and callable(authenticate_contract), 'CONTRACT')
        value = M.decode(contract_raw)
        require(type(value) is dict and set(value) == {'format', 'operationId',
            'triggerInventorySha256', 'units', 'sources'}, 'CONTRACT_SCHEMA')
        require(value['format'] == 'ido-launch0149-host-units-v1'
            and value['operationId'] == journal.plan['operationId']
            and value['triggerInventorySha256'] == journal.plan['triggerInventorySha256'], 'CONTRACT_BINDING')
        require(type(value['sources']) is dict and 0 < len(value['sources']) <= 256, 'SOURCES')
        for path, digest in value['sources'].items():
            safe_path(path); require(M.digest(digest), 'SOURCE_DIGEST')
        require(type(value['units']) is list and 0 < len(value['units']) <= 128, 'UNITS')
        names = set()
        for row in value['units']:
            require(type(row) is dict and set(row) == {'name', 'control', 'configuration'}
                and (C.unit_name(row['name'], 'service') or C.unit_name(row['name'], 'timer'))
                and row['name'] not in names and row['control'] in ('observe', 'fence', 'stop'), 'UNIT_SCHEMA')
            names.add(row['name'])
            config = row['configuration']
            require(type(config) is dict and config.get('Id') == row['name']
                and config.get('NeedDaemonReload') is False and config.get('Transient') is False
                and config.get('RefuseManualStop') is False, 'CONFIGURATION')
            require(config['FragmentPath'] in value['sources']
                and all(path in value['sources'] for path in config['DropInPaths']), 'UNIT_SOURCES')
        require(any(row['control'] != 'observe' for row in value['units']), 'NO_FENCE_TARGETS')
        require(type(stop_timeout) in (int, float) and 0 < stop_timeout <= 300, 'STOP_TIMEOUT')
        self.journal, self.raw, self.contract, self.authenticate = journal, contract_raw, value, authenticate_contract
        self.root = Path('/var/lib/ido-launch0149-fences-' + value['operationId'])
        self.marker = self.root / 'active'
        self.overlay = ('[Unit]\nRefuseManualStart=yes\nConditionPathExists=!' + str(self.marker) + '\n').encode()
        self.pid, self.used, self.applied = os.getpid(), False, False
        self.stop_timeout, self.token = stop_timeout, None
        self.known, self.created_overlays = {}, set()
        self.verify()
        require(not os.path.lexists(self.root), 'PREVIOUS_ATTEMPT_EXISTS')

    def overlay_path(self, name):
        return SYSTEMD / (name + '.d') / ('zz-ido-maintenance-' + self.contract['operationId'] + '.conf')

    def authority(self):
        with self.journal.lease.readonly_sources():
            require(self.pid == os.getpid(), 'PROCESS_CHANGED')
            self.journal._check()
            require(self.authenticate(self.raw, copy.deepcopy(self.journal.plan)) is True, 'CONTRACT_AUTHENTICATION')
            self.journal._check()

    def verify(self):
        with self.journal.lease.readonly_sources():
            self.authority()
            for path, digest in self.contract['sources'].items():
                require(M.sha(read(path)) == digest, 'SOURCE_MISMATCH')
            if self.applied:
                require(set(os.listdir(self.root)) == set(self.known), 'RECORD_SET_CHANGED')
                for name, raw in self.known.items():
                    require(read(self.root / name) == raw, 'RECORD_CHANGED')
            for row in self.contract['units']:
                expected = copy.deepcopy(row['configuration'])
                if self.applied and row['control'] != 'observe':
                    path = self.overlay_path(row['name'])
                    require(read(path) == self.overlay, 'FENCE_CHANGED')
                    expected['DropInPaths'] = sorted(expected['DropInPaths'] + [str(path)], key=lambda p:Path(p).name)
                    expected['RefuseManualStart'] = True
                    expected['Conditions'] = sorted(expected['Conditions'] + [
                        ['ConditionPathExists', False, True, str(self.marker)]])
                observed = (self.configuration_reader or configuration)(row['name'])
                expected = stopped_configuration(row['name'], expected, observed)
                if observed != expected:
                    self.last_mismatch = dict(unit=row['name'], fields=sorted(key for key in set(observed) | set(expected)
                        if observed.get(key) != expected.get(key)))
                    raise ValueError('HOSTCONTROL_LOADED_CONFIGURATION_MISMATCH')
            self.authority()
            return True

    def dispatch_guard(self):
        with self.journal.lease.readonly_sources():
            self.authority()
            require(type(self.token) is M.Attempt and self.token is self.journal.token
                and self.token.action == 'suppress-writers' and self.token.dispatched
                and not self.token.completed, 'PARENT_ATTEMPT')
            self.journal._run_allowed('suppress-writers')

    def record(self, name, value):
        self.journal.lease.assert_dispatch_boundary()
        self.dispatch_guard()
        raw = M.canonical(value)
        new_file(self.root / name, raw)
        self.known[name] = raw
        self.dispatch_guard()

    def apply(self, journal, token):
        self.journal.lease.assert_dispatch_boundary()
        require(not self.used and journal is self.journal, 'ALREADY_ATTEMPTED')
        self.used, self.token = True, token
        self.dispatch_guard(); self.verify(); self.dispatch_guard()
        parent = directory(self.root.parent)
        try:
            os.mkdir(self.root.name, 0o700, dir_fd=parent); os.fsync(parent)
        finally:
            os.close(parent)
        self.record('active', dict(operationId=self.contract['operationId'], contractSha256=M.sha(self.raw),
            parentAttemptSha256=M.sha(token.raw), purpose='prevent-start-until-reviewed-handoff'))
        fences = [dict(unit=row['name'], path=str(self.overlay_path(row['name'])),
                       sha256=M.sha(self.overlay)) for row in self.contract['units']
                  if row['control'] != 'observe']
        # One durable intent names every exact destination before any overlay.
        # A partial write remains unknown; there is no retry or replacement.
        self.record('fences-attempt.json', dict(fences=fences))
        for item in fences:
            path = Path(item['path'])
            parent = directory(path.parent.parent)
            try:
                try: os.mkdir(path.parent.name, 0o755, dir_fd=parent)
                except FileExistsError: pass  # new_file validates ownership and links
                os.fsync(parent)
            finally:
                os.close(parent)
            new_file(path, self.overlay, 0o644); self.created_overlays.add(str(path))
        self.dispatch_guard()
        self.record('reload-attempt.json', dict(action='daemon-reload'))
        command(['/usr/bin/systemctl', '--no-pager', 'daemon-reload'])
        self.applied = True
        self.verify()
        self.record('reload-confirmed.json', dict(effectiveConditionsVerified=True))
        # Fence all targets before stopping any; timers before services. Existing
        # cooperative units are subsequently stopped by the original child ledger.
        stops = sorted((row for row in self.contract['units'] if row['control'] == 'stop'),
                       key=lambda row:(not row['name'].endswith('.timer'), row['name']))
        # Timers drain before services. Each bounded dispatch has the complete
        # target list persisted, full configuration verification, and fresh
        # authority checks before and after; no validation result crosses it.
        for kind, timer in (('timers', True), ('services', False)):
            names = [row['name'] for row in stops if row['name'].endswith('.timer') == timer]
            if not names: continue
            self.verify()
            self.record(kind+'-stop-attempt.json', dict(units=names,
                before={name:C.observe(name) for name in names}))
            command(['/usr/bin/systemctl', '--no-pager', 'stop', '--no-block', '--', *names])
            deadline = time.monotonic() + self.stop_timeout
            while True:
                observed = {name:C.observe(name) for name in names}
                if all(C.drained(value) for value in observed.values()): break
                require(time.monotonic() < deadline, 'STOP_UNCONFIRMED')
                self.dispatch_guard(); time.sleep(.05)
            self.record(kind+'-stop-confirmed.json', dict(units=names, observations=observed))
        self.verify_stopped()
        return dict(format='ido-launch0149-host-units-result-v1', contractSha256=M.sha(self.raw),
            recordsSha256=M.sha(M.canonical({name:M.sha(raw) for name,raw in self.known.items()})),
            fencedUnits=len(self.created_overlays), stoppedUnits=len(stops), persistentStartConditionsVerified=True,
            completeHostWriterClosure=False, databaseResourcesVerified=False, deploymentReady=False)

    def verify_stopped(self):
        with self.journal.lease.readonly_sources():
            require(self.applied, 'NOT_APPLIED')
            self.verify()
            for row in self.contract['units']:
                if row['control'] == 'stop':
                    require(C.drained(C.observe(row['name'])), 'CONTROL_REACTIVATED')
            return True


if __name__ == '__main__':
    raise SystemExit('LAUNCH0149_AUTHENTICATED_HOST_LOADER_REQUIRED')
