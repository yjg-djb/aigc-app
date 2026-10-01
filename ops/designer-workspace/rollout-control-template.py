"""Sealed stage/check/apply controller. Check never starts services or writes DB."""
import base64
import hashlib
import json
import os
import signal
import socket
import sys
import types
import zlib
from pathlib import Path

SOURCES = None
OLD = Path('/srv/ido-mobile-candidate-v1/ai-operations-maintenance-20260923-v1')
OLD_MANIFEST = '3663489e2252fa596ea64a22d0384f551771f582db65f94cde0670c395738adc'
AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'


def require(ok, code='WORKSPACE_CONTROL_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def module(name, raw, path):
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)  # noqa: S102 - sealed, hash-verified modules only
    return value


def unpack():
    result = {}
    for name, sealed in SOURCES.items():
        raw = zlib.decompress(base64.b64decode(sealed['data']))
        require(sha(raw) == sealed['sha256'])
        result[name] = raw
    return result


def verify_image_proof(derive, role, proof):
    sources = getattr(derive, 'IMAGE_SOURCES', {key: derive.SOURCE for key in derive.IMAGES})
    require(set(sources) == set(derive.IMAGES), 'IMAGE_SOURCE_ROLES_MISMATCH')
    require(proof['status'] == 'offline-image-verified' and proof['sourceCommit'] == sources[role],
            'IMAGE_SOURCE_PROOF_MISMATCH')
    require(proof['role'] == role and proof['files'] == (522 if role == 'api' else 143)
            and proof['runtimeStarted'] is False and proof['paidCalls'] == 0, 'IMAGE_PROOF_INCOMPLETE')
    if role == 'api':
        require(proof['schemaChecksum'] == derive.GENERATION_SCHEMA
                and proof['workspaceSchemaChecksum'] == derive.SCHEMA
                and proof['workspaceOperatorVerified'] is True)


