"""Linux-only disposable-container rehearsal. No systemd/Docker daemon access."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys

assert sys.platform == 'linux' and os.geteuid() == 0
assert Path('/.dockerenv').exists() and not Path('/var/run/docker.sock').exists()
assert not Path('/run/systemd/system').exists()
assert socket.gethostname() == 'ido-staging-app-01'
ID = '34bcd68236c945dcaa6c181b1d505867'
PIN = '0' * 64
BASE = Path('/srv/ido-mobile-candidate-v1')
DEST = BASE / 'login-theme-20260909-v1'
PACKAGE = Path('/opt/theme-package')
STATE = Path('/var/lib/ido-mobile-candidate-v1')
assert not BASE.exists() and not STATE.exists()
subprocess.run(['/usr/sbin/useradd', '--uid', '1000', '--create-home', 'ecs-user'], check=True)


def copy_public(source, destination):
    shutil.copytree(source, destination)
    for current, dirs, files in os.walk(destination):
        Path(current).chmod(0o755)
        for name in files: (Path(current) / name).chmod(0o644)


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


copy_public(Path('/input/baseline'), BASE)
copy_public(Path('/input/package'), PACKAGE)
update = load(PACKAGE / 'install-login-theme.py', 'update')
manifest = update.load_manifest(PACKAGE)
update.install(PACKAGE, manifest, (0,))
installed = load(DEST / 'install-login-theme.py', 'installed')
release = installed.module(DEST, 'linux-release')
checked = release.verify_release_inputs(ID, PIN)
assert len(checked.report['files']) == 10
checked.recheck(); checked.close()
STATE.mkdir(mode=0o700)
os.chown(STATE, 1000, 1000)
state = {'format': 'ido-linux-supervisor-state-v1', 'executionId': ID, 'authoritySha256': PIN,
    'runtimeTemplateSha256': manifest['oldTemplateSha256'], 'revision': 100, 'status': 'stopped',
    'resources': {'container': {}, 'network': {}, 'volume': {role: 'ido-mobile-candidate-v1-' + ID + '-' + role
        for role in ('app-db', 'identity-db')}}, 'pending': None}


def put(value):
    (STATE / 'state.json').write_bytes(installed.canonical(value) + b'\n')
    (STATE / 'state.json').chmod(0o600); os.chown(STATE / 'state.json', 1000, 1000)


def service_action(mode):
    pid = os.fork()
    if pid == 0:
        os.setgroups([]); os.setgid(1000); os.setuid(1000)
        sys.argv = [str(DEST / 'install-login-theme.py'), mode]
        try: installed.main()
        except Exception as error:
            print(json.dumps({'rehearsalExpectedOrActualError': type(error).__name__,
                              'code': str(error) if isinstance(error, installed.UpdateError) else 'owned-runtime-refused'}), flush=True)
            os._exit(2)
        os._exit(0)
    return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1])


put(state)
assert service_action('--migrate-forward') == 0
forward = json.loads((STATE / 'state.json').read_bytes())
assert forward['runtimeTemplateSha256'] == manifest['newTemplateSha256']
assert forward['resources'] == state['resources'] and forward['revision'] == 101
assert service_action('--migrate-back') == 0
back = json.loads((STATE / 'state.json').read_bytes())
assert back == {**state, 'revision': 102}
assert (STATE / 'state.json').stat().st_uid == 1000
assert (STATE / 'state.json').stat().st_mode & 0o777 == 0o600

# Hold the actual original owner.lock in an independent service-user process.
ready_read, ready_write = os.pipe()
done_read, done_write = os.pipe()
pid = os.fork()
if pid == 0:
    os.close(ready_read); os.close(done_write)
    os.setgroups([]); os.setgid(1000); os.setuid(1000)
    old = installed.module(BASE, 'linux-state')
    journal = old.Journal(ID, PIN)
    os.write(ready_write, b'1'); os.read(done_read, 1)
    journal.close(); os._exit(0)
os.close(ready_write); os.close(done_read)
assert os.read(ready_read, 1) == b'1'
unchanged = (STATE / 'state.json').read_bytes()
assert service_action('--migrate-forward') == 2
assert (STATE / 'state.json').read_bytes() == unchanged
os.write(done_write, b'1'); os.waitpid(pid, 0)
os.close(ready_read); os.close(done_write)

# A valid starting journal must be refused without changing its pin or revision.
starting = copy.deepcopy(back); starting['status'] = 'starting'
put(starting)
unchanged = (STATE / 'state.json').read_bytes()
assert service_action('--migrate-forward') == 2
assert (STATE / 'state.json').read_bytes() == unchanged

# Corruption of a theme mount must stop before reading or changing the journal.
put(back)
png = DEST / 'release' / ID / 'ido-login-reference.png'
png.write_bytes(png.read_bytes() + b'corruption-test')
unchanged = (STATE / 'state.json').read_bytes()
assert service_action('--migrate-forward') == 2
assert (STATE / 'state.json').read_bytes() == unchanged
assert not list(STATE.glob('.login-theme-transition-*.tmp'))
print(json.dumps({'status': 'linux-public-theme-update-rehearsal-passed', 'publicReleaseFilesVerified': 10,
    'actualJournalForwardAndReverseVerified': True, 'serviceUidAndModePreserved': True,
    'ownerLockContentionRefused': True, 'runningStateRefused': True, 'corruptThemeRefused': True,
    'systemdRestartVerified': False, 'realCredentialRead': False, 'realDatabaseOrServerChanged': False}), flush=True)
