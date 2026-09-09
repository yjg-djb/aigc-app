"""Fixed, public-only login update. Never read or replace a private credential."""
import copy
import hashlib
import html
import http.client
import importlib.util
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import subprocess
import sys
import tempfile
import time
from urllib.parse import urlencode, urlsplit

ID = '34bcd68236c945dcaa6c181b1d505867'
VERSION = 'login-theme-20260909-v1'
BASE = Path('/srv/ido-mobile-candidate-v1')
DEST = BASE / VERSION
STATE = Path('/var/lib/ido-mobile-candidate-v1')
UNITS = Path('/etc/systemd/system')
MAIN = 'ido-mobile-candidate-v1.service'
RECOVERY = 'ido-mobile-candidate-v1-recovery.service'
ORIGIN = 'https://staging.fcztcx.com'
PREFIX = '/mobile-candidate/auth'
REALM = 'ido-candidate-' + ID
MANIFEST_SHA256 = '__CLOSURE_SHA256__'
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}
LIMIT = 3 * 1024 * 1024


class UpdateError(Exception):
    def __init__(self, code, *, stage=None, exit_code=None, error_type=None):
        super().__init__(code)
        self.stage, self.exit_code, self.error_type = stage, exit_code, error_type


def in_stage(stage, operation, *args, **kwargs):
    """Retain a fixed operation label without copying child errors or private input."""
    try:
        return operation(*args, **kwargs)
    except UpdateError as error:
        if error.stage is None: error.stage = stage
        raise
    except Exception as error:
        raise UpdateError('UPDATE_STAGE_FAILED', stage=stage, error_type=type(error).__name__) from None


def failure_report(error):
    result = {'code': str(error) if isinstance(error, UpdateError) else 'UPDATE_UNEXPECTED_FAILURE',
              'stage': getattr(error, 'stage', None) or 'validation'}
    if isinstance(error, UpdateError) and error.exit_code is not None:
        result['exitCode'] = error.exit_code
    result['errorType'] = getattr(error, 'error_type', None) or type(error).__name__
    return result
def require(condition, code):
    if not condition: raise UpdateError(code)
def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('ascii')


def target(root=True):
    require(sys.platform == 'linux' and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'UPDATE_TARGET_MISMATCH')
    import pwd
    require(os.geteuid() == 0 if root else pwd.getpwuid(os.geteuid()).pw_name == 'ecs-user', 'UPDATE_USER_MISMATCH')


def safe_directory(path, owners=(0,)):
    require(path.is_absolute(), 'UPDATE_PATH_INVALID')
    for item in (path, *path.parents):
        metadata = item.lstat()
        require(stat.S_ISDIR(metadata.st_mode) and metadata.st_uid in owners and not metadata.st_mode & 0o022,
                'UPDATE_DIRECTORY_UNSAFE')


def read_public(path, owners=(0,), maximum=LIMIT):
    safe_directory(path.parent, owners)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid in owners and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= maximum, 'UPDATE_PUBLIC_FILE_UNSAFE')
        raw = bytearray()
        while len(raw) <= maximum:
            block = os.read(fd, min(8192, maximum + 1 - len(raw)))
            if not block: break
            raw.extend(block)
        after = os.fstat(fd)
        current = path.lstat()
        identity = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_gid, s.st_size, s.st_nlink, s.st_mtime_ns, s.st_ctime_ns)
        require(identity(before) == identity(after) == identity(current) and len(raw) == before.st_size,
                'UPDATE_PUBLIC_FILE_CHANGED')
        return bytes(raw)
    finally: os.close(fd)


def load_manifest(source, owners=(0,)):
    raw = read_public(source / 'update-manifest.json', owners, 65536)
    require(sha(raw) == MANIFEST_SHA256, 'UPDATE_MANIFEST_DIGEST')
    value = json.loads(raw)
    require(value['executionId'] == ID and value['version'] == VERSION and value['destination'] == str(DEST), 'UPDATE_MANIFEST_BINDING')
    return value


def verify_files(source, expected, owners=(0,)):
    for name, spec in expected.items():
        require(not Path(name).is_absolute() and '..' not in Path(name).parts, 'UPDATE_MANIFEST_PATH')
        raw = read_public(source / name, owners)
        require(len(raw) == spec['bytes'] and sha(raw) == spec['sha256'], 'UPDATE_PUBLIC_FILE_DIGEST')


