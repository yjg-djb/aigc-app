"""Sealed management-link service-switch entry. Export inserts authenticated public code."""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

BUNDLE = None
BUNDLE_SHA = None
SOURCE_COMMIT = None
RECEIPT_FOLDER = 'ido-management-link-image-4ca24918aba9'


def require(ok, code='MANAGEMENT_LINK_ENTRY_REFUSED'):
    if ok is not True: raise ValueError(code)


def payload():
    raw = gzip.decompress(base64.b85decode(BUNDLE))
    require(hashlib.sha256(raw).hexdigest() == BUNDLE_SHA)
    value = json.loads(raw)
    files = {n: base64.b64decode(b, validate=True) for n, b in value['files'].items()}
    require(set(files) == set(value['pins']))
    for n, b in files.items():
        require(hashlib.sha256(b).hexdigest() == value['pins'][n])
    return value, files


def load(name, raw, path):
    import types
    result = types.ModuleType(name)
    result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result


def read_image_receipt():
    """Read the fixed root-owned build receipt through held directory descriptors (/var/tmp may be sticky-shared)."""
    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    descriptors, bindings = [], []
    identity = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid)
    try:
        fd = os.open('/', directory_flags)
        descriptors.append(fd)
        root = os.fstat(fd)
        require(root.st_uid == 0 and not root.st_mode & 0o022, 'MANAGEMENT_LINK_RECEIPT_ROOT_UNSAFE')
        for name in ('var', 'tmp', RECEIPT_FOLDER):
            parent = fd
            fd = os.open(name, directory_flags, dir_fd=parent)
            descriptors.append(fd)
            meta = os.fstat(fd)
            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0, 'MANAGEMENT_LINK_RECEIPT_DIRECTORY_UNSAFE')
            if name == 'tmp':
                require(not meta.st_mode & 0o022 or bool(meta.st_mode & stat.S_ISVTX), 'MANAGEMENT_LINK_RECEIPT_TMP_UNSAFE')
            elif name == 'var':
                require(not meta.st_mode & 0o022, 'MANAGEMENT_LINK_RECEIPT_PARENT_UNSAFE')
            else:
                require(stat.S_IMODE(meta.st_mode) == 0o700, 'MANAGEMENT_LINK_RECEIPT_JOB_UNSAFE')
            bindings.append((parent, name, fd, identity(meta)))
        directory = fd
        fd = os.open('receipt.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=directory)
        descriptors.append(fd)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= 16384, 'MANAGEMENT_LINK_RECEIPT_UNSAFE')
        chunks, remaining = [], 16385
        while remaining:
            chunk = os.read(fd, remaining)
            if not chunk: break
            chunks.append(chunk); remaining -= len(chunk)
        raw = b''.join(chunks)
        signature = lambda m: (*identity(m), m.st_nlink, m.st_size, m.st_mtime_ns, m.st_ctime_ns)
        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))
            == signature(os.stat('receipt.json', dir_fd=directory, follow_symlinks=False)), 'MANAGEMENT_LINK_RECEIPT_CHANGED')
        for parent, name, opened, original in bindings:
            require(original == identity(os.fstat(opened))
                == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'MANAGEMENT_LINK_RECEIPT_PATH_CHANGED')
        return json.loads(raw)
    finally:
        for fd in reversed(descriptors): os.close(fd)


def verify_staged(C, D, expected):
    """Read-only: an existing destination must be exactly the derived tree with a closed gate."""
    destination = Path(D.AFTER)
    C.directory(destination)
    require(all(C.read(destination/n, mode=0o444) == b for n, b in expected.items()), 'MANAGEMENT_LINK_DESTINATION_OCCUPIED')
    actual = set()
    for path in destination.rglob('*'):
        require(not path.is_symlink(), 'MANAGEMENT_LINK_STAGED_LINK')
        if path.is_file(): actual.add(path.relative_to(destination).as_posix())
    require(actual == set(expected), 'MANAGEMENT_LINK_STAGED_EXTRA_FILE')
    C.directory(destination/'admission')
    require(list((destination/'admission').iterdir()) == [], 'MANAGEMENT_LINK_NEW_GATE_NOT_CLOSED')
    return True


