"""Stop only an authenticated cooperating timer/service subset under a live lease.

No mask, restart, recovery, global writer proof or parent action completion.
The complete controller must supply source/inventory authentication. JSON is
binding data, never authority. Existing or partial child records are read-only.
"""
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import uuid

import maintenance_journal as M

DIRECTORY = 'cooperating-unit-actions'
LIMIT = 65536
FIELDS = ('Id', 'LoadState', 'ActiveState', 'SubState', 'Job', 'ControlGroup', 'MainPID', 'ControlPID')


def require(value, code):
    if value is not True:
        raise ValueError(code)


def canonical(value):
    return M.canonical(value)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def unit_name(value, suffix):
    return type(value) is str and re.fullmatch(r'[a-z0-9][a-z0-9_.:-]{0,180}\.' + suffix, value) is not None


def boot_id():
    raw = Path('/proc/sys/kernel/random/boot_id').read_text().strip()
    require(str(uuid.UUID(raw)) == raw, 'COOPERATIVE_BOOT_ID')
    return raw


def validate_inventory(value):
    require(type(value) is dict and set(value) == {'format', 'domains'}, 'COOPERATIVE_INVENTORY_SCHEMA')
    require(value['format'] == 'ido-cooperating-unit-inventory-v1' and type(value['domains']) is list
            and 0 < len(value['domains']) <= 2, 'COOPERATIVE_INVENTORY_LIMIT')
    roles, units = set(), set()
    for row in value['domains']:
        require(type(row) is dict and set(row) == {'role', 'timer', 'service', 'sourceEvidenceSha256', 'lockProtocol'},
                'COOPERATIVE_DOMAIN_SCHEMA')
        require(row['role'] in ('backup', 'review33-retention') and row['role'] not in roles
                and row['lockProtocol'] == 'original-root-lease-before-and-throughout'
                and M.digest(row['sourceEvidenceSha256']) and unit_name(row['timer'], 'timer')
                and unit_name(row['service'], 'service'), 'COOPERATIVE_DOMAIN_SCOPE')
        require(row['timer'] not in units and row['service'] not in units, 'COOPERATIVE_UNIT_DUPLICATE')
        roles.add(row['role']); units.update((row['timer'], row['service']))
    require(len(canonical(value)) <= LIMIT, 'COOPERATIVE_INVENTORY_LIMIT')
    return copy.deepcopy(value)


class PersistenceUnknown(RuntimeError):
    def __init__(self, phase):
        self.phase = phase
        super().__init__('COOPERATIVE_PERSISTENCE_UNCONFIRMED')


class Dispatch:
    def __init__(self, ledger, index, unit, raw):
        self.ledger, self.index, self.unit, self.raw = ledger, index, unit, raw
        self.pid = os.getpid()
        self.consumed, self.authorized, self.completed = False, False, False