def module(source, name):
    spec = importlib.util.spec_from_file_location('ido_theme_update_' + name, source / 'runtime' / (name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


def run(args, timeout=30, allowed=(0,)):
    # These are fixed systemctl / owned helper commands, never arbitrary user text.
    with tempfile.TemporaryFile() as sink:
        process = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=sink, stderr=subprocess.DEVNULL,
                                 env=ENV, timeout=timeout, check=False)
        if process.returncode not in allowed:
            raise UpdateError('UPDATE_COMMAND_FAILED', exit_code=process.returncode)
        require(sink.tell() <= 65536, 'UPDATE_COMMAND_OUTPUT_LIMIT')
        sink.seek(0)
        return sink.read()


def systemctl(*args, timeout=30, allowed=(0,)):
    return run(['/usr/bin/systemctl', *args], timeout, allowed)


def pin():
    receipt = json.loads(read_public(Path('/etc/ido-mobile-candidate-v1/receipt.json'), maximum=8192))
    value = receipt['authorityPin']
    require(re.fullmatch('[a-f0-9]{64}', value) is not None, 'UPDATE_AUTHORITY_PIN')
    # Metadata only: the installer never opens these private files.
    for name in ('runtime.cred', 'tls.cred'):
        item = Path('/etc/ido-mobile-candidate-v1', name).lstat()
        require(stat.S_ISREG(item.st_mode) and item.st_uid == 0 and item.st_nlink == 1
                and stat.S_IMODE(item.st_mode) == 0o400, 'UPDATE_EXISTING_CREDENTIAL_METADATA')
    return value


def dropins(authority):
    runner = '/usr/bin/python3 -I -B ' + (DEST / 'runtime/linux-runner.py').as_posix()
    return {
        MAIN: ('[Service]\nExecStart=\nExecStart=' + runner + ' --run ' + ID + ' ' + authority +
               '\nExecStopPost=\nExecStopPost=' + runner + ' --recover ' + ID + ' ' + authority + '\n').encode(),
        RECOVERY: ('[Service]\nExecStart=\nExecStart=' + runner + ' --recover ' + ID + ' ' + authority + '\n').encode(),
    }


def verify_units(authority):
    expected = module(BASE, 'linux-service').render(ID, authority)
    managed = dropins(authority)
    for name, content in expected.items():
        require(read_public(UNITS / name) == content.encode(), 'UPDATE_ORIGINAL_UNIT_CHANGED')
        path = UNITS / (name + '.d')
        if path.exists():
            safe_directory(path)
            for item in path.iterdir():
                require(item.name == '80-ido-login-theme.conf' and read_public(item) == managed[name], 'UPDATE_UNEXPECTED_DROPIN')
        # Additional runtime/vendor overrides would make an on-disk check insufficient.
        reported = systemctl('show', name, '--property=FragmentPath,DropInPaths', '--value').decode().splitlines()
        allowed = {str(UNITS / name), '', str(path / '80-ido-login-theme.conf')}
        require(len(reported) == 2 and all(row in allowed for row in reported), 'UPDATE_EFFECTIVE_UNIT_CHANGED')


def state_snapshot(manifest):
    import pwd
    uid = pwd.getpwnam('ecs-user').pw_uid
    raw = read_public(STATE / 'state.json', (0, uid), 16384)
    value = json.loads(raw)
    require(value['executionId'] == ID and value['authoritySha256'] == pin(), 'UPDATE_STATE_BINDING')
    require(value['runtimeTemplateSha256'] in (manifest['oldTemplateSha256'], manifest['newTemplateSha256']), 'UPDATE_STATE_TEMPLATE_UNKNOWN')
    return value


def write_new(path, raw, mode=0o644):
    safe_directory(path.parent)
    if path.exists() or path.is_symlink():
        require(read_public(path) == raw, 'UPDATE_EXISTING_FILE_DIFFERS')
        return
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, mode)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
    except BaseException:
        # Never delete an ambiguous or partial installation. --install may be retried
        # only when all existing public bytes match the reviewed package.
        raise


def install(source, manifest, owners):
    verify_files(BASE, manifest['baseline'])
    safe_directory(BASE)
    paths = [DEST, DEST / 'runtime', DEST / 'release', DEST / 'release' / ID]
    for path in paths:
        if not path.exists(): path.mkdir(mode=0o755)
        safe_directory(path)
    for name in manifest['files']:
        write_new(DEST / name, read_public(source / name, owners))
    write_new(DEST / 'update-manifest.json', read_public(source / 'update-manifest.json', owners))
    write_new(DEST / 'install-login-theme.py', read_public(source / 'install-login-theme.py', owners))
    verify_files(DEST, manifest['files'])
    print(json.dumps({'status': 'login-theme-public-runtime-installed', 'destination': str(DEST), 'servicesChanged': False}), flush=True)


