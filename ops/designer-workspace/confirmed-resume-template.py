"""Resume one verified API delivery after receipt-bound TLS recovery; never rebuild."""
import base64
import ctypes
import hashlib
import json
import os
import pwd
import re
import resource
import signal
import socket
import ssl
import stat
import sys
import types
import zlib
from pathlib import Path

GUARD = None  # Replaced by the assembler with committed restart-guard bytes.
ID = '34bcd68236c945dcaa6c181b1d505867'
PIN = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_PIN = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
ORIGINAL = Path('/home/ecs-user/ido-workspace-confirmed-update-20261001.py')
ORIGINAL_SHA = '1e5aebd2aa5ff5b9739c047cdf2c04dfdc3245b0eddb0081c1ca06120b92dc93'
API = 'sha256:2479ad753d5d2b08b59fe4923f5414d6465d77e6d41a1ad5f03b38cf49231d40'
SOURCE = '2973b4a52b3dea32933df93b2e985b5130a0ecee'
BEFORE_MANIFEST = 'b4a05739284d8b68bc256b920bbdc7f7d18acd9b4d247a88840915ba1625c47f'
AFTER_MANIFEST = '25e427d8da9455d28bb58ceb017d1886a2a8be39edd9f1afbaf52dd90c7b3cdb'
AFTER_TEMPLATE = '1abd3abf70331dbdb338d020a56474e9fa48decb264b223592ad0c4c59bf5946'
OPERATION = 'workspace-confirmed-resume-20261002-v1'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
STAGE = PRIVATE / 'tls-renewal-20261002-v1'
STAGE_SHA = 'c7b442f431341b98d48c3d20c7d6cdc0a56fa468011b98c9e0bb531dc0d83414'
COMPLETE = PRIVATE / 'tls-recovery-20261002-v1/complete.json'
RECOVERY = {'status': 'tls-renewal-old-runtime-live', 'admissionOpen': True,
            'authorityPin': PIN, 'runtimeManifest': BEFORE_MANIFEST, 'databaseRestored': False}
CIPHER = Path('/etc/ido-mobile-candidate-v1/tls.cred')
CA = Path('/etc/nginx/ido-mobile-candidate/authority.pem')
PIN_MODULES = {'session-review-unit-switch.py', 'session-review-host.py', 'session-review-database.py'}
TRANSITION = 'designer-orders/maintenance-state-transition.py'


def require(ok, code='CONFIRMED_RESUME_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii')


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - exact sealed source only
    return value


def read_original():
    require(ORIGINAL.exists(), 'RESUME_ORIGINAL_TOOL_MISSING')
    owner = pwd.getpwnam('ecs-user')
    require(owner.pw_uid > 0 and owner.pw_dir == '/home/ecs-user', 'RESUME_SOURCE_ACCOUNT')
    for p in ORIGINAL.parents:
        info = p.lstat()
        require(stat.S_ISDIR(info.st_mode) and info.st_uid in (0, owner.pw_uid)
                and not info.st_mode & 0o022, 'RESUME_SOURCE_DIRECTORY')
    fd = os.open(ORIGINAL, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_size == 80828
                and before.st_uid in (0, owner.pw_uid) and not before.st_mode & 0o022, 'RESUME_SOURCE_METADATA')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(80829)
        identity = lambda x: (x.st_dev, x.st_ino, x.st_mode, x.st_uid, x.st_size, x.st_mtime_ns, x.st_ctime_ns)
        require(identity(before) == identity(os.fstat(fd)) == identity(ORIGINAL.lstat())
                and len(raw) == 80828 and sha(raw) == ORIGINAL_SHA, 'RESUME_SOURCE_DIGEST')
        return raw
    finally:
        os.close(fd)


def inputs(raw):
    require(len(raw) == 80828 and sha(raw) == ORIGINAL_SHA, 'RESUME_SOURCE_DIGEST')
    previous = module(raw, 'confirmed_original')  # __main__ and its consumed all/apply are never invoked.
    parts = previous.unpack()
    guard = zlib.decompress(base64.b85decode(GUARD['data']))
    require(len(guard) == GUARD['bytes'] and sha(guard) == GUARD['sha256'], 'RESUME_GUARD_DIGEST')
    parts['runtime/rollout-switch.py'] = guard
    require(previous.SOURCE == SOURCE and previous.MANIFEST == BEFORE_MANIFEST
            and previous.OPERATION == 'workspace-confirmed-switch-20261001-v1', 'RESUME_PARENT_BINDING')
    return previous, parts