class UnitLedger:
    """One new child ledger of an already-dispatched suppress-writers attempt."""
    def __init__(self, journal, token, parent_inventory_raw, inventory, authenticate_inventory, run_guard):
        require(sys.platform == 'linux' and os.geteuid() == 0, 'COOPERATIVE_ROOT_LINUX_REQUIRED')
        require(type(journal) is M.MaintenanceJournal and type(token) is M.Attempt,
                'COOPERATIVE_ORIGINAL_PARENT_REQUIRED')
        require(callable(authenticate_inventory) and callable(run_guard), 'COOPERATIVE_TRUSTED_GUARDS_REQUIRED')
        self.journal, self.parent_token, self.parent = journal, token, journal.directory
        self.inventory = validate_inventory(inventory)
        require(type(parent_inventory_raw) is bytes and 0 < len(parent_inventory_raw) <= LIMIT
                and sha(parent_inventory_raw) == journal.plan['triggerInventorySha256'], 'COOPERATIVE_INVENTORY_BINDING')
        parent_inventory = M.decode(parent_inventory_raw)
        require(type(parent_inventory) is dict and parent_inventory.get('format') == 'ido-maintenance-trigger-inventory-v1'
                and type(parent_inventory.get('domains')) is list and 0 < len(parent_inventory['domains']) <= 32,
                'COOPERATIVE_FULL_INVENTORY_SCHEMA')
        mapping = {}
        for row in parent_inventory['domains']:
            require(type(row) is dict and type(row.get('role')) is str and row['role'] not in mapping,
                    'COOPERATIVE_FULL_INVENTORY_ROLES')
            mapping[row['role']] = row
        require(all(mapping.get(row['role']) == row for row in self.inventory['domains']), 'COOPERATIVE_SUBSET_CHANGED')
        self.parent_inventory_raw = parent_inventory_raw
        self.authenticate_inventory, self.run_guard = authenticate_inventory, run_guard
        self.parent_raw, self.plan_raw = journal.raw, journal.plan_raw
        self.boot, self.pid, self.directory = boot_id(), os.getpid(), None
        self.known, self.token = {}, None
        self.poisoned, self.sealed = False, False
        self._parent(write=True)

    def _binding(self, *, write):
        j, t = self.journal, self.parent_token
        require(t is j.token and t.journal is j and t.pid == self.pid and t.action == 'suppress-writers'
                and t.raw == j.raw == self.parent_raw and j.plan_raw == self.plan_raw
                and t.dispatched and t.consumed, 'COOPERATIVE_PARENT_BINDING')
        if write:
            require(not t.completed and not self.sealed and not self.poisoned, 'COOPERATIVE_WRITE_CLOSED')

    def _parent(self, *, write):
        with self.journal.lease.readonly_sources():
            require(self.pid == os.getpid() and boot_id() == self.boot, 'COOPERATIVE_PROCESS_OR_BOOT_CHANGED')
            j = self.journal
            j._check(); self._binding(write=write)
            require(self.authenticate_inventory(self.parent_inventory_raw, copy.deepcopy(self.inventory)) is True,
                    'COOPERATIVE_INVENTORY_AUTHENTICATION')
            j._check()
            self._binding(write=write)

    def _boundary(self, *, write=False):
        with self.journal.lease.readonly_sources():
            self._parent(write=write)
            require(self.directory is not None, 'COOPERATIVE_CLOSED')
            opened = os.fstat(self.directory)
            named = os.stat(DIRECTORY, dir_fd=self.parent, follow_symlinks=False)
            require(M.identity(opened) == M.identity(named) == self.directory_identity
                    and stat.S_ISDIR(opened.st_mode) and opened.st_uid == 0
                    and stat.S_IMODE(opened.st_mode) == 0o700, 'COOPERATIVE_DIRECTORY_CHANGED')

    def _run_allowed(self, action):
        with self.journal.lease.readonly_sources():
            self._parent(write=True)
            self.journal._run_allowed('suppress-writers')
            require(time.time() < self.journal.plan['expiresAt'], 'COOPERATIVE_WINDOW_EXPIRED')
            require(self.run_guard(action, copy.deepcopy(self.inventory)) is True, 'COOPERATIVE_RUN_GUARD_REFUSED')
            require(time.time() < self.journal.plan['expiresAt'], 'COOPERATIVE_WINDOW_EXPIRED')
            self._parent(write=True)
            self.journal._run_allowed('suppress-writers')
            self._binding(write=True)

    @classmethod
    def create(cls, *args):
        args[0].lease.assert_dispatch_boundary()
        value = cls(*args)
        value._run_allowed('seal-cooperating-units')
        # No existing operation can be reopened for mutation or automatically repaired.
        os.mkdir(DIRECTORY, 0o700, dir_fd=value.parent)
        try:
            value.directory = os.open(DIRECTORY, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC,
                                      dir_fd=value.parent)
            value.directory_identity = M.identity(os.fstat(value.directory))
            os.fsync(value.parent)
            value._new('scope.json', canonical(dict(format='ido-cooperating-unit-actions-v1',
                operationId=value.journal.plan['operationId'], parentPlanSha256=sha(value.plan_raw),
                parentAttemptSha256=sha(value.parent_raw), parentInventorySha256=sha(value.parent_inventory_raw),
                inventory=value.inventory, bootId=value.boot,
                exclusionDependsOnLiveLease=True, parentCompleted=False)), 0o400)
            value._check()
            return value
        except BaseException:
            value.poisoned = True
            value.close()
            raise PersistenceUnknown('create') from None

    def _read(self, name, mode):
        self._boundary()
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=self.directory)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                    and stat.S_IMODE(before.st_mode) == mode and 0 < before.st_size <= LIMIT, 'COOPERATIVE_FILE_METADATA')
            with os.fdopen(fd, 'rb', closefd=False) as stream:
                raw = stream.read(LIMIT + 1)
            named = os.stat(name, dir_fd=self.directory, follow_symlinks=False)
            require(len(raw) == before.st_size and M.file_identity(before) == M.file_identity(os.fstat(fd))
                    == M.file_identity(named), 'COOPERATIVE_FILE_CHANGED')
            return raw
        finally:
            os.close(fd)

    def _check(self):
        with self.journal.lease.readonly_sources():
            self._boundary()
            require(set(os.listdir(self.directory)) == set(self.known), 'COOPERATIVE_MEMBERS_CHANGED')
            for name, (raw, mode) in self.known.items():
                require(self._read(name, mode) == raw, 'COOPERATIVE_RECORD_CHANGED')
            self._boundary()

    def _new(self, name, raw, mode):
        self.journal.lease.assert_dispatch_boundary()
        self._boundary(write=True)
        require(len(raw) <= LIMIT, 'COOPERATIVE_RECORD_LIMIT')
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC,
                     mode, dir_fd=self.directory)
        try:
            offset = 0
            while offset < len(raw):
                count = os.write(fd, raw[offset:]); require(count > 0, 'COOPERATIVE_WRITE_ZERO'); offset += count
            os.fsync(fd); os.fsync(self.directory)
            require(self._read(name, mode) == raw, 'COOPERATIVE_RECORD_READBACK')
            self.known[name] = (raw, mode)
        finally:
            os.close(fd)

    def attempt(self, unit, before):
        self.journal.lease.assert_dispatch_boundary()
        ordered = [row['timer'] for row in self.inventory['domains']] + [row['service'] for row in self.inventory['domains']]
        self._run_allowed('stop-unit')
        self._check()
        index = sum(name.endswith('.attempt.json') for name in self.known)
        require(self.token is None and index < len(ordered) and ordered[index] == unit, 'COOPERATIVE_NEXT_UNIT_REQUIRED')
        raw = canonical(dict(index=index, action='stop-unit', unit=unit, before=before, bootId=self.boot,
                             operationId=self.journal.plan['operationId'], parentAttemptSha256=sha(self.parent_raw)))
        try:
            self._new(f'{index:03d}.attempt.json', raw, 0o600)
            self._check(); self._run_allowed('stop-unit')
        except BaseException:
            self.poisoned = True
            raise PersistenceUnknown('attempt') from None
        self.token = Dispatch(self, index, unit, raw)
        return self.token

    def authorize_dispatch(self, token):
        self.journal.lease.assert_dispatch_boundary()
        require(type(token) is Dispatch and token is self.token and token.ledger is self and token.pid == self.pid
                and not token.consumed and not token.completed, 'COOPERATIVE_TOKEN_UNAVAILABLE')
        token.consumed = True
        self._check(); self._run_allowed('stop-unit')
        token.authorized = True
        return True

    def complete(self, token, observation):
        self.journal.lease.assert_dispatch_boundary()
        require(type(token) is Dispatch and token is self.token and token.authorized and not token.completed,
                'COOPERATIVE_TOKEN_UNAVAILABLE')
        require(type(observation) is dict and observation.get('outcome') in ('confirmed', 'unknown'),
                'COOPERATIVE_OBSERVATION_REQUIRED')
        token.completed = True
        try:
            self._check()
            self._new(f'{token.index:03d}.observation.json', canonical(dict(index=token.index,
                unit=token.unit, attemptSha256=sha(token.raw), observation=observation)), 0o600)
            self._check(); self.token = None
            if observation['outcome'] == 'unknown':
                self.poisoned = True
        except BaseException:
            self.poisoned = True
            raise PersistenceUnknown('observation') from None

    def snapshot(self):
        # Only a live same-parent readback; not a parent-completion callback.
        self._check()
        return dict(recordSha256=sha(canonical({name:sha(raw) for name,(raw,_) in self.known.items()})),
                    files=len(self.known), parentCompleted=False, parentPhase='attempted',
                    exclusionDependsOnLiveLease=True, globalQuiescence=False, deploymentReady=False)

    def seal(self):
        self.sealed = True

    def close(self):
        self.sealed = True
        if self.directory is not None:
            os.close(self.directory); self.directory = None


