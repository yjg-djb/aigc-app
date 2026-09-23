"""Verified single-delivery controller. Default mode is read-only preflight."""
import base64
import hashlib
import json
import os
from pathlib import Path
import socket
import stat
import sys
import types
import zlib

SOURCES = None  # Sealed by prepare-control.py after validation.
PINNED_STAGE = '07a72a8400f00d88a26e9bf92f34fefe0fe38f3191a28d3cb00bf65f65a61192'
STAGE_DELIVERY = '9ed8366dab0f967d6cab643bb61116f017dea30d7f30734fcbcdb8b17e7460d0'
ROOT = Path('/srv/ido-mobile-candidate-v1/display-stability-tools-20260923-v1')
OLD = Path('/srv/ido-mobile-candidate-v1/ai-operations-maintenance-20260923-v1')
OLD_MANIFEST = '3663489e2252fa596ea64a22d0384f551771f582db65f94cde0670c395738adc'


def require(ok):
    if ok is not True:
        raise ValueError('DISPLAY_CONTROL_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read(path, digest):
    for parent in path.parents:
        info = parent.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    def identity(s):
        return (s.st_dev, s.st_ino, s.st_uid, s.st_mode, s.st_nlink, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and not before.st_mode & 0o022 and 0 < before.st_size <= 262144)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(262145)
        require(identity(before) == identity(os.fstat(fd)) == identity(path.lstat()) and sha(raw) == digest)
        return raw
    finally:
        os.close(fd)


def module(name, raw, path):
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def run(mode, consent):
    require(os.geteuid() == 0 and sys.platform == 'linux'
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01')
    require(mode in ('check', 'apply', 'cleanup', 'rollback-catalog'))
    own = {}
    for name, sealed in SOURCES.items():
        raw = zlib.decompress(base64.b64decode(sealed['data']))
        require(sha(raw) == sealed['sha256'])
        own[name] = module('display_' + name, raw, Path('/verified-memory') / name)
    host_module, catalog = own['switch.py'], own['catalog.py']
    scope_sha = sha(json.dumps(host_module.SCOPE, sort_keys=True, separators=(',', ':')).encode())
    require((mode == 'check' and consent is None) or (mode != 'check' and consent == scope_sha))
    stage = module('verified_display_stage', read(ROOT / 'stage.py', PINNED_STAGE), ROOT / 'stage.py')
    delivery, files = stage.verify_payload(ROOT, STAGE_DELIVERY)
    for name, pin in delivery['files'].items():
        require(read(ROOT / name, pin['sha256']) == files[name])
    derive = module('display_derive', files['derive.py'], ROOT / 'derive.py')
    repair = module('display_catalog_scope', files['repair-ski-try-on.py'], ROOT / 'repair-ski-try-on.py')
    receipt = json.loads(stage.safe_read(ROOT / 'stage-receipt.json', protected=True))
    require(receipt == dict(status='display-repair-staged-not-active', sourceCommit=delivery['sourceCommit'],
        parentManifest=derive.PARENT, runtimeManifest=host_module.MANIFEST,
        beforeTemplate=host_module.OLD_TEMPLATE, afterTemplate=host_module.TEMPLATE,
        agentImage=host_module.IMAGE, catalog=dict(matched_test_products=5, missing_outerwear_slot=5),
        servicesStopped=0, databaseWrites=0, paidCalls=0))
    installer = module('verified_display_installer', read(OLD / 'designer-orders/maintenance-installation.py',
        'f57344aeb7864f6a8176f870905755c364a3610bec6a9be8e331b668fe1bb6f3'), OLD / 'designer-orders/maintenance-installation.py')
    config = module('verified_display_config', read(OLD / 'management/ai-operations-installation.py',
        '5a474979500f8c5e1dc5d36e56576a727969c757592f8470e00ae1c3c3b80f5c'), OLD / 'management/ai-operations-installation.py')
    config.configure(installer)
    original = installer.verify(OLD_MANIFEST)
    def load(name):
        require(installer.verify(OLD_MANIFEST) == original)
        return module('display_verified_' + name.replace('/', '_'), original[name], OLD / name)
    entry = load('designer-orders/maintenance-host-entry.py')
    base = load('management/switch-management-login-runtime.py')
    host = host_module.host_class(base, derive, files, catalog, repair)(entry, installer, OLD_MANIFEST, derive)
    try:
        if mode == 'check':
            return host.check()
        authorize = lambda scope: scope == host_module.SCOPE and consent == scope_sha
        return getattr(host, mode.replace('-', '_'))(authorize)
    finally:
        host.close()


if __name__ == '__main__':
    try:
        require(len(sys.argv) in (1, 2, 3))
        result = run(sys.argv[1] if len(sys.argv) > 1 else 'check', sys.argv[2] if len(sys.argv) == 3 else None)
        print(json.dumps(result, sort_keys=True))
    except BaseException as error:
        # No traceback or external stderr. Constant internal codes only.
        code = str(error)
        if not code or len(code) > 100 or any(c not in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789' for c in code):
            code = type(error).__name__
        print('DISPLAY_SWITCH_FAILED: ' + code + '; do not retry startup or database writes blindly.', file=sys.stderr)
        raise SystemExit(1) from None
