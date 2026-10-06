"""Fixed live inputs for the purchase controller; no baseline adoption or writes.

The protected package loader verifies this module and its dependencies first.
Existing credentials are decrypted only when the caller requests a private frame.
"""
import hashlib
import copy
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import stat


def load(path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


HERE = Path(__file__).parent
R = load(HERE / 'purchase-runtime.py')
L = load(HERE / 'maintenance-common.py')
J = load(HERE / 'purchase-journal.py')
K = load(HERE / 'maintenance-host-key.py')
D = load(HERE.parent / 'designer-workspace/purchase-runtime-derive.py')
I = load(HERE.parent / 'designer-workspace/build-purchase-image.py')
BASELINE = dict(baseline_sha256='19b39391f546e8fa4fd9dfd828f0ef6dfa13bd8ecec383f08a5c97426ba09081',
                baseline_revision=287, baseline_phase='opened')
PROGRESS_MANIFEST = '42621ca16cab90f42dffc209cb01f3891f897e74ae89ef5181086d37e8572269'
CONFIGURATION = 'd6c7cc5f3fd929198f20a6dd065f14b41335795f502777d175c868c5e1135d30'
RECEIPT_PATH = Path('/var/tmp/ido-purchase-image-5oVjgCyx/purchase-image-receipt.json')
RECEIPT_SHA = 'a26a6d71f4250e6769e9b924db37b6dfee4a3245631663bd17d924b6f3169b07'
MANIFEST = 'dc2c1518599332d4fc7fa2145244bb6a9f77e7842ac58acd6f90d26376648f48'
IMAGE = 'sha256:f9a4b4ed8842d9d26006b62e96c9ea105159ff3b4372275184d5fd8281ea00f0'
IDENTITIES = dict(databaseIdentity='60b57efc3fd8e3a448fed135e2084a81a03b3a0b428ea3423e7430de30fc3704',
                  identityDatabaseIdentity='1bc44dd6d79ffe0738a1bbdb0be1bddfedfc68edd8eb3008f2ab19fc1a1b1b08')


def require(ok, code='PURCHASE_HOST_INPUTS_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def read_receipt():
    # Public, authenticated bytes under /var/tmp. Its sticky ancestor is not a
    # protected-code directory; never weaken common.read for private inputs.
    fd = os.open(RECEIPT_PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        meta = os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and 0 < meta.st_size <= 16384)
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(16385)
        require(len(raw) == meta.st_size and hashlib.sha256(raw).hexdigest() == RECEIPT_SHA,
                'PURCHASE_BUILD_RECEIPT_CHANGED')
        return raw
    finally:
        os.close(fd)


class HostInputs:
    """One original Progress lock and the already staged exact image/runtime.

    No creation of missing locks, renewed window, database backup or mutation.
    A resumption must supply its frozen plan hash; a fresh run accepts revision
    287 exactly. The caller retains this object through the entire operation.
    """
    def __init__(self, common, verify_sources, *, plan_sha256='0'*64):
        require(callable(verify_sources) and verify_sources() is True)
        self.C, self.verify_sources, self.progress = common, verify_sources, None
        self.session = None
        common.target()
        common.directory(common.PRIVATE)
        require(stat.S_IMODE(common.PRIVATE.lstat().st_mode) == 0o700)
        lock = common.PRIVATE / 'lock'
        before = lock.lstat()
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1
                and stat.S_IMODE(before.st_mode) == 0o600)
        original = common.read(common.PRIVATE / 'progress.json', mode=0o600)
        try:
            # Use the verified Progress methods with an existing-only fd. Its
            # legacy constructor uses O_CREAT and must not recreate a lost lock.
            self.progress = common.Progress.__new__(common.Progress)
            self.progress.fd = None
            self.progress.fd = os.open(lock, os.O_RDWR | os.O_NOFOLLOW | os.O_CLOEXEC)
            fcntl.flock(self.progress.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.progress.path = common.PRIVATE / 'progress.json'
            self.progress.value = json.loads(common.read(self.progress.path, mode=0o600))
            require(self.progress.value.get('manifestSha256') == PROGRESS_MANIFEST
                    and self.progress.value.get('format') == 'ido-ai-deployment-progress-v1'
                    and self.progress.value.get('executionId') == R.ID)
            named, opened = lock.lstat(), os.fstat(self.progress.fd)
            require((before.st_dev, before.st_ino) == (named.st_dev, named.st_ino)
                    == (opened.st_dev, opened.st_ino))
            require(common.read(self.progress.path, mode=0o600) == original
                    and self.progress.value == json.loads(original))
            self.journal = J.PurchaseJournal(common, self.progress, **BASELINE, plan_sha256=plan_sha256)
            self.runtime = R.CurrentRuntime(common)
            self.receipt = read_receipt()
            require(D.receipt_image(self.receipt, RECEIPT_SHA) == IMAGE)
            self.files = D.derive(lambda name: common.read(R.ROOT / name), self.web_read,
                                  self.receipt, RECEIPT_SHA)
            require(R.sha(self.files['ai-deployment-manifest.json']) == MANIFEST)
            self.delivery()
        except BaseException:
            self.close()
            raise

    def lease(self):
        if self.session is None:
            require(self.journal.assert_lease() is True)
        else:
            self.session_binding()
            require(self.session.assert_lease() is True)
        require(self.verify_sources() is True)
        return True

    def session_binding(self):
        session = self.session
        require(session is not None and session.C is self.C and session.progress is self.progress
                and session.runtime.C is self.C and session.baseline == BASELINE
                and session.configuration_sha == CONFIGURATION
                and session.scope == dict(executionId=R.ID, **IDENTITIES,
                                          deliverySha256=D.SOURCE, image=IMAGE)
                and session.record == self.session_record
                and session.directory == self.session_record['sourceDirectory']
                and session.window == self.session_record['windowSeconds'],
                'PURCHASE_HOST_SESSION_BINDING_CHANGED')
        return True

    def bind_session(self, session):
        """Transfer validation to the same session's evolving frozen plan.

        The fd remains owned here. No second lock, Progress write, new baseline
        or replacement session is allowed. The session's journal continues to
        validate the historical baseline and its exact two purchase events.
        """
        require(self.session is None, 'PURCHASE_HOST_SESSION_ALREADY_BOUND')
        self.lease()
        self.session, self.session_record = session, copy.deepcopy(session.record)
        try:
            self.session_binding()
            require(session.assert_lease() is True)
            self.lease()
        except BaseException:
            self.session = None
            del self.session_record
            raise
        return True

    def web_read(self, name):
        D.safe_name(name)
        return self.C.read(Path(D.AFTER) / 'management-web' / name)

    def delivery(self):
        self.lease()
        self.runtime.public_files()
        require(read_receipt() == self.receipt)
        for name, raw in self.files.items():
            require(self.C.read(Path(D.AFTER) / name) == raw, 'PURCHASE_PREPARED_FILE_CHANGED')
        parent, image = self.C.inspect('image', D.PARENT_IMAGE), self.C.inspect('image', IMAGE)
        require(parent['Id'] == D.PARENT_IMAGE and image['Id'] == IMAGE
                and parent['Os'] == 'linux' and parent['Architecture'] == 'amd64'
                and parent['Config']['User'] == '1000:1000' and bool(parent['RootFS']['Layers']))
        I.verify_successor(parent, image, {'imageManifestSha256': D.IMAGE_MANIFEST})
        self.lease()
        return True

    def private_modules(self):
        """Load only current authenticated startup bytes, not historical paths."""
        self.lease()
        _, files = self.runtime.public_files()
        runtime = self.runtime.reader.states['before'].RUNTIME
        docker_raw = files['runtime/linux-docker.py'].decode()
        docker_import = '''SPEC = importlib.util.spec_from_file_location("ido_docker_runtime", Path(__file__).with_name("linux-runtime.py"))
RUNTIME = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNTIME)
'''
        start_raw = files['runtime/linux-start.py'].decode()
        start_import = '''SPEC = importlib.util.spec_from_file_location("ido_start_docker", Path(__file__).with_name("linux-docker.py"))
DOCKER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DOCKER)
'''
        require(docker_raw.count(docker_import) == 1 and start_raw.count(start_import) == 1)
        docker = R.module('bound_docker', docker_raw.replace(docker_import, ''),
                          R.ROOT / 'runtime/linux-docker.py', RUNTIME=runtime)
        start = R.module('bound_start', start_raw.replace(start_import, ''),
                         R.ROOT / 'runtime/linux-start.py', DOCKER=docker)
        base = R.module('bound_credentials', files['runtime/linux-credentials.py'],
                        R.ROOT / 'runtime/linux-credentials.py')
        ai = R.module('bound_ai_credentials', files['runtime/linux-ai-credentials.py'],
                      R.ROOT / 'runtime/linux-ai-credentials.py')
        return start, base, ai

    def credentials(self):
        self.lease()
        _, parser, ai = self.private_modules()
        original, extra, base = bytearray(), bytearray(), None
        try:
            original.extend(self.C.systemd_secret('runtime', 'decrypt', self.C.read(
                Path('/etc/ido-mobile-candidate-v1/runtime.cred'), 16384, mode=0o400)))
            base = parser.parse_credentials(original, R.ID)
            extra.extend(self.C.systemd_secret('ai', 'decrypt', self.C.read(
                Path('/etc/ido-mobile-candidate-v1/ai.cred'), 16384, mode=0o400)))
            result = ai.AiCredentials(base, extra)
            base = None
            try:
                self.lease()
                return result
            except BaseException:
                result.close()
                raise
        finally:
            original[:] = b'\0' * len(original)
            extra[:] = b'\0' * len(extra)
            if base is not None:
                base.close()

    def previous_workers(self):
        """Observe old helpers only; never kill or adopt a foreign worker."""
        self.lease()
        for label in ('io.ido.designer-migration.plan', 'io.ido.designer-maintenance'):
            raw = self.C.docker(['container', 'ls', '-q', '--no-trunc', '--filter', 'label=' + label])
            # Purchase's isolated databases reuse designer-maintenance labels;
            # those are verified by the database containment owner separately.
            for identifier in raw.decode('ascii').split():
                value = self.C.inspect('container', identifier)
                require(value['Id'] == identifier)
                require(label == 'io.ido.designer-maintenance'
                        and value['Name'] in ('/ido-purchase-maintenance-' + R.ID + '-app-db',
                                              '/ido-purchase-maintenance-' + R.ID + '-identity-db'),
                        'PURCHASE_PREVIOUS_WORKER_STILL_RUNNING')
        self.lease()
        return True

    def check(self):
        """New host prerequisites; no password decrypt or business mutations."""
        require(self.session is None, 'PURCHASE_HOST_CHECK_ALREADY_BOUND')
        self.delivery()
        require(self.journal.read() is None and self.runtime.configuration() == CONFIGURATION)
        require(not any(path.name.startswith('purchase-') for path in self.C.PRIVATE.iterdir()),
                'PURCHASE_EXISTING_SESSION_REQUIRES_RESUME')
        self.previous_workers()
        gate = R.module('prepared_gate', self.files['runtime/linux-admission.py'],
                        Path(D.AFTER) / 'runtime/linux-admission.py')
        require(self.runtime.gate.verify() is True and gate.verify() is False)
        self.runtime.idle(self.lease)
        start, _, _ = self.private_modules()
        require(callable(start.Attachment))
        host_key = K.HostKey(self.C)
        host_key.check()
        # Protected ciphertext only; no secrets or private Progress are emitted.
        for name in ('runtime', 'ai'):
            self.C.read(Path('/etc/ido-mobile-candidate-v1') / (name + '.cred'), 16384, mode=0o400)
        self.delivery()
        return dict(status='purchase-host-inputs-verified', progressRevision=BASELINE['baseline_revision'],
                    preparedManifestSha256=MANIFEST, image=IMAGE, databaseWrites=0, servicesStopped=0,
                    mobileBuilds=0, credentialsDecrypted=False, businessFlowsTested=False,
                    executionReady=False, allWritersVerified=False)

    def close(self):
        if self.progress is not None:
            self.progress.close()
            self.progress = None