def verify_trust(common):
    # The installation receipt retains its original historical pin. The later,
    # immutable recovery receipt is the authority for this single continuation.
    require(common.read(COMPLETE, mode=0o400) == canonical(RECOVERY) + b'\n', 'RESUME_RECOVERY_INCOMPLETE')
    raw = common.read(STAGE / 'receipt.json', mode=0o400)
    require(sha(raw) == STAGE_SHA, 'RESUME_RENEWAL_RECEIPT_CHANGED')
    receipt = json.loads(raw)
    require(receipt['executionId'] == ID and receipt['authorityPin'] == PIN
            and receipt['previousAuthority'] == OLD_PIN and receipt['runtimeManifest'] == BEFORE_MANIFEST
            and receipt['tlsReport']['notAfterEpoch'] == 1798679384, 'RESUME_RENEWAL_BINDING')
    cipher = common.read(CIPHER)
    require({'bytes': len(cipher), 'sha256': sha(cipher)} == receipt['files']['tls.cred']
            and common.read(STAGE / 'tls.cred', mode=0o400) == cipher, 'RESUME_ACTIVE_CIPHER_CHANGED')
    ca = common.read(CA)
    require(ca == common.read(STAGE / 'authority.pem', mode=0o400)
            and sha(ssl.PEM_cert_to_DER_cert(ca.decode('ascii'))) == PIN, 'RESUME_ACTIVE_AUTHORITY_CHANGED')
    require(common.read(COMPLETE, mode=0o400) == canonical(RECOVERY) + b'\n'
            and common.read(STAGE / 'receipt.json', mode=0o400) == raw, 'RESUME_RECEIPT_DRIFT')
    return receipt


def bind_pin(value):
    require(value.AUTHORITY == OLD_PIN, 'RESUME_ADAPTER_PIN_CHANGED')
    value.AUTHORITY = PIN


def configure_entry(entry):
    original_module, original_context = entry.module, entry.context
    def load(name, raw, path):
        result = original_module(name, raw, path)
        if path.name in PIN_MODULES:
            bind_pin(result)
        return result
    def context(*args):
        ctx, loaded, sources = original_context(*args)
        # prepare() checks historical file/image inventories, without reading
        # live state. The active health reader is rebound before host creation.
        bind_pin(ctx['modules']['health'])
        return ctx, loaded, sources
    entry.module, entry.context = load, context


def configure_worker(base):
    original = base.Switch.worker_sources
    def worker_sources(self, reverse):
        # Pin the child process too. Setting the parent's Python global alone
        # would leave the UID worker validating stopped state against old TLS.
        sources = self.sources
        before = ('AUTHORITY = ' + repr(OLD_PIN)).encode('ascii')
        after = ('AUTHORITY = ' + repr(PIN)).encode('ascii')
        require(sources[TRANSITION].count(before) == 1, 'RESUME_TRANSITION_BINDING')
        self.sources = {**sources, TRANSITION: sources[TRANSITION].replace(before, after)}
        try:
            return original(self, reverse)
        finally:
            self.sources = sources
    base.Switch.worker_sources = worker_sources


