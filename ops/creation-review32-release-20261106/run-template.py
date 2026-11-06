"""Sealed account deletion compatibility switch entry; server build receipt and image must match exactly."""
import base64
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
import types

BUNDLE = None
BUNDLE_SHA = None
SOURCE_COMMIT = None
RECEIPT_FOLDER = None  # Job folder of the compatibility image build; set by prepare-switch.


def require(ok, code='MAINLINE_ENTRY_REFUSED'):
    if ok is not True: raise ValueError(code)


def validate_receipt_pins(receipt):
    for key in ('apiImage', 'apiParentImage', 'agentImage', 'agentParentImage'):
        require(isinstance(receipt.get(key), str) and re.fullmatch(r'sha256:[a-f0-9]{64}', receipt[key]) is not None,
                'MAINLINE_IMAGE_DIGEST_INVALID')
    for value, length in ((receipt.get('sourceCommit'), 40), (receipt.get('apiProof', {}).get('sourceCommit'), 40),
                          (receipt.get('agentProof', {}).get('sourceCommit'), 40),
                          (receipt.get('runtime', {}).get('manifestSha256'), 64),
                          (receipt.get('runtime', {}).get('templateSha256'), 64)):
        require(isinstance(value, str) and re.fullmatch('[a-f0-9]{'+str(length)+'}', value) is not None,
                'MAINLINE_RECEIPT_PIN_INVALID')


def receipt_difference_paths(expected, actual, path='receipt'):
    # Report known field names only, never unknown keys or receipt values.
    if type(expected) is not type(actual): return [path]
    if isinstance(expected, dict):
        result = [path+'.$extraKeys'] if set(actual)-set(expected) else []
        for key in sorted(expected):
            result.extend([path+'.'+key] if key not in actual else receipt_difference_paths(expected[key], actual[key], path+'.'+key))
        return result[:32]
    return [] if expected == actual else [path]


def require_build_receipt(expected):
    actual = read_image_receipt()
    differences = receipt_difference_paths(expected, actual)
    if differences:
        print(json.dumps(dict(status='build-receipt-mismatch', fields=differences, servicesChanged=False)), flush=True)
    require(not differences, 'MAINLINE_BUILD_RECEIPT_CHANGED')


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
        require(root.st_uid == 0 and not root.st_mode & 0o022, 'MAINLINE_RECEIPT_ROOT_UNSAFE')
        for name in ('var', 'tmp', RECEIPT_FOLDER):
            parent = fd
            fd = os.open(name, directory_flags, dir_fd=parent)
            descriptors.append(fd)
            meta = os.fstat(fd)
            require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0, 'MAINLINE_RECEIPT_DIRECTORY_UNSAFE')
            if name == 'tmp':
                require(not meta.st_mode & 0o022 or bool(meta.st_mode & stat.S_ISVTX), 'MAINLINE_RECEIPT_TMP_UNSAFE')
            elif name == 'var':
                require(not meta.st_mode & 0o022, 'MAINLINE_RECEIPT_PARENT_UNSAFE')
            else:
                require(stat.S_IMODE(meta.st_mode) == 0o700, 'MAINLINE_RECEIPT_JOB_UNSAFE')
            bindings.append((parent, name, fd, identity(meta)))
        directory = fd
        fd = os.open('receipt.json', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=directory)
        descriptors.append(fd)
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and stat.S_IMODE(before.st_mode) == 0o600 and 0 < before.st_size <= 16384, 'MAINLINE_RECEIPT_UNSAFE')
        chunks, remaining = [], 16385
        while remaining:
            chunk = os.read(fd, remaining)
            if not chunk: break
            chunks.append(chunk); remaining -= len(chunk)
        raw = b''.join(chunks)
        signature = lambda m: (*identity(m), m.st_nlink, m.st_size, m.st_mtime_ns, m.st_ctime_ns)
        require(len(raw) == before.st_size and signature(before) == signature(os.fstat(fd))
            == signature(os.stat('receipt.json', dir_fd=directory, follow_symlinks=False)), 'MAINLINE_RECEIPT_CHANGED')
        for parent, name, opened, original in bindings:
            require(original == identity(os.fstat(opened))
                == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), 'MAINLINE_RECEIPT_PATH_CHANGED')
        return json.loads(raw)
    finally:
        for fd in reversed(descriptors): os.close(fd)


