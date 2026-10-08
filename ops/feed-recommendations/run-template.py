"""Sealed feed-recommendations service-only entry. Export inserts authenticated public code."""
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


def require(ok, code='FEED_RECOMMENDATIONS_ENTRY_REFUSED'):
    if ok is not True: raise ValueError(code)


def payload():
    raw = gzip.decompress(base64.b85decode(BUNDLE))
    require(hashlib.sha256(raw).hexdigest() == BUNDLE_SHA)
    value = json.loads(raw)
    files = {n: base64.b64decode(b, validate=True) for n,b in value['files'].items()}
    require(set(files) == set(value['pins']))
    for n,b in files.items():
        require(hashlib.sha256(b).hexdigest() == value['pins'][n])
    return value, files


def load(name, raw, path):
    import types
    result = types.ModuleType(name)
    result.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), result.__dict__)
    return result



def read_image_receipt(*, repair_expected=None):
    """Read the fixed root-owned build receipt through held directory descriptors.

    /var/tmp may be shared and sticky. This exception is confined to this
    receipt reader; deployment and private-state directory rules stay strict.
    """
    directory_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    descriptors, bindings = [], []
    identity = lambda m: (m.st_dev, m.st_ino, m.st_mode, m.st_uid, m.st_gid)
    try:
        fd = os.open('/', directory_flags)
        descriptors.append(fd)
        root = os.fstat(fd)
        require(root.st_uid == 0 and not root.st_mode & 0o022, 'FEED_RECOMMENDATIONS_RECEIPT_ROOT_UNSAFE')
        for name in ('var', 'tmp', 'ido-feed-recommendations-image-18f3e40077ff'):
            parent = fd
            fd = os.open(name, directory_flags, dir_fd=parent)
            descriptors.append(fd)
            meta = os.fstat(fd)
            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0, 'FEED_RECOMMENDATIONS_RECEIPT_DIRECTORY_UNSAFE')
            if name == 'tmp':
                require(not meta.st_mode & 0o022 or bool(meta.st_mode & stat.S_ISVTX), 'FEED_RECOMMENDATIONS_RECEIPT_TMP_UNSAFE')
            elif name == 'var':
                require(not meta.st_mode & 0o022, 'FEED_RECOMMENDATIONS_RECEIPT_PARENT_UNSAFE')
            else:
                require(stat.S_IMODE(meta.st_mode) == 0o700, 'FEED_RECOMMENDATIONS_RECEIPT_JOB_UNSAFE')
            bindings.append((parent, name, fd, identity(meta)))
        directory = fd
        fd = os.open('receipt.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=directory)
        descriptors.append(fd)
        before = os.fstat(fd)
        mode = stat.S_IMODE(before.st_mode)
        if repair_expected is not None:
            print(json.dumps(dict(status='feed-recommendations-receipt-metadata', regular=stat.S_ISREG(before.st_mode),
                ownerUid=before.st_uid, mode=oct(mode), links=before.st_nlink, bytes=before.st_size)), flush=True)
        require(stat.S_ISREG(before.st_mode), 'FEED_RECOMMENDATIONS_RECEIPT_NOT_REGULAR')
        require(before.st_uid == 0, 'FEED_RECOMMENDATIONS_RECEIPT_OWNER_UNSAFE')
        require(before.st_nlink == 1, 'FEED_RECOMMENDATIONS_RECEIPT_LINKS_UNSAFE')
        require(mode == 0o600 or (repair_expected is not None and mode == 0o644), 'FEED_RECOMMENDATIONS_RECEIPT_MODE_UNSAFE')
        require(0 < before.st_size <= 16384, 'FEED_RECOMMENDATIONS_RECEIPT_SIZE_UNSAFE')
        chunks, remaining = [], 16385
        while remaining:
            chunk = os.read(fd, remaining)
            if not chunk: break
            chunks.append(chunk); remaining -= len(chunk)
        raw = b''.join(chunks)
        signature = lambda m: (*identity(m), m.st_nlink, m.st_size, m.st_mtime_ns, m.st_ctime_ns)
        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))
            == signature(os.stat('receipt.json', dir_fd=directory, follow_symlinks=False)), 'FEED_RECOMMENDATIONS_RECEIPT_CHANGED')
        for parent, name, opened, original in bindings:
            require(original == identity(os.fstat(opened))
                == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'FEED_RECOMMENDATIONS_RECEIPT_PATH_CHANGED')
        value = json.loads(raw)
        if repair_expected is not None:
            require(type(repair_expected) is dict and value == repair_expected, 'FEED_RECOMMENDATIONS_BUILD_RECEIPT_CHANGED')
            # Only narrow the already pinned, root-owned receipt's permissions.
            # Never modify an unexpected file or follow a substituted pathname.
            if mode == 0o644: os.fchmod(fd, 0o600)
            after = os.fstat(fd)
            require(stat.S_IMODE(after.st_mode) == 0o600 and before.st_ino == after.st_ino
                and before.st_dev == after.st_dev and before.st_uid == after.st_uid == 0
                and before.st_size == after.st_size and after.st_nlink == 1
                and after.st_mtime_ns == before.st_mtime_ns, 'FEED_RECOMMENDATIONS_RECEIPT_REPAIR_UNCONFIRMED')
            print(json.dumps(dict(status='feed-recommendations-receipt-permissions-verified', previousMode=oct(mode),
                mode='0o600', changed=mode == 0o644)), flush=True)
        return value
    finally:
        for fd in reversed(descriptors): os.close(fd)


