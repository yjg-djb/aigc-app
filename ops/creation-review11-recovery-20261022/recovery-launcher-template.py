"""Durable once-only dispatcher; status never dispatches or retries recovery."""
import hashlib
import json
import os
from pathlib import Path
import resource
import socket
import stat
import subprocess
import sys

SPEC = None


def need(ok):
    if ok is not True:
        raise RuntimeError('REVIEW11_PREVIOUS_RECOVERY_LAUNCHER_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('ascii')


def sig(m):
    return (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid, m.st_nlink,
            m.st_size, m.st_mtime_ns, m.st_ctime_ns)


def directory(path):
    for item in reversed((path, *path.parents)):
        m = item.lstat()
        need(stat.S_ISDIR(m.st_mode) and m.st_uid == 0 and not m.st_mode & 0o022)


def read(path, limit, mode=0o400):
    directory(path.parent)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        m = os.fstat(stream.fileno())
        need(stat.S_ISREG(m.st_mode) and m.st_uid == m.st_gid == 0 and m.st_nlink == 1
             and stat.S_IMODE(m.st_mode) == mode and 0 <= m.st_size <= limit)
        raw = stream.read(limit + 1)
        need(len(raw) == m.st_size and sig(m) == sig(os.fstat(stream.fileno())) and sig(m) == sig(path.lstat()))
    return raw


def sync(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write(path, raw, mode=0o400):
    directory(path.parent)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())
    sync(path.parent)
    need(read(path, len(raw), mode) == raw)


def target():
    need(sys.platform == 'linux' and os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)


def command(args):
    p = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30)
    need(len(p.stdout) <= 16384)
    return p.returncode, p.stdout


def state(unit):
    fields = 'LoadState,ActiveState,SubState,Result,ExecMainStatus,MainPID,ControlPID'
    code, raw = command(['/usr/bin/systemctl', 'show', unit + '.service', '--no-pager', '--property=' + fields])
    rows = [line.split('=', 1) for line in raw.decode('ascii').splitlines()]
    need(all(len(row) == 2 for row in rows))
    values = dict(rows)
    need(len(values) == len(rows) and 'LoadState' in values and set(values) <= set(fields.split(',')) and code in (0, 4))
    need((values['LoadState'] == 'not-found') or (code == 0 and set(values) == set(fields.split(','))))
    return values


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def claim(launcher):
    return {'action': 'recover-previous', 'entrySha256': SPEC['run']['sha256'], 'launcherSha256': sha(launcher),
            'toolCommit': SPEC['toolCommit'], 'automaticRetry': False}


def verified(root, launcher):
    need(read(root / 'launcher.py', len(launcher)) == launcher)
    raw = read(root / 'run.py', SPEC['run']['bytes'])
    need(pin(raw) == SPEC['run'])
    return raw


def start(run, launcher):
    target()
    need(type(run) is bytes and type(launcher) is bytes and pin(run) == SPEC['run'])
    root = Path(SPEC['root'])
    directory(root.parent)
    original = read(Path(SPEC['original']['path']), SPEC['original']['bytes'])
    need(pin(original) == {k: SPEC['original'][k] for k in ('bytes', 'sha256')})
    for name in ('ido-review11-switch-6bec579a3f0e', 'ido-review11-preflight-6bec579a3f0e'):
        old = state(name)
        need(old['LoadState'] == 'loaded' and old['MainPID'] == old['ControlPID'] == '0'
             and old['ActiveState'] in ('active', 'inactive', 'failed') and old['SubState'] in ('exited', 'dead', 'failed'))
    need(state(SPEC['unit'])['LoadState'] == 'not-found')
    os.mkdir(root, 0o700)
    sync(root.parent)
    write(root / 'run.py', run)
    write(root / 'launcher.py', launcher)
    verified(root, launcher)
    write(root / 'dispatch-claim.json', canonical(claim(launcher)))
    write(root / 'recovery.log', b'', 0o600)
    code, _ = command(['/usr/bin/systemd-run', '--quiet', '--no-block', '--unit=' + SPEC['unit'],
        '--property=Type=oneshot', '--property=User=root', '--property=UMask=0077', '--property=Restart=no',
        '--property=RemainAfterExit=yes', '--property=LimitCORE=0', '--property=KillMode=control-group',
        '--property=TimeoutStartSec=45min', '--property=StandardOutput=append:' + str(root / 'recovery.log'),
        '--property=StandardError=append:' + str(root / 'recovery.log'),
        '/usr/bin/python3', '-I', '-B', str(root / 'launcher.py'), 'worker', sha(launcher)])
    need(code == 0)
    return {'status': 'previous-recovery-launched', 'unit': SPEC['unit'] + '.service',
            'automaticRetry': False, 'rolloutReady': False}