def migrated_state(value, old_state, new_state, manifest, authority, forward):
    old_state.validate(value, ID, authority)
    require(value['status'] == 'stopped' and value['pending'] is None and not value['resources']['container']
            and not value['resources']['network'], 'UPDATE_STOP_NOT_CONFIRMED')
    require(set(value['resources']['volume']) == {'app-db', 'identity-db'}, 'UPDATE_EXISTING_VOLUMES_REQUIRED')
    result = copy.deepcopy(value)
    result['runtimeTemplateSha256'] = manifest['newTemplateSha256' if forward else 'oldTemplateSha256']
    result['revision'] += 1
    new_state.validate(result, ID, authority)
    return result


def migrate(manifest, authority, forward):
    """Use the existing fd-held lock, then validate both sides of one pin migration."""
    target(root=False)
    before, after = (BASE, DEST) if forward else (DEST, BASE)
    old_state, new_state = module(before, 'linux-state'), module(after, 'linux-state')
    journal = old_state.Journal(ID, authority)
    try:
        previous = journal.snapshot
        result = migrated_state(previous, old_state, new_state, manifest, authority, forward)
        raw = canonical(result) + b'\n'
        journal._unchanged()
        name = '.login-theme-transition-' + os.urandom(16).hex() + '.tmp'
        fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=journal._parent)
        try:
            with os.fdopen(fd, 'wb') as stream:
                stream.write(raw); stream.flush(); os.fsync(stream.fileno())
            journal._unchanged()
            os.replace(name, 'state.json', src_dir_fd=journal._parent, dst_dir_fd=journal._parent)
            os.fsync(journal._parent)
            # _read validates the old template. Validate the new record independently;
            # do not teach either supervisor to accept an alternative template pin.
        finally:
            try: os.unlink(name, dir_fd=journal._parent)
            except FileNotFoundError: pass
    finally: journal.close()
    journal = new_state.Journal(ID, authority)
    try:
        require(journal.snapshot == result, 'UPDATE_STATE_TRANSITION_VERIFY')
    finally: journal.close()
    print(json.dumps({'status': 'login-theme-template-transitioned', 'forward': forward, 'databaseVolumesRetained': True}), flush=True)


def as_service(mode):
    return run(['/usr/bin/sudo', '-n', '-u', 'ecs-user', '/usr/bin/python3', '-I', '-B',
                str(DEST / 'install-login-theme.py'), mode], timeout=30)


def stop_owned():
    systemctl('stop', MAIN, RECOVERY, timeout=520)
    for name in (MAIN, RECOVERY):
        value = systemctl('show', name, '--property=ActiveState', '--value').strip()
        require(value in (b'inactive', b'failed'), 'UPDATE_SERVICE_STILL_RUNNING')


def reset_failed_owned():
    """A stopped oneshot may be garbage-collected after daemon-reload.

    ResetFailedUnit does not load absent units on systemd 255. Inspect fresh
    state and only reset an actual failure/start limit; never allow a generic
    nonzero command to pass. The fixed unit files are verified by the caller.
    """
    def inspect(name):
        raw = systemctl('show', name, '--property=LoadState,ActiveState,Result')
        lines = raw.decode('ascii').splitlines()
        fields = dict(line.split('=', 1) for line in lines)
        require(len(lines) == 3 and set(fields) == {'LoadState', 'ActiveState', 'Result'}, 'UPDATE_RESET_STATE_INVALID')
        require(fields['LoadState'] == 'loaded' and fields['ActiveState'] in ('inactive', 'failed'), 'UPDATE_RESET_STATE_UNEXPECTED')
        return fields

    for name, role in ((MAIN, 'main'), (RECOVERY, 'recovery')):
        current = in_stage('inspect-' + role + '-reset-state', inspect, name)
        if current['ActiveState'] == 'failed' or current['Result'] == 'start-limit-hit':
            in_stage('reset-' + role + '-failed', systemctl, 'reset-failed', name)
            current = in_stage('verify-' + role + '-reset-state', inspect, name)
        in_stage('verify-' + role + '-reset-state', require,
                 current['ActiveState'] == 'inactive' and current['Result'] == 'success', 'UPDATE_RESET_NOT_CONFIRMED')