def stage(C, D, expected):
    import tempfile
    destination = Path(D.AFTER)
    C.directory(destination.parent)
    if destination.exists() or destination.is_symlink():
        verify_staged(C, D, expected)
    else:
        # No service points at the new directory until every file is fsynced.
        temporary = Path(tempfile.mkdtemp(prefix='.management-link-direct-', dir=destination.parent))
        os.chmod(temporary, 0o755)
        for n, b in expected.items():
            path = temporary/n
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
            # Private umask 077 is in force; public runtime directories must stay traversable by the service user.
            for directory in (path.parent, *path.parent.parents):
                if directory == temporary: break
                os.chmod(directory, 0o755)
            C.write_new(path, b, 0o444)
        (temporary/'admission').mkdir(mode=0o755)
        os.chmod(temporary/'admission', 0o755)
        C.fsync_directory(temporary)
        require(not destination.exists() and not destination.is_symlink())
        os.rename(temporary, destination)
        C.fsync_directory(destination.parent)
    verify_staged(C, D, expected)


def main(action):
    require(action in ('switch-management-link-service', 'preflight-management-link', 'prune-management-link'), 'MANAGEMENT_LINK_ACTION_REQUIRED')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)
    value, files = payload()
    D = load('management_link_derive', files['derive-runtime.py'], '/sealed-management-link/derive-runtime.py')
    D.WEB, D.WEB_SOURCE = value['web']['manifestSha256'], value['web']['sourceManifestSha256']
    web = {n.removeprefix('web/'): b for n, b in files.items() if n.startswith('web/')}
    C = load('management_link_common', files['deployment-common.py'], Path(D.BEFORE)/'operations/deployment-common.py')
    C.target()
    if action == 'switch-management-link-service':
        require(read_image_receipt() == value['imageReceipt'], 'MANAGEMENT_LINK_BUILD_RECEIPT_CHANGED')
        require(hashlib.sha256(C.read(Path(D.BEFORE)/'ai-deployment-manifest.json')).hexdigest() == D.PARENT)
        before = json.loads(C.read(Path(D.BEFORE)/'ai-deployment-manifest.json'))
        require(before['files']['operations/deployment-common.py']['sha256'] == hashlib.sha256(files['deployment-common.py']).hexdigest())
        # Hold the same shared maintenance lease during staging and the whole switch.
        initial = C.read(C.PRIVATE/'progress.json', mode=0o600)
        lease = C.Progress(json.loads(initial)['manifestSha256'])
        try:
            require(C.read(C.PRIVATE/'progress.json', mode=0o600) == initial)
            expected = D.derive(lambda n: C.read(Path(D.BEFORE)/n), web.__getitem__)
            require(D.sha(expected['ai-deployment-manifest.json']) == value['runtimeManifestSha256'])
            stage(C, D, expected)
        finally:
            lease.close()
    else:
        expected = D.derive(lambda n: C.read(Path(D.BEFORE)/n), web.__getitem__)
        require(D.sha(expected['ai-deployment-manifest.json']) == value['runtimeManifestSha256'])
        if action == 'preflight-management-link':
            # Read-only rehearsal: no staging, no intent, no gate, unit, service or database change.
            require(read_image_receipt() == value['imageReceipt'], 'MANAGEMENT_LINK_BUILD_RECEIPT_CHANGED')
            return preflight(C, D, expected, value, files)
    # Constructor takes a fresh lease and rechecks all staged/parent inputs;
    # another operator winning this small gap causes preflight refusal.
    host = compose(C, D, expected, web, value, files)
    try:
        result = host.maintain() if action == 'prune-management-link' else host.apply()
        result['controllerCommit'] = SOURCE_COMMIT
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0 if result['status'] in ('management-link-service-live', 'management-link-retention-complete') else 2
    finally:
        host.close()