def stage(helper, derive, expected):
    prefix = 'ido-mobile-candidate-v1-' + derive.ID
    before = Path(derive.BEFORE)
    destination = Path(derive.AFTER)
    require(not destination.exists() and not destination.is_symlink(), 'REPAIR_STAGE_ALREADY_EXISTS')
    for role in derive.IMAGES:
        current = json.loads(helper.docker('inspect', prefix + '-' + role))[0]
        require(current['Image'] == derive.OLD_IMAGES[role] and current['State']['Running'] is True)
        labels = current['Config']['Labels']
        require(labels.get('io.ido.mobile-candidate-deployment') == derive.ID
                and labels.get('io.ido.mobile-candidate-role') == role)
        name = 'api-start.mjs' if role == 'api' else 'agent-start.py'
        target = '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'
        require(any(m['Source'] == str(before / 'release' / derive.ID / name)
                    and m['Destination'] == target for m in current['Mounts']))
        base = json.loads(helper.docker('image', 'inspect', derive.BASES[role]))[0]
        built = json.loads(helper.docker('image', 'inspect', derive.IMAGES[role]))[0]
        layers = base['RootFS']['Layers']
        require(built['RootFS']['Layers'][:len(layers)] == layers)
        for key in ('Entrypoint', 'Cmd', 'Env', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes'):
            require(built['Config'].get(key) == base['Config'].get(key))
        executable = 'node' if role == 'api' else 'python'
        args = ['/app/verify-api.mjs'] if role == 'api' else ['-B', '/app/verify-agent.py']
        proof = json.loads(helper.docker('run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
            '--security-opt=no-new-privileges', '--entrypoint', executable, derive.IMAGES[role], *args, timeout=60))
        verify_image_proof(derive, role, proof)
    for unit in ('ido-mobile-candidate-v1.service', 'ido-mobile-candidate-v1-recovery.service'):
        value = helper.command(['/usr/bin/systemctl', 'show', unit, '--property=ExecStart', '--value']).decode()
        require(str(before / 'runtime/linux-runner.py') in value)
    # Parent runtime was fully validated by derive; check protected parent dirs.
    for parent in (destination.parent, *destination.parent.parents):
        info = parent.lstat()
        require(parent.is_dir() and not parent.is_symlink() and info.st_uid == 0 and not info.st_mode & 0o022)
    temporary = destination.with_name('.' + destination.name + '.staging')
    require(not temporary.exists() and not temporary.is_symlink(), 'REPAIR_PARTIAL_STAGE_EXISTS')
    temporary.mkdir(mode=0o755)
    for name, raw in expected.items():
        path = temporary / name
        path.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
        helper.write_new(path, raw)
    (temporary / 'admission').mkdir(mode=0o755)
    for parent, _, _ in os.walk(temporary, topdown=False):
        helper.fsync_dir(Path(parent))
    os.rename(temporary, destination)
    helper.fsync_dir(destination.parent)
    program = ('import importlib.util,json;from pathlib import Path;'
        'p=Path(' + repr(derive.AFTER) + ')/"runtime/linux-release.py";'
        's=importlib.util.spec_from_file_location("release",p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);'
        'r=m.verify_release_inputs(' + repr(derive.ID) + ',' + repr(AUTHORITY) + ');print(json.dumps(r.recheck()));r.close()')
    proof = json.loads(helper.command(['/usr/sbin/runuser', '-u', 'ecs-user', '--', '/usr/bin/python3', '-I', '-B', '-c', program]))
    require(proof['status'] == 'public-release-inputs-verified' and proof['credentialsRead'] is False
            and proof['dockerActionsExecuted'] is False)
    return {'status': 'workspace-staged-not-active', 'manifest': sha(expected['ai-deployment-manifest.json']),
        'template': sha(expected['runtime/linux-runtime-template.json']), 'images': derive.IMAGES,
        'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0}


def run(mode, consent):
    require(mode in ('stage', 'check', 'apply', 'cleanup'))
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    files = unpack()
    own = {name: module('flow_' + name.replace('.', '_'), raw, Path('/verified-memory') / name)
           for name, raw in files.items() if name.endswith('.py')}
    helper, derive, switch = own['stage-support.py'], own['derive-runtime.py'], own['rollout-switch.py']
    switch.configure(own['legacy-flow.py'])
    own['rollout-database.py'].BACKUP = own['legacy-database.py'].backup
    expected = derive.derive(lambda name: helper.safe_read(Path(derive.BEFORE) / name, protected=True))
    plan = switch.scope(derive, sha(expected['ai-deployment-manifest.json']), sha(expected['runtime/linux-runtime-template.json']))
    scope_sha = sha(derive.canonical(plan))
    require((mode in ('stage', 'check') and consent is None)
            or (mode in ('apply', 'cleanup') and consent == scope_sha), 'REPAIR_SCOPE_MISMATCH')
    if mode == 'stage':
        return stage(helper, derive, expected)
    def read(path, digest):
        raw = helper.safe_read(path, protected=True)
        require(sha(raw) == digest, 'INSTALLED_TOOL_CHANGED')
        return raw
    installer = module('verified_flow_installer', read(OLD / 'designer-orders/maintenance-installation.py',
        'f57344aeb7864f6a8176f870905755c364a3610bec6a9be8e331b668fe1bb6f3'), OLD / 'designer-orders/maintenance-installation.py')
    config = module('verified_flow_config', read(OLD / 'management/ai-operations-installation.py',
        '5a474979500f8c5e1dc5d36e56576a727969c757592f8470e00ae1c3c3b80f5c'), OLD / 'management/ai-operations-installation.py')
    config.configure(installer)
    original = installer.verify(OLD_MANIFEST)
    def load(name):
        require(installer.verify(OLD_MANIFEST) == original)
        return module('flow_verified_' + name.replace('/', '_'), original[name], OLD / name)
    entry = load('designer-orders/maintenance-host-entry.py')
    base = load('management/switch-management-login-runtime.py')
    host = switch.host_class(base, derive, expected, own['operations-support.py'],
        own['rollout-database.py'], files['schema.sql'])(entry, installer, OLD_MANIFEST, derive)
    try:
        if mode == 'check':
            return host.check()
        return getattr(host, mode)(lambda value: value == plan and consent == scope_sha)
    finally:
        host.close()


if __name__ == '__main__':
    try:
        def interrupted(_signal, _frame):
            raise RuntimeError('OPERATOR_INTERRUPTED')
        for name in ('SIGTERM', 'SIGHUP'):
            if hasattr(signal, name):
                signal.signal(getattr(signal, name), interrupted)
        require(len(sys.argv) in (2, 3))
        print(json.dumps(run(sys.argv[1], sys.argv[2] if len(sys.argv) == 3 else None), sort_keys=True))
    except BaseException as error:  # noqa: BLE001 - redact errors at the operator boundary; always exit nonzero
        code = str(error)
        if not code or len(code) > 100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code = type(error).__name__
        print('WORKSPACE_ROLLOUT_FAILED: ' + code + '; preserve output and do not retry apply blindly.', file=sys.stderr)
        raise SystemExit(1) from None