def write_dropins(authority):
    for name, raw in dropins(authority).items():
        directory = UNITS / (name + '.d')
        if not directory.exists(): directory.mkdir(mode=0o755)
        safe_directory(directory)
        write_new(directory / '80-ido-login-theme.conf', raw)


def remove_dropins(authority):
    for name, raw in dropins(authority).items():
        path = UNITS / (name + '.d') / '80-ido-login-theme.conf'
        if path.exists():
            require(read_public(path) == raw, 'UPDATE_DROPIN_CHANGED')
            path.unlink()  # Only this exact verified file; keep its directory and all data.


class LocalHTTPS(http.client.HTTPSConnection):
    def connect(self):
        stream = socket.create_connection(('127.0.0.1', 443), timeout=self.timeout)
        self.sock = self._context.wrap_socket(stream, server_hostname='staging.fcztcx.com')


def get_local(path, maximum=LIMIT):
    require(path.startswith(PREFIX + '/') and '\r' not in path and '\n' not in path, 'UPDATE_HTTP_PATH')
    connection = LocalHTTPS('staging.fcztcx.com', timeout=15, context=ssl.create_default_context())
    try:
        connection.request('GET', path, headers={'Host': 'staging.fcztcx.com'})
        response = connection.getresponse()
        raw = response.read(maximum + 1)
        require(response.status == 200 and len(raw) <= maximum, 'UPDATE_LOGIN_HTTP_FAILED')
        return raw
    finally: connection.close()


def verify_login(manifest):
    oidc = json.loads(get_local(PREFIX + '/realms/' + REALM + '/.well-known/openid-configuration', 65536))
    require(oidc['issuer'] == ORIGIN + PREFIX + '/realms/' + REALM, 'UPDATE_ISSUER_CHANGED')
    query = urlencode({'client_id': 'ido-mobile', 'redirect_uri': 'fcztcx://oauth/callback',
        'response_type': 'code', 'scope': 'openid', 'code_challenge': 'a' * 43,
        'code_challenge_method': 'S256', 'prompt': 'login', 'state': 'theme-layout-verification'})
    text = get_local(PREFIX + '/realms/' + REALM + '/protocol/openid-connect/auth?' + query, 262144).decode('utf-8')
    require(all(value in text for value in ('ido-login-tabs', 'ido-logo', 'name="username"', 'name="password"')), 'UPDATE_THEME_NOT_SELECTED')
    match = re.search(r'href="([^"]*/css/ido-login\.css)"', text)
    require(match is not None, 'UPDATE_THEME_CSS_MISSING')
    url = urlsplit(html.unescape(match.group(1)))
    require(not url.netloc or url.netloc == 'staging.fcztcx.com', 'UPDATE_THEME_RESOURCE_ORIGIN')
    for path, name in ((url.path, 'ido-login.css'), (url.path.rsplit('/css/', 1)[0] + '/img/login-reference.png', 'ido-login-reference.png')):
        raw = get_local(path)
        expected = manifest['files'][f'release/{ID}/{name}']
        require(len(raw) == expected['bytes'] and sha(raw) == expected['sha256'], 'UPDATE_THEME_RESOURCE_DIGEST')
    return {'status': 'login-theme-active-loopback-verified', 'credentialsRead': False, 'realmChanged': False,
            'accountsReset': False, 'nginxChanged': False, 'publicInternetVerified': False, 'realDeviceVerified': False}


def rollback(manifest, authority):
    in_stage('rollback-unit-verification', verify_units, authority)
    in_stage('rollback-stop', stop_owned)
    current = in_stage('rollback-state-inspection', state_snapshot, manifest)
    if current['runtimeTemplateSha256'] == manifest['newTemplateSha256']:
        in_stage('rollback-template-migration', as_service, '--migrate-back')
    else:
        in_stage('rollback-stop-confirmation', require,
                 current['status'] == 'stopped' and not current['resources']['container']
                 and not current['resources']['network'] and current['pending'] is None, 'UPDATE_ROLLBACK_STOP_REQUIRED')
    in_stage('rollback-dropin-removal', remove_dropins, authority)
    in_stage('rollback-daemon-reload', systemctl, 'daemon-reload')
    in_stage('rollback-reset-failed', reset_failed_owned)
    in_stage('rollback-start', systemctl, 'start', MAIN, timeout=630)
    active = in_stage('rollback-active-inspection', systemctl, 'is-active', MAIN).strip()
    in_stage('rollback-active-confirmation', require, active == b'active', 'UPDATE_ROLLBACK_START_FAILED')
    current = in_stage('rollback-final-state', state_snapshot, manifest)
    in_stage('rollback-pin-confirmation', require, current['runtimeTemplateSha256'] == manifest['oldTemplateSha256'], 'UPDATE_ROLLBACK_PIN_FAILED')
    return {'status': 'login-theme-rolled-back', 'databaseVolumesRetained': True, 'credentialsChanged': False}


