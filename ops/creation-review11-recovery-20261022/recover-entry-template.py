"""One fixed incident, one previous-runtime recovery; no forward release entry."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import types

PACK = None
PRIVATE = '/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867'
ORIGINAL_PATH = PRIVATE + '/creation-review11-controller-20261022-6bec579a3f0e/run.py'
ORIGINAL_BYTES = 1047342
ORIGINAL_SHA = '9d9a38c7350fc28ee378454b2e2a648f7b38bb5b89fa9898405680a287ce24ec'
ORIGINAL_COMMIT = '6bec579a3f0ebb09450847bf64748338dd6d170f'
COMMON_SHA = '087c757c62e93992b041b44af16ebe4730d073e9900d6f4d0dd48fb1972c7e07'


def need(ok):
    if ok is not True:
        raise ValueError('REVIEW11_PREVIOUS_RECOVERY_ENTRY_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def read_sealed(path, limit):
    path = Path(path)
    for folder in reversed((path.parent, *path.parent.parents)):
        info = folder.lstat()
        need(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022)
    def sig(m):
        return (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid, m.st_nlink,
                m.st_size, m.st_mtime_ns, m.st_ctime_ns)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    with os.fdopen(fd, 'rb') as stream:
        info = os.fstat(stream.fileno())
        need(stat.S_ISREG(info.st_mode) and info.st_uid == info.st_gid == 0 and info.st_nlink == 1
             and stat.S_IMODE(info.st_mode) == 0o400 and 0 < info.st_size <= limit)
        raw = stream.read(limit + 1)
        need(len(raw) == info.st_size and sig(info) == sig(os.fstat(stream.fileno()))
             and sig(info) == sig(path.lstat()))
    return raw


def load(name, raw, path):
    module = types.ModuleType(name)
    module.__file__ = str(path)
    sys.modules[name] = module
    exec(compile(raw, str(path), 'exec'), module.__dict__)
    return module


def main():
    need(len(sys.argv) == 2 and sys.argv[1] == 'recover-previous')
    need(type(PACK) is dict and set(PACK) == {'format', 'toolCommit', 'files'}
         and PACK['format'] == 'ido-review11-previous-recovery-v1'
         and re.fullmatch('[a-f0-9]{40}', PACK['toolCommit']) is not None)
    need(type(PACK['files']) is dict and set(PACK['files']) == {'previous-runtime-recovery.py'})
    item = PACK['files']['previous-runtime-recovery.py']
    need(type(item) is dict and set(item) == {'bytes', 'sha256', 'data'})
    recovery_raw = base64.b64decode(item['data'], validate=True)
    need(0 < len(recovery_raw) == item['bytes'] <= 512 * 1024 and sha(recovery_raw) == item['sha256'])
    original = read_sealed(ORIGINAL_PATH, ORIGINAL_BYTES)
    need(len(original) == ORIGINAL_BYTES and sha(original) == ORIGINAL_SHA)
    old = load('review11_original_entry_for_recovery', original, ORIGINAL_PATH)
    need(old.PACK['toolCommit'] == ORIGINAL_COMMIT)
    sources = old.payload()
    H = old.load('host', sources[old.NAMES['host']])
    H.target()
    raw = sources['deployment-common.py']
    marker = b"TemporaryDirectory(prefix='ido-ai-docker-', dir='/run')"
    need(sha(raw) == COMMON_SHA and raw.count(marker) == 1)
    C = old.load('common', raw.replace(marker, b"TemporaryDirectory(prefix='ido-ai-docker-', dir=PRIVATE)"),
                 Path(H.BEFORE) / 'operations/deployment-common.py')
    need(sha(C.read(Path(H.BEFORE) / 'operations/deployment-common.py', mode=0o444)) == COMMON_SHA)
    entry_path = Path(__file__).absolute()
    entry = read_sealed(entry_path, 1024 * 1024)
    lease = H.DeploymentLease(C)
    recovery = None
    try:
        # The authenticated payload still verifies every original source. Recovery
        # has no backup/restore or upload-preview operation, so do not import them.
        modules = {key: old.load(key, sources[name]) for key, name in old.NAMES.items()
                   if key not in ('host', 'backup', 'preview')}
        runtime = modules['runtime']
        prepared = old.DailyFiles(C, runtime)
        libraries = {name.removeprefix('library/'): sources[name] for name in old.PACK['libraryNames']}
        base = old.load('historical_selection', libraries['management/switch-management-login-runtime.py'])
        host = H.host_class(base)(C, prepared, libraries, lease)
        host.controller_entry_sha256 = sha(original)
        host.controller_entry, host.runtime_component = original, runtime
        host.db = modules['live_binding'].StrictDatabaseBinding(host)
        base_sources, _, _ = modules['observation'].load_v4(sources[old.NAMES['v4']])
        host.daily_catalog_guard = lambda: runtime.live_database_catalog(host, base_sources['base-v2.py'])
        implementation = load('review11_previous_recovery', recovery_raw, '/sealed-review11-previous-recovery.py')
        recovery = implementation.RecoveryOnly(host, modules, sources[old.NAMES['v4']], original, entry)
        result = recovery.run()
        need(type(result) is dict)
        result['recoveryToolCommit'] = PACK['toolCommit']
        print(json.dumps(result, sort_keys=True, ensure_ascii=True), flush=True)
        return 0 if result.get('status') == 'previous-runtime-restored' else 1
    finally:
        try:
            if recovery is not None:
                recovery.close()
        finally:
            lease.close()


if __name__ == '__main__':
    try:
        code = main()
    except BaseException as error:
        print(json.dumps({'status': 'previous-recovery-entry-refused', 'errorClass': type(error).__name__,
                          'automaticRetry': False, 'rolloutReady': False}), flush=True)
        code = 1
    raise SystemExit(code)