def stage(C, D, expected):
    import tempfile
    destination = Path(D.AFTER)
    C.directory(destination.parent)
    if destination.exists() or destination.is_symlink():
        C.directory(destination)
        require(all(C.read(destination/n, mode=0o444) == b for n,b in expected.items()), 'FEED_RECOMMENDATIONS_DESTINATION_OCCUPIED')
    else:
        # No service points at the new directory until every file is fsynced.
        temporary = Path(tempfile.mkdtemp(prefix='.feed-recommendations-direct-', dir=destination.parent))
        os.chmod(temporary, 0o755)
        for n,b in expected.items():
            path = temporary/n
            path.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
            # The entry uses private umask 077; public runtime directories must
            # still be traversable by the service user. Only touch this new tree.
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
    actual = set()
    for path in destination.rglob('*'):
        require(not path.is_symlink(), 'FEED_RECOMMENDATIONS_STAGED_LINK')
        if path.is_file(): actual.add(path.relative_to(destination).as_posix())
    require(actual == set(expected), 'FEED_RECOMMENDATIONS_STAGED_EXTRA_FILE')
    C.directory(destination/'admission')
    require(list((destination/'admission').iterdir()) == [], 'FEED_RECOMMENDATIONS_NEW_GATE_NOT_CLOSED')