def command(args, timeout=30, *, allowed_stops=()):
    read = (4 <= len(args) <= 19 and args[:3] == ['show', '--property='+','.join(FIELDS), '--']
            and all(unit_name(name,'service') or unit_name(name,'timer') for name in args[3:])
            and len(set(args[3:])) == len(args[3:]))
    stop = len(args) == 4 and args[:3] == ['stop', '--no-block', '--'] and args[3] in allowed_stops
    require(read or stop, 'COOPERATIVE_COMMAND_SCOPE')
    value = subprocess.run(['/usr/bin/systemctl', '--no-pager', *args], stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=timeout,
        env={'PATH':'/usr/bin:/bin','LC_ALL':'C','SYSTEMD_PAGER':'cat'})
    require(value.returncode == 0 and len(value.stdout) <= LIMIT, 'COOPERATIVE_SYSTEMCTL_FAILED')
    return value.stdout


def cgroup_empty(group):
    if group == '': return True
    require(group.startswith('/') and not group.startswith('//') and '..' not in group.split('/'), 'COOPERATIVE_CGROUP_PATH')
    path = Path('/sys/fs/cgroup') / group[1:]
    require(stat.S_ISDIR(Path('/sys/fs/cgroup').lstat().st_mode), 'COOPERATIVE_CGROUP_BASE')
    try:
        info = path.lstat()
    except FileNotFoundError:
        return True
    require(stat.S_ISDIR(info.st_mode), 'COOPERATIVE_CGROUP_TYPE')
    for parent in path.parents:
        require(stat.S_ISDIR(parent.lstat().st_mode), 'COOPERATIVE_CGROUP_TYPE')
    try:
        raw = (path/'cgroup.events').read_bytes()
    except FileNotFoundError:
        try: path.lstat()
        except FileNotFoundError: return True
        raise ValueError('COOPERATIVE_CGROUP_EVENTS_MISSING') from None
    require(len(raw) <= 4096, 'COOPERATIVE_CGROUP_LIMIT')
    return b'populated 0' in raw.splitlines()


