"""Observe the fixed current supervisor without stopping services or taking locks.

This is a bounded lifecycle snapshot, not proof that all writers are quiescent.
It never reads credentials, environment, arbitrary unit commands or database rows.
"""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys

ID = '34bcd68236c945dcaa6c181b1d505867'
MAIN = 'ido-mobile-candidate-v1.service'
UNITS = (
    MAIN, 'ido-mobile-candidate-v1-recovery.service', 'ido-alipay-signer.service',
    'ido-creation-review33-retention-' + ID + '.service',
    'ido-creation-review33-retention-' + ID + '.timer',
    'ido-creation-review32-retention-' + ID + '.service',
    'ido-creation-review32-retention-' + ID + '.timer',
    'ido-db-backup-' + ID + '.service', 'ido-db-backup-' + ID + '.timer',
    'nginx.service', 'certbot.service', 'certbot.timer', 'docker.service',
)
COMMON = ('Id', 'LoadState', 'ActiveState', 'SubState', 'UnitFileState', 'FragmentPath',
          'DropInPaths', 'NeedDaemonReload', 'Requires', 'Wants', 'After', 'Before',
          'PartOf', 'BindsTo', 'Conflicts', 'Triggers', 'TriggeredBy', 'Job', 'OnFailure')
SERVICE = ('Result', 'Type', 'NotifyAccess', 'Restart', 'RestartUSec', 'NRestarts',
           'WatchdogUSec', 'TimeoutStartUSec', 'TimeoutStopUSec', 'KillMode', 'KillSignal',
           'SendSIGKILL', 'MainPID', 'ControlPID', 'ControlGroup', 'InvocationID',
           'User', 'Group', 'SupplementaryGroups', 'UMask', 'ProtectSystem', 'ProtectHome',
           'PrivateTmp', 'PrivateMounts', 'NoNewPrivileges', 'ReadWritePaths')
TIMER = ('Unit', 'TimersCalendar', 'NextElapseUSecRealtime', 'LastTriggerUSec',
         'Persistent', 'RandomizedDelayUSec')
STATE = Path('/var/lib/ido-mobile-candidate-v1/state.json')
PROGRESS = Path('/var/lib/ido-ai-deployment-' + ID + '/progress.json')
DIGEST = re.compile(r'[a-f0-9]{64}')
ROLES = {'container': {'edge', 'api', 'agent', 'identity', 'app-db', 'identity-db'},
         'network': {'edge', 'backend', 'app-data', 'identity-data', 'ai-egress'},
         'volume': {'app-db', 'identity-db'}}


class Refusal(Exception):
    pass


def require(ok, code):
    if not ok:
        raise Refusal(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def decode(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'LIFECYCLE_DUPLICATE_JSON_KEY')
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=unique,
                      parse_constant=lambda _: (_ for _ in ()).throw(Refusal('LIFECYCLE_NONFINITE_JSON')))


def fields(unit):
    require(unit in UNITS, 'LIFECYCLE_UNIT_SCOPE')
    return COMMON + (TIMER if unit.endswith('.timer') else SERVICE)


def command(argv):
    # No shell, extra tools, inherited command environment or stderr in reports.
    result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, timeout=15,
                            env={'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'})
    require(result.returncode == 0, 'LIFECYCLE_COMMAND_FAILED')
    require(len(result.stdout) <= 65536 and len(result.stderr) <= 65536, 'LIFECYCLE_COMMAND_LIMIT')
    return result.stdout