def compose(C, D, expected, web, value, files):
    S = load('management_link_switch', files['switch.py'], '/sealed-management-link/switch.py')
    S.DATABASE = load('management_link_database', files['database.py'], '/sealed-management-link/database.py')
    S.DATABASE.B = load('management_link_backup', files['management/backup-rehearsal.py'], '/sealed-management-link/backup.py')
    S.DATABASE.B.fingerprint = S.DATABASE.fingerprint
    S.DATABASE.EXPECTED = json.loads(files['feed-recommendations/schema-catalog.json'])
    S.DATABASE.CATALOG = files['feed-recommendations/catalog.sql'].decode()
    S.RETENTION = load('management_link_retention', files['retention.py'], '/sealed-management-link/retention.py')
    S.RETENTION.ENTRY = C.read(Path(__file__), mode=0o400)
    base = load('management_link_base', files['management/switch-management-login-runtime.py'], '/sealed-management-link/base.py')
    B = load('management_link_image', files['build-image.py'], '/sealed-management-link/build-image.py')
    tls = load('management_link_tls', files['designer-workspace/rollout-switch.py'], '/sealed-management-link/tls.py')
    require(tls.STARTUP_TLS_PROGRAM.count('RESERVE = 1800') == 1)
    tls_program = tls.STARTUP_TLS_PROGRAM.replace('RESERVE = 1800', 'RESERVE = 3600')

    def image_check(common):
        parent, successor = (common.inspect('image', n) for n in (D.OLD_IMAGE, D.IMAGE))
        require(parent['Id'] == D.OLD_IMAGE and successor['Id'] == D.IMAGE)
        B.verify_successor(parent, successor, value['imageInputs']['labels'])
        for image, script, digest, proof in (
            (D.OLD_IMAGE, '/app/verify-feed-recommendations-image.mjs', B.PARENT_MANIFEST, B.PARENT_PROOF),
            (D.IMAGE, '/app/verify-management-link-image.mjs', value['imageInputs']['sourceSha256'], value['imageReceipt']['proof'])):
            raw = common.transient(['run', '--rm', '--pull=never', '--network=none', '--read-only',
                '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user=1000:1000',
                '--memory=512m', '--pids-limit=128', '--label', 'io.ido.ai-maintenance-execution='+D.ID,
                '--entrypoint=node', image, script, digest], image, timeout=120, limit=8192)
            require(D.canonical(json.loads(raw)) == D.canonical(proof), 'MANAGEMENT_LINK_IMAGE_PROOF_CHANGED')

    return S.host_class(base, D, expected, web, files, C, image_check, tls_program)()


def preflight(C, D, expected, value, files):
    """Everything the switch checks that is possible before the new directory is staged, without any change."""
    S = load('management_link_switch', files['switch.py'], '/sealed-management-link/switch.py')
    initial = json.loads(C.read(C.PRIVATE/'progress.json', mode=0o600))
    require(initial['revision'] == 289 and initial['phase'] == 'opened', 'MANAGEMENT_LINK_HISTORICAL_PROGRESS_CHANGED')
    previous = C.PRIVATE/S.PREVIOUS
    require(json.loads(C.read(previous/'complete.json', mode=0o400)) == S.PREVIOUS_COMPLETE, 'MANAGEMENT_LINK_PARENT_SWITCH_UNCONFIRMED')
    require(all(not (previous/n).exists() for n in ('failure.json', 'recovered-old.json', 'recovery-required.json')), 'MANAGEMENT_LINK_PARENT_SWITCH_CHANGED')
    require(not (C.PRIVATE/S.FOLDER).exists() and not (C.PRIVATE/S.FOLDER).is_symlink(), 'MANAGEMENT_LINK_SWITCH_ALREADY_CLAIMED')
    # A tree staged by an earlier attempt is reused by the switch only if byte-identical; check the same here.
    staged = Path(D.AFTER).exists() or Path(D.AFTER).is_symlink()
    if staged: verify_staged(C, D, expected)
    for identifier in (D.OLD_IMAGE, D.IMAGE): require(C.inspect('image', identifier)['Id'] == identifier, 'MANAGEMENT_LINK_IMAGE_MISSING')
    result = dict(status='management-link-preflight-passed', runtimeManifestSha256=value['runtimeManifestSha256'],
        runtimeTemplateSha256=D.sha(expected['runtime/linux-runtime-template.json']), stagedFiles=len(expected), alreadyStagedVerified=staged,
        servicesChanged=False, filesWritten=0, databaseWrites=0)
    print(json.dumps(result, sort_keys=True), flush=True)
    return 0


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'MANAGEMENT_LINK_ARGUMENTS')
        sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        if len(sys.argv) == 2 and sys.argv[1] == 'prune-management-link':
            print(json.dumps(dict(status='management-link-retention-skipped-maintenance-busy')), flush=True)
            sys.exit(0)
        print(json.dumps(dict(status='management-link-switch-failed', code='MANAGEMENT_LINK_MAINTENANCE_BUSY')), flush=True)
        sys.exit(1)
    except Exception as error:
        value = str(error)
        safe = value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__
        print(json.dumps(dict(status='management-link-switch-failed', code=safe,
            automaticRetry=False, databaseRestore=False, mobileBuilds=0, paymentTested=False)), flush=True)
        sys.exit(1)