def main(action):
    require(action in ('switch-feed-recommendations-service','prune-feed-recommendations'), 'FEED_RECOMMENDATIONS_ACTION_REQUIRED')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)
    value, files = payload()
    D = load('feed-recommendations_derive', files['derive-runtime.py'], '/sealed-feed-recommendations/derive-runtime.py')
    C = load('feed-recommendations_common', files['deployment-common.py'], Path(D.BEFORE)/'operations/deployment-common.py')
    C.target()
    if action == 'switch-feed-recommendations-service':
        receipt = read_image_receipt()
        require(receipt == value['imageReceipt'], 'FEED_RECOMMENDATIONS_BUILD_RECEIPT_CHANGED')
        before = json.loads(C.read(Path(D.BEFORE)/'ai-deployment-manifest.json'))
        require(hashlib.sha256(C.read(Path(D.BEFORE)/'ai-deployment-manifest.json')).hexdigest() == D.PARENT)
        require(before['files']['operations/deployment-common.py']['sha256'] == hashlib.sha256(files['deployment-common.py']).hexdigest())
        # Hold the same shared maintenance lease during staging and the whole switch.
        initial = C.read(C.PRIVATE/'progress.json', mode=0o600)
        lease = C.Progress(json.loads(initial)['manifestSha256'])
        try:
            require(C.read(C.PRIVATE/'progress.json', mode=0o600) == initial)
            expected = D.derive(lambda n: C.read(Path(D.BEFORE)/n))
            require(D.sha(expected['ai-deployment-manifest.json']) == value['runtimeManifestSha256'])
            stage(C,D,expected)
        finally:
            lease.close()
    # Constructor takes a fresh lease and rechecks all staged/parent inputs;
    # another operator winning this small gap causes preflight refusal.
    S = load('feed-recommendations_switch', files['switch.py'], '/sealed-feed-recommendations/switch.py')
    S.DATABASE = load('feed_database',files['rollout-database.py'],'/sealed-feed/rollout-database.py')
    S.DATABASE.B = load('feed_backup',files['management/backup-rehearsal.py'],'/sealed-feed/backup.py')
    S.DATABASE.B.fingerprint = S.DATABASE.fingerprint
    S.DATABASE.EXPECTED = json.loads(files['schema-catalog.json'])
    S.DATABASE.CATALOG = files['catalog.sql'].decode()
    S.DATABASE.INSTALL_SQL = files['install-schema.sql']
    S.SCHEMA_SQL = files['install-schema.sql']
    S.RETENTION = load('feed_retention',files['retention.py'],'/sealed-feed/retention.py')
    S.RETENTION.ENTRY = C.read(Path(__file__),mode=0o400)
    base = load('feed-recommendations_base', files['management/switch-management-login-runtime.py'], '/sealed-feed-recommendations/base.py')
    B = load('feed-recommendations_image', files['build-image.py'], '/sealed-feed-recommendations/build-image.py')
    tls = load('feed-recommendations_tls', files['designer-workspace/rollout-switch.py'], '/sealed-feed-recommendations/tls.py')
    require(tls.STARTUP_TLS_PROGRAM.count('RESERVE = 1800') == 1)
    tls_program = tls.STARTUP_TLS_PROGRAM.replace('RESERVE = 1800','RESERVE = 3600')

    def image_check(common):
        parent, successor = (common.inspect('image', n) for n in (D.OLD_IMAGE, D.IMAGE))
        require(parent['Id'] == D.OLD_IMAGE and successor['Id'] == D.IMAGE)
        B.verify_successor(parent, successor, value['imageInputs']['labels'])
        for image, script, digest, proof in (
            (D.OLD_IMAGE,'/app/verify-photo-compat-image.mjs',B.PARENT_MANIFEST,value['parentProof']),
            (D.IMAGE,'/app/verify-feed-recommendations-image.mjs',value['imageInputs']['sourceSha256'],value['imageProof'])):
            raw = common.transient(['run','--rm','--pull=never','--network=none','--read-only',
                '--cap-drop=ALL','--security-opt=no-new-privileges','--user=1000:1000',
                '--memory=512m','--pids-limit=128','--label','io.ido.ai-maintenance-execution='+D.ID,
                '--entrypoint=node',image,script,digest], image, timeout=120, limit=8192)
            require(D.canonical(json.loads(raw)) == D.canonical(proof), 'FEED_RECOMMENDATIONS_IMAGE_PROOF_CHANGED')

    host = S.host_class(base,D,expected,files,C,image_check,tls_program)()
    try:
        result = host.maintain() if action == 'prune-feed-recommendations' else host.apply()
        result['controllerCommit'] = SOURCE_COMMIT
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0 if result['status'] in ('feed-recommendations-service-live','feed-recommendations-retention-complete') else 2
    finally:
        host.close()


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'FEED_RECOMMENDATIONS_ARGUMENTS')
        sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        if len(sys.argv)==2 and sys.argv[1]=='prune-feed-recommendations':
            print(json.dumps(dict(status='feed-retention-skipped-maintenance-busy')),flush=True)
            sys.exit(0)
        print(json.dumps(dict(status='feed-recommendations-switch-failed',code='FEED_MAINTENANCE_BUSY')),flush=True)
        sys.exit(1)
    except Exception as error:
        value = str(error)
        safe = value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__
        print(json.dumps(dict(status='feed-recommendations-switch-failed', code=safe,
            automaticRetry=False, databaseRestore=False, mobileBuilds=0, paymentTested=False)), flush=True)
        sys.exit(1)