def unit_snapshot(unit, run=command):
    selected = fields(unit)
    raw = run(['/usr/bin/systemctl', '--system', 'show', unit, '--no-pager', '--property=' + ','.join(selected)])
    require(type(raw) is bytes and len(raw) <= 65536, 'LIFECYCLE_COMMAND_LIMIT')
    result = {}
    for line in raw.decode('utf8').splitlines():
        key, sep, value = line.partition('=')
        require(sep and key in selected and key not in result and len(value) <= 4096,
                'LIFECYCLE_UNIT_FIELDS')
        require(not any(ord(char) < 32 for char in value), 'LIFECYCLE_UNIT_CONTROL_CHAR')
        result[key] = value
    require(result.get('Id') == unit and all(result.get(key) for key in ('LoadState', 'ActiveState', 'SubState')),
            'LIFECYCLE_UNIT_IDENTITY')
    if result['LoadState'] == 'loaded':
        required = ('UnitFileState', 'NeedDaemonReload', 'FragmentPath')
        if not unit.endswith('.timer'):
            required += ('Type', 'Restart', 'MainPID', 'ControlPID', 'WatchdogUSec')
        require(all(key in result for key in required), 'LIFECYCLE_REQUIRED_UNIT_FIELD')
    return result


def safe_file(path, uid, limit):
    """No lock creation, chmod, atime claims or fallback to following a link."""
    path = Path(path)
    require(path.is_absolute() and '..' not in path.parts, 'LIFECYCLE_PATH')
    handles = []
    fd = None
    try:
        flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
        parent = os.open('/', flags)
        handles.append((None, '/', parent, os.fstat(parent)))
        for name in path.parts[1:-1]:
            child = os.open(name, flags, dir_fd=parent)
            handles.append((parent, name, child, os.fstat(child)))
            parent = child
        for _, _, _, info in handles:
            require(stat.S_ISDIR(info.st_mode) and info.st_uid in (0, uid) and not info.st_mode & 0o022,
                    'LIFECYCLE_DIRECTORY_METADATA')
        require(handles[-1][3].st_uid == uid and stat.S_IMODE(handles[-1][3].st_mode) == 0o700,
                'LIFECYCLE_PRIVATE_DIRECTORY_METADATA')
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == uid and before.st_nlink == 1
                and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= limit,
                'LIFECYCLE_FILE_METADATA')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(limit + 1)
        identity = lambda i: (i.st_dev, i.st_ino, i.st_mode, i.st_uid, i.st_gid, i.st_nlink,
                              i.st_size, i.st_mtime_ns, i.st_ctime_ns)
        require(len(raw) == before.st_size and identity(before) == identity(os.fstat(fd))
                == identity(os.stat(path.name, dir_fd=parent, follow_symlinks=False)), 'LIFECYCLE_FILE_CHANGED')
        for ancestor, name, handle, expected in handles:
            current = os.stat('/', follow_symlinks=False) if ancestor is None else os.stat(name, dir_fd=ancestor, follow_symlinks=False)
            stable = lambda i: (i.st_dev, i.st_ino, i.st_mode, i.st_uid, i.st_gid)
            require(stable(current) == stable(expected) == stable(os.fstat(handle)), 'LIFECYCLE_DIRECTORY_CHANGED')
        return raw
    finally:
        if fd is not None:
            os.close(fd)
        for _, _, handle, _ in reversed(handles):
            os.close(handle)