def worker(expected_sha):
    target()
    root = Path(SPEC['root'])
    launcher = read(root / 'launcher.py', 256 * 1024)
    need(sha(launcher) == expected_sha)
    expected = claim(launcher)
    need(read(root / 'dispatch-claim.json', 4096) == canonical(expected))
    write(root / 'entry-claim.json', canonical(expected))
    raw = verified(root, launcher)
    result = 1
    sys.argv = [str(root / 'run.py'), 'recover-previous']
    try:
        exec(compile(raw, str(root / 'run.py'), 'exec'), {'__name__': '__main__', '__file__': str(root / 'run.py')})
    except SystemExit as error:
        result = 0 if type(error.code) is int and error.code == 0 else 1
    except BaseException:
        print(json.dumps({'status': 'previous-recovery-entry-refused', 'automaticRetry': False, 'rolloutReady': False}))
    receipt = {**expected, 'status': 'previous-recovery-action-completed' if result == 0 else 'previous-recovery-action-failed',
               'returnCode': result}
    write(root / 'receipt.json', canonical(receipt))
    return result


def status(launcher):
    target()
    root = Path(SPEC['root'])
    verified(root, launcher)
    result = {'status': 'previous-recovery-status-observed', 'state': state(SPEC['unit']),
              'automaticRetry': False, 'rolloutReady': False, 'receipt': None, 'publicLogTail': []}
    try:
        raw = read(root / 'receipt.json', 4096)
    except FileNotFoundError:
        pass
    else:
        receipt = json.loads(raw)
        expected = claim(launcher)
        need(set(receipt) == set(expected) | {'status', 'returnCode'} and all(receipt[k] == v for k, v in expected.items())
             and type(receipt['returnCode']) is int and receipt['returnCode'] in (0, 1)
             and receipt['status'] == ('previous-recovery-action-completed' if receipt['returnCode'] == 0 else 'previous-recovery-action-failed'))
        result['receipt'] = receipt
    raw = read(root / 'recovery.log', 1024 * 1024, 0o600)
    allowed = {'previous-runtime-restored', 'previous-recovery-entry-refused', 'recovery-preparation-refused',
               'closed-stopped-recovery-required', 'recovery-required', 'previous-recovery-progress'}
    phases = {'initial', 'authenticate-original-incident', 'verify-original-stopped-and-released',
              'create-recovery-intent', 'recovery-maintenance-takeover', 'recovery-database-identities', 'recovery-fresh-scan',
              'recovery-maintenance-release', 'recovery-select-start', 'recovery-select', 'recovery-start',
              'recovery-open', 'restore-old-retention', 'retention-restore',
              'complete', 'emergency-close', 'emergency-stop'}
    for line in raw.splitlines()[-12:]:
        try:
            value = json.loads(line)
        except (ValueError, UnicodeError):
            continue
        if type(value) is not dict or value.get('status') not in allowed:
            continue
        item = {'status': value['status']}
        for key in ('oldRuntimeReopened', 'writersCurrentlyStoppedVerified', 'rolloutReady', 'automaticRetry'):
            if key in value and (value[key] is None or type(value[key]) is bool):
                item[key] = value[key]
        for key in ('phase', 'failedPhase'):
            if value.get(key) in phases:
                item[key] = value[key]
        if value.get('code') == 'REVIEW11_PREVIOUS_ONLY_RECOVERY_REFUSED':
            item['code'] = value['code']
        containment = value.get('containment')
        if type(containment) is dict and containment.get('status') in ('closed-stopped-recovery-required', 'containment-outcome-unknown'):
            item['containment'] = {'status': containment['status']}
            for key in ('writersCurrentlyStoppedVerified', 'oldRuntimeReopened'):
                if key in containment and (containment[key] is None or type(containment[key]) is bool):
                    item['containment'][key] = containment[key]
        result['publicLogTail'].append(item)
    return result


if __name__ == '__main__':
    try:
        need(len(sys.argv) == 3 and sys.argv[1] == 'worker')
        code = worker(sys.argv[2])
    except BaseException:
        print(json.dumps({'status': 'previous-recovery-launcher-refused', 'automaticRetry': False, 'rolloutReady': False}))
        code = 1
    raise SystemExit(code)