def verify_images(common, previous, control, derive):
    for role, image in derive.IMAGES.items():
        parent = common.inspect('image', previous.IMAGES[role])
        built = common.inspect('image', image)
        require(parent['Id'] == previous.IMAGES[role] and built['Id'] == image, 'RESUME_IMAGE_ID')
        layers = parent['RootFS']['Layers']
        require(built['RootFS']['Layers'][:len(layers)] == layers, 'RESUME_IMAGE_PARENT')
        for key in ('Entrypoint', 'Cmd', 'Env', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes'):
            require(built['Config'].get(key) == parent['Config'].get(key), 'RESUME_IMAGE_CONFIG')
        executable = 'node' if role == 'api' else 'python'
        command = ['/app/verify-api.mjs'] if role == 'api' else ['-B', '/app/verify-agent.py']
        proof = json.loads(common.transient(['run', '--rm', '--pull=never', '--network=none', '--read-only',
            '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
            '--label', 'io.ido.ai-maintenance-execution=' + ID, '--entrypoint', executable,
            image, *command], image, timeout=60, limit=4096))
        control.verify_image_proof(derive, role, proof)
        require(role != 'api' or proof.get('databaseWrites') == 0, 'RESUME_IMAGE_PROOF_WRITES')


def controller(previous, parts):
    control = previous.control(parts, API)
    original_module = control.module
    def load(name, raw, path):
        result = original_module(name, raw, path)
        if path.name == 'maintenance-host-entry.py':
            configure_entry(result)
        elif path.name == 'switch-management-login-runtime.py':
            configure_worker(result)
        elif path.name == 'rollout-switch.py':
            configure, scope, host_class = result.configure, result.scope, result.host_class
            def configure_flow(flow):
                configure(flow)
                flow.FOLDER = OPERATION
            def scope_with_recovery(*args):
                return {**scope(*args), 'authorityPin': PIN, 'tlsRecoveryReceipt': sha(canonical(RECOVERY) + b'\n'),
                        'tlsStageReceipt': STAGE_SHA, 'reuseBuiltImages': True}
            def bound_host(base, derive, *args):
                parent = host_class(base, derive, *args)
                class Host(parent):
                    def verify_delivery(self):
                        verified = super().verify_delivery()
                        verify_trust(self.C)
                        return verified
                    def verify_startup_tls(self):
                        proof = super().verify_startup_tls()
                        receipt = verify_trust(self.C)
                        require(proof['cipherSha256'] == receipt['files']['tls.cred']['sha256']
                                and proof['leafSha256'] == receipt['tlsReport']['leafSha256']
                                and proof['notAfterEpoch'] == receipt['tlsReport']['notAfterEpoch'],
                                'RESUME_STARTUP_TLS_CHANGED')
                        return proof
                    def check(self):
                        checked = super().check()
                        require(previous.read_image(parts) == API, 'RESUME_BUILT_IMAGE_CHANGED')
                        verify_images(self.C, previous, control, derive)
                        self.lease()
                        self.verify_delivery()
                        checked['cachedImagesVerified'] = True
                        return checked
                return Host
            result.configure, result.scope, result.host_class = configure_flow, scope_with_recovery, bound_host
        return result
    control.module = load
    return control


def validate_plan(plan, previous):
    require(plan == {**plan, 'operation': OPERATION, 'beforeManifest': BEFORE_MANIFEST,
        'afterManifest': AFTER_MANIFEST, 'afterTemplate': AFTER_TEMPLATE, 'sourceCommit': SOURCE,
        'images': {**previous.IMAGES, 'api': API}, 'authorityPin': PIN,
        'tlsStageReceipt': STAGE_SHA, 'tlsRecoveryReceipt': sha(canonical(RECOVERY) + b'\n'),
        'reuseBuiltImages': True, 'startupTls': 'both-runtime-readers-before-stop',
        'startupTlsReserveSeconds': 1800, 'schemaChanged': False, 'additiveSchema': False,
        'updatedRoles': ['api'], 'databaseBackup': True, 'automaticDatabaseRestore': False,
        'newStarts': 1, 'recoveryStarts': 1, 'windowSeconds': 1800, 'mobileBuilds': 0, 'paidCalls': 0},
        'RESUME_SCOPE_CHANGED')


def run(mode):
    require(mode in ('check', 'apply'), 'RESUME_MODE_INVALID')
    previous, parts = inputs(read_original())
    control = controller(previous, parts)
    checked = control.run('check', None)
    require(checked['restartTlsVerified'] is True and checked['cachedImagesVerified'] is True,
            'RESUME_PREFLIGHT_INCOMPLETE')
    validate_plan(checked['scope'], previous)
    print(json.dumps(checked, sort_keys=True), flush=True)
    if mode == 'check':
        return {**checked, 'status': 'workspace-confirmed-resume-checked', 'servicesRestarted': 0}
    # A fresh operation gets its own immutable intent/start claims and backup.
    # apply repeats check under the existing exclusive deployment lease.
    result = controller(previous, parts).run('apply', sha(canonical(checked['scope'])))
    print(json.dumps(result, sort_keys=True), flush=True)
    require(result['status'] == 'workspace-live', 'RESUME_NOT_LIVE_PRESERVE_RECEIPTS')
    return {**result, 'status': 'workspace-confirmed-resume-live', 'operation': OPERATION,
            'sourceCommit': SOURCE, 'authorityPin': PIN, 'runtimeManifest': AFTER_MANIFEST,
            'schemaChanged': False, 'serverImageBuilds': 0}


def main(mode='apply'):
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'RESUME_WRONG_HOST')
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'RESUME_PROCESS_PROTECTION')
        with open('/proc/self/coredump_filter', 'w', encoding='ascii') as stream:
            stream.write('0\n')
        def interrupted(_number, _frame):
            raise InterruptedError('RESUME_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        print(json.dumps(run(mode), sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - redact host details, retain fixed failure code
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'workspace-confirmed-resume-not-completed', 'code': code,
                          'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