def verify_staged(C, D, expected):
    """Read-only: an existing destination must be exactly the derived tree with a closed gate."""
    destination = Path(D.AFTER)
    C.directory(destination)
    require(all(C.read(destination/n, mode=0o444) == b for n, b in expected.items()), 'MAINLINE_DESTINATION_OCCUPIED')
    actual = set()
    for path in destination.rglob('*'):
        require(not path.is_symlink(), 'MAINLINE_STAGED_LINK')
        if path.is_file(): actual.add(path.relative_to(destination).as_posix())
    require(actual == set(expected), 'MAINLINE_STAGED_EXTRA_FILE')
    C.directory(destination/'admission')
    require(list((destination/'admission').iterdir()) == [], 'MAINLINE_NEW_GATE_NOT_CLOSED')
    return True


def stage(C, D, expected):
    import tempfile
    destination = Path(D.AFTER)
    C.directory(destination.parent)
    if destination.exists() or destination.is_symlink():
        verify_staged(C, D, expected)
    else:
        # No service points at the new directory until every file is fsynced.
        temporary = Path(tempfile.mkdtemp(prefix='.mainline-direct-', dir=destination.parent))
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
    require(action in ('switch-creation-review32-service', 'preflight-creation-review32', 'prune-creation-review32'), 'MAINLINE_ACTION_REQUIRED')
    import resource
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    os.umask(0o077)
    value, files = payload()
    D = load('mainline_derive', files['derive-runtime.py'], '/sealed-mainline-ai/derive-runtime.py')
    # Re-read the complete successful image build receipt before any service change.
    receipt = value['imageReceipt']
    validate_receipt_pins(receipt)
    require(receipt['status'] == 'display-erasure-images-built-not-deployed' and receipt['apiImage'] == D.IMAGE != D.OLD_IMAGE == receipt['apiParentImage']
            and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['apiProof']['sourceCommit'] == D.IMAGE_SOURCE, 'MAINLINE_IMAGE_CHANGED')
    web = {}  # The management web is unchanged (creation-review-30's).
    common = files['deployment-common.py']
    if action == 'prune-creation-review32':
        # The retention unit runs with ProtectSystem=strict and may write only PRIVATE: docker()'s temporary
        # directory under /run raised EROFS (2026-10-21; the same one-line repair the review-10 timer runs with).
        require(common.count(b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n") == 1, 'MAINLINE_RETENTION_TMPDIR')
        common = common.replace(b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir='/run') as config:\n", b"    with tempfile.TemporaryDirectory(prefix='ido-ai-docker-', dir=PRIVATE) as config:\n")
    C = load('mainline_common', common, Path(D.BEFORE)/'operations/deployment-common.py')
    C.target()
    if action == 'switch-creation-review32-service':
        require_build_receipt(value['imageReceipt'])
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
        if action == 'preflight-creation-review32':
            # Read-only rehearsal: no staging, no intent, no gate, unit, service or database change.
            require_build_receipt(value['imageReceipt'])
            return preflight(C, D, expected, value, files)
    # Constructor takes a fresh lease and rechecks all staged/parent inputs;
    # another operator winning this small gap causes preflight refusal.
    host = compose(C, D, expected, web, value, files)
    try:
        result = host.maintain() if action == 'prune-creation-review32' else host.apply()
        result['controllerCommit'] = SOURCE_COMMIT
        print(json.dumps(result, sort_keys=True), flush=True)
        return 0 if result['status'] in ('creation-review32-service-live', 'creation-review32-retention-complete') else 2
    finally:
        host.close()


def native(files):
    """native.py with its reviewed SQL, catalog, the nginx step's reader and creation-review-30's identity.py."""
    N = load('mainline_native', files['native.py'], '/sealed-mainline-ai/native.py')
    N.NGINX = load('mainline_nginx', files['nginx-real-ip.py'], '/sealed-mainline-ai/nginx-real-ip.py')
    N.IDENTITY = load('mainline_identity', files['identity.py'], '/sealed-mainline-ai/identity.py')
    N.CATALOG = files['mobile-auth-catalog.sql'].decode()
    N.EXPECTED = json.loads(files['mobile-auth-catalog.json'])
    return N


def native_preflight(files):
    """Read-only: nginx sets the client address and the two server-only files are ready (nothing secret returned)."""
    return native(files).host_preflight()


def compose(C, D, expected, web, value, files):
    S = load('mainline_switch', files['switch.py'], '/sealed-mainline-ai/switch.py')
    S.DATABASE = load('mainline_database', files['database.py'], '/sealed-mainline-ai/database.py')
    S.DATABASE.B = load('mainline_backup', files['management/backup-rehearsal.py'], '/sealed-mainline-ai/backup.py')
    S.DATABASE.B.fingerprint = S.DATABASE.fingerprint
    S.DATABASE.EXPECTED = json.loads(files['feed-recommendations/schema-catalog.json'])
    S.DATABASE.CATALOG = files['feed-recommendations/catalog.sql'].decode()
    S.DATABASE.VH_INSTALL = files['viewing-history-install.sql']
    S.DATABASE.VH_CATALOG = files['viewing-history-catalog.sql'].decode()
    S.DATABASE.VH_EXPECTED = json.loads(files['viewing-history-catalog.json'])
    S.DATABASE.CF_INSTALL = files['crowdfunding-install.sql']
    S.DATABASE.CF_CATALOG = files['crowdfunding-catalog.sql'].decode()
    S.DATABASE.CF_EXPECTED = json.loads(files['crowdfunding-catalog.json'])
    S.RETENTION = load('mainline_retention', files['retention.py'], '/sealed-mainline-ai/retention.py')
    S.RETENTION.ENTRY = C.read(Path(__file__), mode=0o400)
    S.NATIVE = native(files)
    S.NATIVE.DB = S.DATABASE
    S.NATIVE.IDENTITY.B, S.NATIVE.IDENTITY.FINGERPRINT = S.DATABASE.B, S.DATABASE.fingerprint
    base = load('mainline_base', files['management/switch-management-login-runtime.py'], '/sealed-mainline-ai/base.py')
    tls = load('mainline_tls', files['designer-workspace/rollout-switch.py'], '/sealed-mainline-ai/tls.py')
    require(tls.STARTUP_TLS_PROGRAM.count('RESERVE = 1800') == 1)
    tls_program = tls.STARTUP_TLS_PROGRAM.replace('RESERVE = 1800', 'RESERVE = 3600')

    def image_check(common):
        verify_images(common, D, value, files)

    return S.host_class(base, D, expected, web, files, C, image_check, tls_program)()


def verify_images(common, D, value, files):
    B = load('mainline_image', files['build-images.py'], '/sealed-mainline-ai/build-images.py')
    require(B.API_PARENT == D.OLD_IMAGE and B.AGENT_PARENT == D.OLD_AGENT_IMAGE == D.AGENT_IMAGE, 'MAINLINE_IMAGE_PARENTS_CHANGED')
    receipt = value['imageReceipt']
    images = {n: common.inspect('image', n) for n in (D.OLD_IMAGE, D.IMAGE, D.AGENT_IMAGE)}
    require(all(images[n]['Id'] == n for n in images), 'MAINLINE_IMAGE_MISSING')
    B.verify_successor(images[D.OLD_IMAGE], images[D.IMAGE], value['imageInputs']['api']['labels'])
    for image, entry, arguments, proof in (
        (D.IMAGE, 'node', ['/app/verify-display-erasure-image.mjs', value['imageInputs']['api']['sourceSha256']], receipt['apiProof']),
        (D.AGENT_IMAGE, 'python', ['-I', '-B', '/app/verify-creation-review12-agent.py', 'successor'], receipt['agentProof'])):
        raw = common.transient(['run', '--rm', '--pull=never', '--network=none', '--read-only',
            '--cap-drop=ALL', '--security-opt=no-new-privileges', '--user=1000:1000',
            '--memory=512m', '--pids-limit=128', '--label', 'io.ido.ai-maintenance-execution='+D.ID,
            '--entrypoint='+entry, image, *arguments], image, timeout=180, limit=8192)
        require(D.canonical(json.loads(raw)) == D.canonical(proof), 'MAINLINE_IMAGE_PROOF_CHANGED')


def preflight(C, D, expected, value, files):
    """Everything the switch checks that is possible before the new directory is staged, without any change."""
    S = load('mainline_switch', files['switch.py'], '/sealed-mainline-ai/switch.py')
    initial = json.loads(C.read(C.PRIVATE/'progress.json', mode=0o600))
    require(initial['revision'] == 289 and initial['phase'] == 'opened', 'MAINLINE_HISTORICAL_PROGRESS_CHANGED')
    previous = C.PRIVATE/S.PREVIOUS
    require(json.loads(C.read(previous/'complete.json', mode=0o400)) == S.PREVIOUS_COMPLETE, 'MAINLINE_PARENT_SWITCH_UNCONFIRMED')
    require(all(not (previous/n).exists() for n in ('failure.json', 'recovered-old.json', 'recovery-required.json')), 'MAINLINE_PARENT_SWITCH_CHANGED')
    require(not (C.PRIVATE/S.FOLDER).exists() and not (C.PRIVATE/S.FOLDER).is_symlink(), 'MAINLINE_SWITCH_ALREADY_CLAIMED')
    # A tree staged by an earlier attempt is reused by the switch only if byte-identical; check the same here.
    staged = Path(D.AFTER).exists() or Path(D.AFTER).is_symlink()
    if staged: verify_staged(C, D, expected)
    require(all(C.inspect('image', image)['Id'] == image for image in (D.IMAGE, D.AGENT_IMAGE, D.OLD_IMAGE, D.OLD_AGENT_IMAGE)), 'MAINLINE_IMAGE_MISSING')
    result = dict(status='creation-review32-preflight-passed', runtimeManifestSha256=value['runtimeManifestSha256'],
        runtimeTemplateSha256=D.sha(expected['runtime/linux-runtime-template.json']), stagedFiles=len(expected), alreadyStagedVerified=staged,
        nativeAuth=native_preflight(files), servicesChanged=False, filesWritten=0, databaseWrites=0)
    print(json.dumps(result, sort_keys=True), flush=True)
    return 0


if __name__ == '__main__':
    try:
        require(len(sys.argv) == 2, 'MAINLINE_ARGUMENTS')
        sys.exit(main(sys.argv[1]))
    except BlockingIOError:
        if len(sys.argv) == 2 and sys.argv[1] == 'prune-creation-review32':
            print(json.dumps(dict(status='creation-review32-retention-skipped-maintenance-busy')), flush=True)
            sys.exit(0)
        print(json.dumps(dict(status='creation-review32-switch-failed', code='MAINLINE_MAINTENANCE_BUSY')), flush=True)
        sys.exit(1)
    except Exception as error:
        value = str(error)
        safe = value if re.fullmatch('[A-Z0-9_]{1,100}', value) else type(error).__name__
        print(json.dumps(dict(status='creation-review32-switch-failed', code=safe,
            automaticRetry=False, databaseRestore=False, mobileBuilds=0, paymentTested=False)), flush=True)
        sys.exit(1)