def observe(name):
    require(unit_name(name, 'service') or unit_name(name, 'timer'), 'COOPERATIVE_UNIT_NAME')
    raw = command(['show', '--property='+','.join(FIELDS), '--', name])
    return observation(name, parse_show(raw.decode('utf-8')))


def parse_show(block):
    rows = {}
    for line in block.splitlines():
        key, sep, value = line.partition('=')
        require(sep == '=' and key in FIELDS and key not in rows, 'COOPERATIVE_SHOW_SCHEMA'); rows[key] = value
    return rows


def observe_many(names):
    """Read only explicit units. Recheck membership, PID and cgroup for every observation."""
    require(type(names) is list and len(names) <= 128 and all(unit_name(n,'service') or unit_name(n,'timer') for n in names)
            and len(set(names)) == len(names), 'COOPERATIVE_UNIT_SET')
    result = {}
    for start in range(0, len(names), 16):
        group = names[start:start+16]
        raw = command(['show', '--property='+','.join(FIELDS), '--', *group])
        blocks = raw.decode('utf-8').rstrip('\n').split('\n\n')
        require(len(blocks)==len(group), 'COOPERATIVE_SHOW_MEMBERS')
        for block in blocks:
            rows = parse_show(block)
            name = rows.get('Id')
            require(name in group and name not in result, 'COOPERATIVE_SHOW_MEMBERS')
            result[name] = observation(name, rows)
    return result


def observation(name, rows):
    optional = {'MainPID','ControlPID','ControlGroup'} if name.endswith('.timer') else set()
    require((set(FIELDS)-optional).issubset(rows) and rows['Id'] == name, 'COOPERATIVE_SHOW_BINDING')
    if name.endswith('.timer'): rows.setdefault('ControlGroup','')
    for key in ('MainPID','ControlPID'):
        if name.endswith('.timer'): rows[key] = '0'
        require(key in rows and rows[key].isdigit(), 'COOPERATIVE_SHOW_PID')
    job = rows['Job']
    require(job == '' or job.split(' ')[0].isdigit(), 'COOPERATIVE_SHOW_JOB')
    return dict(name=name, bootId=boot_id(), loadState=rows['LoadState'], activeState=rows['ActiveState'],
        subState=rows['SubState'], jobId=0 if not job else int(job.split(' ')[0]),
        mainPid=int(rows['MainPID']), controlPid=int(rows['ControlPID']), controlGroup=rows['ControlGroup'],
        cgroupEmpty=cgroup_empty(rows['ControlGroup']))