def activate(manifest, authority):
    try:
        in_stage('activation-stop', stop_owned)
        in_stage('activation-template-migration', as_service, '--migrate-forward')
        in_stage('activation-dropin-installation', write_dropins, authority)
        in_stage('activation-daemon-reload', systemctl, 'daemon-reload')
        in_stage('activation-reset-failed', reset_failed_owned)
        in_stage('activation-start', systemctl, 'start', MAIN, timeout=630)
        active = in_stage('activation-active-inspection', systemctl, 'is-active', MAIN).strip()
        in_stage('activation-active-confirmation', require, active == b'active', 'UPDATE_SERVICE_NOT_ACTIVE')
        print(json.dumps(in_stage('activation-login-verification', verify_login, manifest)))
    except Exception as error:
        activation_failure = failure_report(error)
        try:
            report = rollback(manifest, authority)
            report['rollbackStage'] = 'complete'
        except Exception as rollback_error:
            rollback_failure = failure_report(rollback_error)
            report = {'status': 'login-theme-update-needs-recovery', 'automaticRollbackConfirmed': False,
                      'rollbackStage': rollback_failure['stage'], 'rollbackFailure': rollback_failure,
                      'nextCommand': '/usr/bin/python3 -I -B ' + str(Path(__file__).absolute()) + ' --rollback'}
        report.update({'activationStage': activation_failure['stage'], 'activationFailure': activation_failure})
        print(json.dumps(report), flush=True)
        raise UpdateError('UPDATE_ACTIVATION_FAILED', stage=activation_failure['stage']) from None


def main():
    require(len(sys.argv) == 2, 'UPDATE_ARGUMENTS')
    action = sys.argv[1]
    require(action in ('--check', '--install', '--activate', '--verify', '--rollback', '--migrate-forward', '--migrate-back'), 'UPDATE_ARGUMENTS')
    migrating = action.startswith('--migrate-')
    target(root=not migrating)
    import pwd
    owners = (0, pwd.getpwnam('ecs-user').pw_uid)
    source = Path(__file__).absolute().parent
    # Uploads may belong to ecs-user; the installed executable must be root-owned.
    manifest = load_manifest(source, owners if action in ('--check', '--install') else (0,))
    verify_files(source, manifest['files'], owners if action in ('--check', '--install') else (0,))
    verify_files(BASE, manifest['baseline'])
    require(sha(read_public(BASE / 'public-manifest.json')) == manifest['sourceManifestSha256'], 'UPDATE_BASE_MANIFEST_CHANGED')
    if migrating:
        # Private receipt is root-readable. The validated public journal already
        # carries the identical public authority digest; no private file is opened.
        value = json.loads(read_public(STATE / 'state.json', owners, 16384))
        migrate(manifest, value['authoritySha256'], action == '--migrate-forward')
        return
    authority = pin()
    verify_units(authority)
    current = state_snapshot(manifest)
    if action == '--check':
        print(json.dumps({'status': 'login-theme-update-preflight-ready', 'readOnly': True,
            'currentTemplateSha256': current['runtimeTemplateSha256'], 'runtimeStatus': current['status'],
            'themeFiles': 6, 'requiresCandidateRestart': True, 'credentialsRead': False, 'realmChanged': False}))
    elif action == '--install': install(source, manifest, owners)
    else:
        require(source == DEST, 'UPDATE_RUN_INSTALLED_EXECUTABLE')
        if action == '--verify': print(json.dumps(verify_login(manifest)))
        elif action == '--rollback': print(json.dumps(rollback(manifest, authority)))
        else:
            require(current['runtimeTemplateSha256'] == manifest['oldTemplateSha256'] and current['status'] == 'ready', 'UPDATE_ORIGINAL_READY_REQUIRED')
            verify_files(DEST, manifest['files'])
            activate(manifest, authority)


if __name__ == '__main__':
    try: main()
    except (Exception, KeyboardInterrupt) as error:
        print(json.dumps({'status': 'login-theme-update-stopped', **failure_report(error),
                          'credentialsRead': False, 'automaticDataDeletionExecuted': False, 'stopHere': True}), flush=True)
        sys.exit(1)
