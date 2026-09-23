"""Fixed managed-model extension deployment and separately bound single-image review."""
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import sys
import tarfile
import types

DELIVERY = None  # Fixed by preparation; bootstrap separately pins this file.
PRESTAGE = Path('/home/ecs-user/designer-prestage-20260922-1e8f5f1fb/managed-system-models-20260923-v1')
OLD_TOOLS = Path('/srv/ido-mobile-candidate-v1/ai-operations-maintenance-20260923-v1')
OLD_MANIFEST = '3663489e2252fa596ea64a22d0384f551771f582db65f94cde0670c395738adc'


def require(value):
    if value is not True: raise ValueError('MANAGED_MODELS_CONTROL_REFUSED')


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def read(path, pin):
    for parent in path.parents: require(not parent.is_symlink())
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    def identity(s): return (s.st_dev, s.st_ino, s.st_mode, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size == pin['bytes'])
        with os.fdopen(fd, 'rb', closefd=False) as stream: raw = stream.read(pin['bytes'] + 1)
        require(identity(os.fstat(fd)) == identity(before))
        require(len(raw) == pin['bytes'] and sha(raw) == pin['sha256']); return raw
    finally: os.close(fd)


def module(name, raw, path):
    result = types.ModuleType(name); result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__); return result


def run(mode, consent):
    require(os.geteuid() == 0 and sys.platform == 'linux' and mode in ('stage', 'check', 'apply', 'cleanup'))
    require(mode == 'check' and consent is None or mode != 'check' and consent == sha(canonical(DELIVERY['scope'])))
    support = read(PRESTAGE / 'recovery-sources.tar.gz', DELIVERY['support'])
    parts = {}
    with tarfile.open(fileobj=io.BytesIO(support), mode='r:gz') as archive:
        for member in archive:
            require(member.name in DELIVERY['sources'] and member.name not in parts and member.isfile()
                and not member.linkname and not member.issparse() and member.size <= 65536)
            raw = archive.extractfile(member).read(member.size + 1)
            require(dict(bytes=len(raw), sha256=sha(raw)) == DELIVERY['sources'][member.name]); parts[member.name] = raw
    require(set(parts) == set(DELIVERY['sources']))
    derive = module('repair_derive', parts['derive-managed-system-models.py'], PRESTAGE / 'derive-managed-system-models.py')
    recovery = module('repair_host', parts['managed-system-models-host.py'], PRESTAGE / 'managed-system-models-host.py')
    installer = module('old_verified_installer', read(OLD_TOOLS / 'designer-orders/maintenance-installation.py',
        dict(bytes=8605, sha256='f57344aeb7864f6a8176f870905755c364a3610bec6a9be8e331b668fe1bb6f3')), OLD_TOOLS / 'designer-orders/maintenance-installation.py')
    config = module('old_verified_config', read(OLD_TOOLS / 'management/ai-operations-installation.py',
        dict(bytes=1280, sha256='5a474979500f8c5e1dc5d36e56576a727969c757592f8470e00ae1c3c3b80f5c')), OLD_TOOLS / 'management/ai-operations-installation.py')
    config.configure(installer); old = installer.verify(OLD_MANIFEST)
    def load(name):
        require(installer.verify(OLD_MANIFEST) == old)
        return module('repair_verified_' + name.replace('/', '_'), old[name], OLD_TOOLS / name)
    entry = load('designer-orders/maintenance-host-entry.py')
    if mode == 'stage':
        context, _, _ = entry.context(installer, OLD_MANIFEST); C = context['common']; C.target()
        pin = DELIVERY['image']; raw = read(PRESTAGE / 'api-managed-model-image.tar', pin)
        C.docker(['image', 'load', '--quiet'], raw, timeout=300, limit=4096)
        require(C.inspect('image', pin['image'])['Id'] == pin['image'])
        staging = load('management/stage-ai-operations-runtime.py')
        staging.DEST = Path(derive.AFTER); staging.MANIFEST = DELIVERY['runtimeManifest']
        staging.ARCHIVE = DELIVERY['runtime']['sha256']; staging.SIZE = DELIVERY['runtime']['bytes']
        staging.STAGING = staging.DEST.with_name('.ai-repair-' + staging.MANIFEST[:16] + '.staging')
        staging.stage(C, read(PRESTAGE / 'runtime.tar.gz', DELIVERY['runtime']), derive)
    base = load('management/switch-management-login-runtime.py')
    operations = load('management/ai-operations-host.py')
    modules = {'snapshot': load('management/ai-operations-snapshot.py'), 'owner': load('management/ai-operations-container-owner.py')}
    host = recovery.host_class(base, operations, derive, DELIVERY)(entry, installer, OLD_MANIFEST, derive, modules)
    host.model_source = parts['managed-system-model-import.mjs']
    try:
        if mode in ('stage', 'check'): return host.check()
        authorize = lambda scope: scope == DELIVERY['scope'] and consent == sha(canonical(scope))
        return getattr(host, mode)(authorize)
    finally: host.close()


if __name__ == '__main__':
    try:
        require(len(sys.argv) in (2, 3))
        print(json.dumps(run(sys.argv[1], sys.argv[2] if len(sys.argv) == 3 else None), sort_keys=True))
    except BaseException:
        print('MANAGED_MODELS_FAILED: keep original receipts; do not retry startup or review automatically.', file=sys.stderr)
        raise SystemExit(1) from None