def drained(value):
    return (value['activeState'] in ('inactive','failed') and value['jobId'] == 0
            and value['mainPid'] == value['controlPid'] == 0 and value['cgroupEmpty'])


def stop_cooperating_subset(ledger, *, observe_unit=observe, execute=None, stop_timeout=30):
    require(type(ledger) is UnitLedger and type(stop_timeout) in (int,float) and 0 < stop_timeout <= 300,
            'COOPERATIVE_INPUT')
    records = []
    report = dict(format='ido-cooperating-units-result-v1', status='cooperating-subset-refused', records=records,
        subdomainComplete=False, parentCompleted=False, parentPhase='attempted', exclusionDependsOnLiveLease=True,
        globalQuiescence=False, writerQuiescenceVerified=False, activationMaskInstalled=False,
        isolationAfterLeaseRelease=False, restoreImplemented=False, automaticRetry=False,
        deploymentReady=False, errors=[])
    try:
        ordered = [row['timer'] for row in ledger.inventory['domains']] + [row['service'] for row in ledger.inventory['domains']]
        ledger._run_allowed('observe-subset')
        for name in ordered:
            initial = observe_unit(name)
            require(initial['name'] == name and initial['bootId'] == ledger.boot and initial['loadState'] == 'loaded',
                    'COOPERATIVE_INITIAL_STATE')
        for name in ordered:
            before = observe_unit(name)
            token = ledger.attempt(name, before)
            row = dict(unit=name, dispatchAttempted=False, commandAcknowledged=False, outcome='unknown', observation=None)
            records.append(row)
            try:
                ledger.authorize_dispatch(token); row['dispatchAttempted'] = True
                args = ['stop', '--no-block', '--', name]
                if execute is None: command(args, allowed_stops=tuple(ordered))
                else: execute(args)
                row['commandAcknowledged'] = True
                deadline = time.monotonic() + stop_timeout
                while True:
                    value = observe_unit(name); row['observation'] = value
                    require(value['name'] == name and value['bootId'] == ledger.boot, 'COOPERATIVE_OBSERVATION_BINDING')
                    if drained(value): break
                    require(time.monotonic() < deadline, 'COOPERATIVE_STOP_NOT_DRAINED')
                    ledger._parent(write=True); time.sleep(.05)
                ledger._parent(write=True)
                value = observe_unit(name); row['observation'] = value
                require(value['name'] == name and value['bootId'] == ledger.boot and drained(value), 'COOPERATIVE_FINAL_CHANGED')
                row['outcome'] = 'confirmed'
            except Exception:
                row['error'] = 'COOPERATIVE_ACTION_UNCONFIRMED'
                try: row['observation'] = observe_unit(name)
                except Exception: pass
            if token.authorized: ledger.complete(token, copy.deepcopy(row))
            else: ledger.poisoned = True
            require(row['outcome'] == 'confirmed', 'COOPERATIVE_UNKNOWN_TERMINAL')
        ledger._parent(write=True)
        evidence = ledger.snapshot()
        final = {name:observe_unit(name) for name in ordered}
        require(all(value['name'] == name and value['bootId'] == ledger.boot and drained(value)
                    for name,value in final.items()), 'COOPERATIVE_SUBSET_CHANGED')
        report.update(status='cooperating-subset-stopped-parent-pending', subdomainComplete=True,
                      final=final, childEvidence=evidence, observedAtUnixNs=time.time_ns())
    except Exception as error:
        report['errors'].append('COOPERATIVE_PERSISTENCE_UNCONFIRMED' if type(error) is PersistenceUnknown
                                else 'COOPERATIVE_CONTROL_UNCONFIRMED')
        report['status'] = 'cooperating-subset-unknown' if records else 'cooperating-subset-refused'
    finally:
        ledger.seal()
    return report


if __name__ == '__main__':
    raise SystemExit('COOPERATIVE_HOST_CONTROLLER_NOT_IMPLEMENTED')
