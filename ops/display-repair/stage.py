"""Stage an offline four-file AI repair. No stop/start, gate or database writes.

The outer upload command pins the entire archive. This tool independently checks
every payload, the actual running images and all old immutable runtime sources.
Interrupted staging is retained; it cannot be blindly overwritten/retried.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys
import types

ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
PREFIX = 'ido-mobile-candidate-v1-' + ID
TOOLS = Path('/srv/ido-mobile-candidate-v1/display-stability-tools-20260923-v1')
BASE_TAG = 'ido-display-repair-base:20260923'


def require(ok):
    if ok is not True:
        raise ValueError('DISPLAY_STAGE_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def safe_read(path, limit=5 * 1024 * 1024, protected=False):
    for parent in path.parents:
        value = parent.lstat()
        require(stat.S_ISDIR(value.st_mode) and not stat.S_ISLNK(value.st_mode))
        if protected:
            require(value.st_uid == 0 and not value.st_mode & 0o022)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    def identity(value):
        return (value.st_dev, value.st_ino, value.st_mode, value.st_uid, value.st_gid,
                value.st_nlink, value.st_size, value.st_mtime_ns, value.st_ctime_ns)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and 0 < before.st_size <= limit)
        if protected:
            require(before.st_uid == 0 and not before.st_mode & 0o022)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(limit + 1)
        after = os.fstat(fd)
        require(identity(before) == identity(after) == identity(path.lstat()) and len(raw) == before.st_size)
        return raw
    finally:
        os.close(fd)


def command(args, timeout=30):
    result = subprocess.run(args, capture_output=True, timeout=timeout)
    if result.returncode:
        # Do not expose arbitrary runtime/docker diagnostics or configuration.
        raise RuntimeError('DISPLAY_STAGE_COMMAND_FAILED: ' + args[0])
    return result.stdout


def docker(*args, timeout=30):
    return command(['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock', *args], timeout)


def module(name, raw):
    value = types.ModuleType(name)
    exec(compile(raw, name, 'exec'), value.__dict__)
    return value


def write_new(path, raw, mode=0o444):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def fsync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def verify_payload(folder, expected):
    raw = safe_read(folder / 'delivery.json')
    require(sha(raw) == expected)
    delivery = json.loads(raw)
    require(delivery['format'] == 'ido-display-repair-stage-v1')
    files = {'delivery.json': raw}
    for name, pin in delivery['files'].items():
        require(not Path(name).is_absolute() and '..' not in Path(name).parts and '\\' not in name)
        content = safe_read(folder / name)
        require(dict(bytes=len(content), sha256=sha(content)) == pin)
        files[name] = content
    return delivery, files


def main():
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(len(sys.argv) == 2 and re.fullmatch('[a-f0-9]{64}', sys.argv[1]) is not None)
    delivery, files = verify_payload(Path(__file__).absolute().parent, sys.argv[1])
    derive = module('display_derive', files['derive.py'])
    patch = json.loads(files['display-repair-source.json'])
    require(patch['sourceCommit'] == delivery['sourceCommit'] and patch['baseImage'] == derive.BASE
            and set(patch['patches']) == set(derive.PATCHES))
    before = Path(derive.BEFORE)
    # Validate the entire current runtime before any staging mutation.
    old_raw = safe_read(before / 'ai-deployment-manifest.json', protected=True)
    require(sha(old_raw) == derive.PARENT)
    old = json.loads(old_raw)
    for name, expected in old['files'].items():
        require(derive.pin(safe_read(before / name, protected=True)) == expected)
    for role, image in [('api', derive.API), ('agent', derive.BASE)]:
        actual = json.loads(docker('inspect', PREFIX + '-' + role))[0]
        require(actual['Image'] == image and actual['State']['Running'] is True
                and actual['Config']['Labels'].get('io.ido.mobile-candidate-deployment') == ID
                and actual['Config']['Labels'].get('io.ido.mobile-candidate-role') == role)
        mount = '/candidate/agent-start.py' if role == 'agent' else '/candidate-start.mjs'
        source = before / 'release' / ID / ('agent-start.py' if role == 'agent' else 'api-start.mjs')
        require(any(m['Destination'] == mount and m['Source'] == str(source) for m in actual['Mounts']))
    for unit in ('ido-mobile-candidate-v1.service', 'ido-mobile-candidate-v1-recovery.service'):
        value = command(['/usr/bin/systemctl', 'show', unit, '--property=ExecStart', '--value']).decode()
        require(str(before / 'runtime/linux-runner.py') in value)
    require(not TOOLS.exists() and not TOOLS.is_symlink())
    require(not Path(derive.AFTER).exists() and not Path(derive.AFTER).is_symlink())
    for parent in (TOOLS.parent, *TOOLS.parent.parents):
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    TOOLS.mkdir(mode=0o755)
    for name, raw in files.items():
        path = TOOLS / name
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        write_new(path, raw)
    fsync_dir(TOOLS.parent)
    original = json.loads(docker('image', 'inspect', derive.BASE))[0]
    require(original['Id'] == derive.BASE)
    docker('tag', derive.BASE, BASE_TAG)
    iid = TOOLS / 'image-id.txt'
    docker('build', '--network=none', '--pull=false', '--iidfile', str(iid), str(TOOLS), timeout=600)
    os.chmod(iid, 0o444)
    image = safe_read(iid, protected=True).decode().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', image) is not None)
    actual = json.loads(docker('image', 'inspect', image))[0]
    require(actual['RootFS']['Layers'][:len(original['RootFS']['Layers'])] == original['RootFS']['Layers'])
    for field in ('Env', 'Entrypoint', 'Cmd', 'User', 'WorkingDir', 'Healthcheck'):
        require(actual['Config'].get(field) == original['Config'].get(field))
    proof = json.loads(docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--entrypoint=python', image, '-B', '/app/image-verify.py', timeout=60))
    require(proof['status'] == 'offline-image-verified' and proof['patchSourceCommit'] == patch['sourceCommit'])
    runtime = derive.derive(lambda name: safe_read(before / name, protected=True), image,
                            patch['sourceCommit'], patch['patches'])
    destination = Path(derive.AFTER)
    temporary = destination.with_name('.display-stability-20260923-v1.staging')
    require(not temporary.exists() and not temporary.is_symlink())
    temporary.mkdir(mode=0o755)
    for name, raw in runtime.items():
        path = temporary / name
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        write_new(path, raw)
    (temporary / 'admission').mkdir(mode=0o755)
    for parent, _, _ in os.walk(temporary, topdown=False):
        fsync_dir(Path(parent))
    os.rename(temporary, destination)
    fsync_dir(destination.parent)
    # Exercise the actual successor input reader as the unprivileged service user.
    program = ('import importlib.util,json;from pathlib import Path;'
        'p=Path(' + repr(derive.AFTER) + ')/"runtime/linux-release.py";'
        's=importlib.util.spec_from_file_location("release",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
        'r=m.verify_release_inputs(' + repr(ID) + ',' + repr(AUTHORITY) + ');print(json.dumps(r.recheck()));r.close()')
    inputs = json.loads(command(['/usr/sbin/runuser', '-u', 'ecs-user', '--', '/usr/bin/python3', '-I', '-B', '-c', program]))
    require(inputs['status'] == 'public-release-inputs-verified'
            and inputs['credentialsRead'] is False and inputs['dockerActionsExecuted'] is False)
    catalog = json.loads(command(['/usr/bin/python3', '-I', '-B', str(TOOLS / 'repair-ski-try-on.py')]))
    manifest = json.loads(runtime['ai-deployment-manifest.json'])
    receipt = dict(status='display-repair-staged-not-active', sourceCommit=patch['sourceCommit'],
        parentManifest=derive.PARENT, runtimeManifest=sha(runtime['ai-deployment-manifest.json']),
        beforeTemplate=old['newTemplateSha256'], afterTemplate=manifest['newTemplateSha256'],
        agentImage=image, catalog=catalog, servicesStopped=0, databaseWrites=0, paidCalls=0)
    write_new(TOOLS / 'stage-receipt.json', derive.canonical(receipt))
    fsync_dir(TOOLS)
    print(json.dumps(receipt))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Constant codes only; never include Docker/DB/environment output.
        print('DISPLAY_STAGE_FAILED: ' + type(error).__name__ + '; preserve staging files; do not retry blindly.', file=sys.stderr)
        raise SystemExit(1) from None