def state_snapshot(raw):
    value = decode(raw)
    require(type(value) is dict and set(value) == {'format', 'executionId', 'authoritySha256',
            'runtimeTemplateSha256', 'revision', 'status', 'resources', 'pending'}, 'LIFECYCLE_STATE_SHAPE')
    require(value['format'] == 'ido-linux-supervisor-state-v1' and value['executionId'] == ID
            and all(type(value[key]) is str and DIGEST.fullmatch(value[key]) for key in ('authoritySha256', 'runtimeTemplateSha256'))
            and type(value['revision']) is int and 1 <= value['revision'] <= 2147483647
            and value['status'] in ('prepared', 'starting', 'ready', 'stopped', 'recovery-required'), 'LIFECYCLE_STATE_BINDING')
    resources = value['resources']
    require(type(resources) is dict and set(resources) == set(ROLES), 'LIFECYCLE_STATE_RESOURCES')
    for kind, roles in ROLES.items():
        rows = resources[kind]
        require(type(rows) is dict and set(rows).issubset(roles)
                and all(type(item) is str for item in rows.values()) and len(set(rows.values())) == len(rows),
                'LIFECYCLE_STATE_RESOURCES')
        for role, item in rows.items():
            require(type(item) is str and (item == 'ido-mobile-candidate-v1-' + ID + '-' + role if kind == 'volume'
                    else DIGEST.fullmatch(item)), 'LIFECYCLE_RESOURCE_ID')
    pending = value['pending']
    require(pending is None or (type(pending) is dict and set(pending) == {'kind', 'role'}
            and type(pending['kind']) is str and type(pending['role']) is str
            and pending['kind'] in ROLES and pending['role'] in ROLES[pending['kind']]
            and pending['role'] not in resources[pending['kind']]
            and value['status'] in ('starting', 'recovery-required')), 'LIFECYCLE_PENDING')
    if value['status'] in ('prepared', 'stopped'):
        require(not resources['container'] and not resources['network'] and pending is None, 'LIFECYCLE_STOPPED_RESOURCES')
    if value['status'] == 'ready':
        require(pending is None and all(set(resources[kind]) == roles for kind, roles in ROLES.items()), 'LIFECYCLE_READY_RESOURCES')
    return dict(sha256=sha(raw), value=value, authorityAuthenticated=False)


def progress_snapshot(raw):
    value = decode(raw)
    require(type(value) is dict and type(value.get('revision')) is int
            and type(value.get('phase')) is str and re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', value['phase'])
            and type(value.get('manifestSha256')) is str and DIGEST.fullmatch(value['manifestSha256']),
            'LIFECYCLE_PROGRESS_SHAPE')
    return dict(sha256=sha(raw), revision=value['revision'], phase=value['phase'], manifestSha256=value['manifestSha256'])


def collect(run=command, read=safe_file, owner_uid=None):
    if owner_uid is None:
        import pwd
        owner_uid = pwd.getpwnam('ecs-user').pw_uid
    require(type(owner_uid) is int and owner_uid > 0, 'LIFECYCLE_OWNER_UID')
    units = {unit: unit_snapshot(unit, run) for unit in UNITS}
    state = state_snapshot(read(STATE, owner_uid, 16384))
    progress = progress_snapshot(read(PROGRESS, 0, 65536))
    end = unit_snapshot(MAIN, run)
    require(units[MAIN] == end, 'LIFECYCLE_MAIN_CHANGED')
    require(sha(read(STATE, owner_uid, 16384)) == state['sha256'], 'LIFECYCLE_OWNER_STATE_CHANGED')
    require(sha(read(PROGRESS, 0, 65536)) == progress['sha256'], 'LIFECYCLE_PROGRESS_CHANGED')
    return dict(format='ido-launch0149-lifecycle-observation-v1', status='lifecycle-observed',
                observedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(), units=units,
                ownerState=state, deploymentProgress=progress, coreSnapshotStable=True,
                recheckedUnits=[MAIN], allUnitStatesContinuouslyProtected=False,
                unitFilesAuthenticated=False, credentialsRead=False, environmentRead=False,
                allTriggersEnumerated=False, writerQuiescenceVerified=False, lockAcquired=False,
                servicesChanged=False, databaseWrites=0, deploymentReady=False)


def main():
    require(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01',
            'LIFECYCLE_WRONG_HOST')
    require(sys.argv[1:] == ['collect'], 'LIFECYCLE_ARGUMENTS')
    print(json.dumps(collect(), sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        code = str(error) if isinstance(error, Refusal) else 'LIFECYCLE_OBSERVATION_FAILED'
        print(json.dumps(dict(status='lifecycle-refused', code=code, servicesChanged=False,
                              databaseWrites=0, deploymentReady=False)))
        sys.exit(1)
