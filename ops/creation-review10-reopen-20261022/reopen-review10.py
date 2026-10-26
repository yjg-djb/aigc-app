"""Reopen the stopped creation-review-10 runtime after the failed round-11 cutover (2026-10-22).

The failed cutover (Codex tool 6bec579a3) only closed the entry, disabled the review-10 retention timer and stopped the
review-10 units; the unit selection still points at review-10 and the database was never touched. This undoes exactly
those three steps with the same algorithms every switch used: start the main unit once, wait for the runtime and the
health endpoints, write the review-10 admission record, enable the review-10 retention timer.

Every check runs first and refuses on anything unexpected (another maintenance holder, a running round-11 unit, any
container on the database volumes, a different selected runtime, an open gate). No database, image, unit-file or
selection change; no retry; no payment or mobile build. The output names a closed code on refusal.
"""
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import subprocess
import sys
import time

ID = '34bcd68236c945dcaa6c181b1d505867'
R10 = Path('/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1')
SRV = Path('/srv/ido-mobile-candidate-v1')
MANIFEST_SHA = '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0'
TEMPLATE_SHA = 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6'
API_IMAGE = 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37'
MAIN, RECOVERY = 'ido-mobile-candidate-v1.service', 'ido-mobile-candidate-v1-recovery.service'
TIMER = 'ido-creation-review10-retention-' + ID + '.timer'
STATE = Path('/var/lib/ido-mobile-candidate-v1/state.json')
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
VOLUMES = ['ido-mobile-candidate-v1-' + ID + '-app-db', 'ido-mobile-candidate-v1-' + ID + '-identity-db']
# The round-11 maintenance PostgreSQL containers left running on the production volumes (observed 2026-10-26).
MAINTENANCE = re.compile(r'^ido-review11-maintenance-[0-9a-f]{32}-(app-db|identity-db)$')
DB_IMAGES = {'app-db': 'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b',
             'identity-db': 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94'}
RECORD = b'{"executionId":"34bcd68236c945dcaa6c181b1d505867","format":"ido-ai-admission-v1","open":true}\n'
HOST = 'staging.fcztcx.com'
SYSTEMCTL, DOCKER = ['/usr/bin/systemctl'], ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C.UTF-8', 'LC_ALL': 'C.UTF-8'}


def require(ok, code):
    if ok is not True: raise ValueError(code)


def say(**value):
    print(json.dumps(value, sort_keys=True, ensure_ascii=False), flush=True)


def run(args, timeout=30, check=True):
    result = subprocess.run(args, env=ENV, capture_output=True, timeout=timeout)
    if check: require(result.returncode == 0, 'REOPEN_COMMAND_FAILED')
    return result.stdout.decode('utf-8', 'replace').strip()


def show(unit, prop):
    return run(SYSTEMCTL + ['show', unit, '--property=' + prop, '--value'])


def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()


def state():
    value = json.loads(STATE.read_bytes())
    require(value.get('executionId') == ID and value.get('runtimeTemplateSha256') == TEMPLATE_SHA, 'REOPEN_RUNTIME_NOT_SELECTED')
    return value


def gate_open(directory):
    return (directory / 'open.json').exists() or (directory / 'open.json').is_symlink()


def https(path):
    raw = socket.create_connection(('127.0.0.1', 443), 15)
    connection = http.client.HTTPSConnection(HOST, timeout=15, context=ssl.create_default_context())
    connection.sock = ssl.create_default_context().wrap_socket(raw, server_hostname=HOST)
    try:
        connection.request('GET', path, headers={'Host': HOST, 'Connection': 'close', 'Accept-Encoding': 'identity'})
        response = connection.getresponse()
        return response.status, response.read(262145)
    finally:
        connection.close()


def check_stopped():
    """Read-only: exactly the state the failed cutover left, and nothing else holding the data."""
    require(sha(R10 / 'ai-deployment-manifest.json') == MANIFEST_SHA and sha(R10 / 'runtime/linux-runtime-template.json') == TEMPLATE_SHA,
            'REOPEN_RUNTIME_FILES_CHANGED')
    current = state()
    require(current.get('status') == 'stopped' and current.get('pending') is None and current['resources'].get('container') == {},
            'REOPEN_RUNTIME_NOT_STOPPED')
    for unit in (MAIN, RECOVERY):
        require(show(unit, 'ActiveState') in ('inactive', 'failed'), 'REOPEN_UNIT_ACTIVE')
    require(str(R10) + '/runtime/linux-runner.py' in show(MAIN, 'ExecStart') and show(MAIN, 'NeedDaemonReload') == 'no',
            'REOPEN_UNIT_NOT_REVIEW10')
    # No round-11 job, timer or recovery may be running.
    listed = run(SYSTEMCTL + ['list-units', '--all', '--plain', '--no-legend', 'ido-creation-review11*'])
    for line in filter(None, listed.splitlines()):
        require(line.split()[2] in ('inactive', 'failed'), 'REOPEN_REVIEW11_UNIT_RUNNING')
    # No container at all on either database volume, and none of this deployment.
    for volume in VOLUMES:
        require(run(DOCKER + ['container', 'ls', '-aq', '--filter', 'volume=' + volume]) == '', 'REOPEN_VOLUME_IN_USE')
    require(run(DOCKER + ['container', 'ls', '-aq', '--filter', 'label=io.ido.mobile-candidate-deployment=' + ID]) == '', 'REOPEN_CONTAINERS_PRESENT')
    for directory in [R10 / 'admission', *SRV.glob('creation-review11*/admission')]:
        require(not gate_open(directory), 'REOPEN_GATE_ALREADY_OPEN')
    require(Path('/etc/systemd/system/' + TIMER).is_file() and show(TIMER, 'ActiveState') in ('inactive', 'failed'), 'REOPEN_TIMER_UNEXPECTED')
    return dict(runtime='creation-review10', runtimeStatus=current['status'],
                review11Recovery=(PRIVATE / 'creation-review11-recover-previous-20261022-v1').exists())


def no_review11_running():
    listed = run(SYSTEMCTL + ['list-units', '--all', '--plain', '--no-legend', 'ido-creation-review11*'])
    for line in filter(None, listed.splitlines()):
        require(line.split()[2] in ('inactive', 'failed'), 'REOPEN_REVIEW11_UNIT_RUNNING')


def release_maintenance():
    """Only the round-11 maintenance PostgreSQL container of each database volume: fast shutdown (SIGINT: clean
    checkpoint, exit 0), then remove the container without its volume. Anything else on a volume refuses."""
    no_review11_running()
    current = state()
    require(current.get('status') == 'stopped' and current['resources'].get('container') == {}
            and show(MAIN, 'ActiveState') in ('inactive', 'failed'), 'REOPEN_RUNTIME_NOT_STOPPED')
    holders = []
    for role, volume in zip(('app-db', 'identity-db'), VOLUMES):
        ids = run(DOCKER + ['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + volume]).split()
        require(len(ids) <= 1, 'REOPEN_VOLUME_HOLDERS_UNEXPECTED')
        if not ids: continue
        info = json.loads(run(DOCKER + ['inspect', '--type', 'container', ids[0]]))[0]
        name = info['Name'].lstrip('/'); match = MAINTENANCE.match(name)
        mounts = [(m.get('Type'), m.get('Name'), m.get('Destination')) for m in info.get('Mounts', [])]
        require(match is not None and match.group(1) == role and info['Config']['Labels'].get('io.ido.review11-maintenance.role') == role
                and info['Image'] == DB_IMAGES[role] and info['HostConfig'].get('NetworkMode') == 'none'
                and ('volume', volume, '/var/lib/postgresql/data') in mounts
                and not any(kind == 'volume' and named != volume for kind, named, _ in mounts), 'REOPEN_VOLUME_HOLDER_FOREIGN')
        holders.append((role, volume, info))
    released = {}
    for role, volume, info in holders:
        if info['State']['Running']:
            run(DOCKER + ['kill', '--signal=SIGINT', info['Id']])
            deadline = time.monotonic() + 180
            while True:
                after = json.loads(run(DOCKER + ['inspect', '--type', 'container', info['Id']]))[0]['State']
                if not after['Running']: break
                require(time.monotonic() < deadline, 'REOPEN_MAINTENANCE_SHUTDOWN_TIMEOUT')
                time.sleep(2)
            require(after['ExitCode'] == 0, 'REOPEN_MAINTENANCE_SHUTDOWN_UNCLEAN')
        else:
            after = info['State']
        run(DOCKER + ['container', 'rm', info['Id']])  # Never -v: the named database volume stays.
        require(run(DOCKER + ['volume', 'inspect', '--format', '{{.Name}}', volume]) == volume, 'REOPEN_VOLUME_MISSING')
        released[role] = dict(container=info['Name'].lstrip('/'), exitCode=after['ExitCode'], wasRunning=info['State']['Running'])
    return released


def wait_ready(seconds=420):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            current = state()
            if show(MAIN, 'ActiveState') == 'active' and current.get('status') == 'ready' and current.get('pending') is None:
                status, raw = https('/mobile-candidate/app-api/api/health/ready')
                health = json.loads(raw) if status == 200 else {}
                if health.get('ok') is True and health.get('schemaCompatible') is True \
                        and health.get('databaseSchemaVersion') == '0138_designer_order_intents':
                    return health
        except (OSError, ValueError, json.JSONDecodeError):
            pass
        require(show(MAIN, 'ActiveState') in ('activating', 'active', 'inactive'), 'REOPEN_START_FAILED')
        time.sleep(5)
    raise ValueError('REOPEN_READY_TIMEOUT')


def verify_new_api():
    containers = state()['resources']['container']
    api = json.loads(run(DOCKER + ['inspect', '--type', 'container', containers['api']]))[0]
    require(api['Image'] == API_IMAGE and api['State']['Running'] is True, 'REOPEN_API_IMAGE')
    status, raw = https('/mobile-candidate/app-api/api/agent-runtime/api/v1/health/ready')
    require(status == 200 and json.loads(raw).get('status') == 'ok', 'REOPEN_AGENT_NOT_READY')
    return True


def check_running():
    """Read-only: the review-10 runtime this tool started is ready, the entry is still closed and only its own two
    database containers hold the volumes (state after a refused probe, 2026-10-26)."""
    no_review11_running()
    require(sha(R10 / 'ai-deployment-manifest.json') == MANIFEST_SHA and sha(R10 / 'runtime/linux-runtime-template.json') == TEMPLATE_SHA,
            'REOPEN_RUNTIME_FILES_CHANGED')
    current = state()
    require(current.get('status') == 'ready' and current.get('pending') is None and show(MAIN, 'ActiveState') == 'active', 'REOPEN_RUNTIME_NOT_READY')
    own = current['resources']['container']
    for role, volume in zip(('app-db', 'identity-db'), VOLUMES):
        held = run(DOCKER + ['container', 'ls', '-aq', '--no-trunc', '--filter', 'volume=' + volume]).split()
        require(held == [own.get(role)], 'REOPEN_VOLUME_HOLDER_FOREIGN')
    for directory in [R10 / 'admission', *SRV.glob('creation-review11*/admission')]:
        require(not gate_open(directory), 'REOPEN_GATE_ALREADY_OPEN')
    require(Path('/etc/systemd/system/' + TIMER).is_file() and show(TIMER, 'ActiveState') in ('inactive', 'failed'), 'REOPEN_TIMER_UNEXPECTED')
    return dict(runtime='creation-review10', runtimeStatus=current['status'])


def close_gate():
    path = R10 / 'admission' / 'open.json'
    if path.exists() or path.is_symlink(): path.unlink()
    directory = os.open(R10 / 'admission', os.O_RDONLY | os.O_DIRECTORY)
    try: os.fsync(directory)
    finally: os.close(directory)


def open_and_finish():
    # The closed edge admits only health paths, so the public route probe runs after opening (as every switch did).
    open_gate()
    try:
        status, raw = https('/mobile-candidate/app-api/api/health/ready')
        require(status == 200 and json.loads(raw).get('ok') is True, 'REOPEN_PUBLIC_NOT_READY')
        status, _ = https('/mobile-candidate/app-api/api/me/viewing-history?limit=1')
        require(status == 401, 'REOPEN_VIEWING_HISTORY_ROUTE')
    except BaseException:
        close_gate()  # Never leave the entry open on a runtime that failed its public checks.
        raise
    run(SYSTEMCTL + ['enable', '--now', TIMER])
    require(show(TIMER, 'UnitFileState') == 'enabled' and show(TIMER, 'ActiveState') == 'active', 'REOPEN_TIMER_NOT_ACTIVE')
    say(status='review10-reopened', admissionOpen=True, retentionTimer=TIMER, databaseChanged=False, mobileBuilds=0)
    return 0


def open_gate():
    path = R10 / 'admission' / 'open.json'
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o444)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(RECORD); stream.flush(); os.fsync(stream.fileno())
    os.chmod(path, 0o444)
    directory = os.open(R10 / 'admission', os.O_RDONLY | os.O_DIRECTORY)
    try: os.fsync(directory)
    finally: os.close(directory)
    meta = path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and stat.S_IMODE(meta.st_mode) == 0o444 and path.read_bytes() == RECORD, 'REOPEN_GATE_WRITE')


def main(action):
    require(action in ('check', 'reopen', 'release-reopen', 'open-running'), 'REOPEN_ACTION')
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'REOPEN_WRONG_HOST')
    # The shared maintenance lock every switch holds: refuse while another operation owns it.
    lock = os.open(PRIVATE / 'lock', os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError: raise ValueError('REOPEN_MAINTENANCE_BUSY')
        if action == 'open-running':
            say(status='review10-running-checked', **check_running())
            verify_new_api()
            return open_and_finish()
        if action == 'release-reopen':
            say(status='review10-maintenance-released', released=release_maintenance())
        before = check_stopped()
        say(status='review10-reopen-checked', **before)
        if action == 'check': return 0
        for unit in (MAIN, RECOVERY):
            if show(unit, 'ActiveState') == 'failed': run(SYSTEMCTL + ['reset-failed', unit])
        say(status='review10-reopen-starting')
        run(SYSTEMCTL + ['start', MAIN], timeout=630)
        health = wait_ready()
        verify_new_api()
        say(status='review10-runtime-ready', releaseSha=health.get('releaseSha'))
        return open_and_finish()
    finally:
        os.close(lock)


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1] if len(sys.argv) == 2 else ''))
    except Exception as error:
        code = str(error) if isinstance(error, ValueError) and str(error).startswith('REOPEN_') else type(error).__name__
        say(status='review10-reopen-refused', code=code, automaticRetry=False)
        sys.exit(1)
