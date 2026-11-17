"""Authenticate historical creation v2 disk provenance; never deploy or inspect Docker.

Only source bytes below fixed publisher hashes are evaluated. Host maintenance
scripts are data to reproduce, never executable inputs. See host-baseline.md.
"""
import ast
import base64
import datetime
import gzip
import hashlib
import io
import json
import os
import re
import socket
import stat
import sys
import types
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
PRIVATE = Path('/var/lib/ido-ai-deployment-' + ID)
HOME = PRIVATE / 'ido-creation-display-release-20261111-v2'
ENTRY = HOME / 'run.py'
ENTRY_SHA = '55e6aed0720b8f7998bf08b6efa0bb4c9effe47ca4718e403f77cfb081f01c7b'
ENTRY_BYTES = 4763495
OPERATION = PRIVATE / 'creation-display-switch-20261111-v1'
IMAGE_RECEIPT = Path('/var/tmp/ido-creation-display-api-20261111-v1/receipt.json')
ORIGINAL_RECEIPT = Path('/var/tmp/ido-unified-images-e6a90734c394-r2/receipt.json')
ORIGINAL_RECEIPT_SHA = '0e789e656d863b67a31e69f05d42479f31638504fe96ccf16615f9a4abc8282f'
REVIEW32 = Path('/srv/ido-mobile-candidate-v1/creation-review32-20261106-v1')
BEFORE = Path('/srv/ido-mobile-candidate-v1/ai-quota-accounts-20261110-v1')
RUNTIME = Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1')
SOURCE_SHA = 'ff5716e814a538decc73d388fe02e57e98a56531ff4173e231b84d67e5462b25'
SOURCE_COMMIT = '3b34e5c7dfa5665bcf90ba42358bad9dc510f546'
MAX_FILE = 8_000_000
MAX_ENCODED = 6_000_000
MAX_COMPRESSED = 4_800_000
MAX_INFLATED = 8_000_000


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def decode_json(raw):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'BASELINE_JSON_DUPLICATE')
            result[key] = value
        return result
    def invalid(_):
        raise ValueError('BASELINE_JSON_NONFINITE')
    return json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)


def same(a, b):
    return json.dumps(a, sort_keys=True, allow_nan=False, separators=(',', ':')) == json.dumps(b, sort_keys=True, allow_nan=False, separators=(',', ':'))


def inflated(value, digest):
    """Resource bounds precede decoding, inflation and evaluation."""
    require(type(value) is str and len(value) <= MAX_ENCODED, 'BASELINE_COMPRESSED_INPUT_LIMIT')
    compressed = base64.b85decode(value)
    require(len(compressed) <= MAX_COMPRESSED, 'BASELINE_COMPRESSED_LIMIT')
    with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
        raw = stream.read(MAX_INFLATED + 1)
    require(len(raw) <= MAX_INFLATED, 'BASELINE_INFLATED_LIMIT')
    require(sha(raw) == digest, 'BASELINE_EMBEDDED_HASH')
    return raw


def bundle(owner):
    data = decode_json(inflated(owner.BUNDLE, owner.BUNDLE_SHA))
    require(type(data) is dict and 0 < len(data) <= 1000, 'BASELINE_BUNDLE_SHAPE')
    result = {}
    for name, encoded in data.items():
        relative(name)
        require(type(encoded) is str and len(encoded) <= MAX_ENCODED, 'BASELINE_ASSET_LIMIT')
        result[name] = base64.b85decode(encoded)
    require(sum(map(len, result.values())) <= MAX_INFLATED, 'BASELINE_ASSET_TOTAL_LIMIT')
    return result


def module(name, raw, path):
    # Internal only: callers supply a fixed-hash publisher or its authenticated
    # embedded bytes. Never pass raw host switch.py / maintenance.py here.
    require(type(raw) is bytes and len(raw) <= MAX_INFLATED, 'BASELINE_MODULE_LIMIT')
    value = types.ModuleType(name)
    value.__file__ = str(path)
    exec(compile(raw, str(path), 'exec'), value.__dict__)
    return value


def relative(name):
    require(type(name) is str and name and '\\' not in name and not name.startswith('/')
            and all(part not in ('', '.', '..') for part in name.split('/')), 'BASELINE_RELATIVE_PATH')
    return name


def nested_chain(switch):
    """Validate every compressed code boundary before the old pure algorithms."""
    Q = module('baseline_creation_template', switch, HOME / 'switch.py')
    plan = inflated(Q.PLAN_B_ENTRY, Q.PLAN_B_SHA)
    X = module('baseline_plan', plan, HOME / 'plan.py')
    recovery = inflated(X.RECOVERY_ENTRY, X.RECOVERY_SCRIPT_SHA)
    R = module('baseline_recovery', recovery, HOME / 'recovery.py')
    unified = inflated(R.CODEX_ENTRY, R.CODEX_ENTRY_SHA)
    U = module('baseline_unified', unified, HOME / 'unified.py')
    payload = decode_json(inflated(U.BUNDLE, U.BUNDLE_SHA))
    require(type(payload.get("files")) is dict and len(payload["files"]) <= 1000, "BASELINE_UNIFIED_BUNDLE")
    for name, value in payload["files"].items():
        relative(name)
        require(type(value) is str and len(value) <= MAX_ENCODED, "BASELINE_ASSET_LIMIT")
        content = base64.b64decode(value, validate=True)
        require(sha(content) == payload["pins"].get(name), "BASELINE_UNIFIED_ASSET_HASH")
    return Q, X, R, U, plan


class Reader:
    """Held no-follow dirfds, bounded reads, root ownership and end rechecks."""
    def __init__(self):
        self.directories = {}
        self.files = {}
        self.allowed = {
            ENTRY, HOME / 'binding.json', HOME / 'switch.py', IMAGE_RECEIPT,
            OPERATION / 'maintenance.py', OPERATION / 'complete.json', ORIGINAL_RECEIPT,
            PRIVATE / 'ido-ai-quota-release-20261110-v1' / 'run.py',
            PRIVATE / 'ido-ai-quota-release-20261110-v1' / 'switch.py',
            PRIVATE / 'ido-ai-quota-release-20261110-v1' / 'binding.json',
            PRIVATE / 'ai-quota-switch-20261110-v1' / 'maintenance.py',
            PRIVATE / 'ai-quota-switch-20261110-v1' / 'complete.json',
            Path('/var/tmp/ido-ai-quota-api-20261110-v1/receipt.json'),
            BEFORE / 'ai-deployment-manifest.json', BEFORE / 'runtime/linux-runtime-template.json',
        }

    @staticmethod
    def directory_info(info, path):
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == info.st_gid == 0, 'BASELINE_DIRECTORY_OWNER')
        mode = stat.S_IMODE(info.st_mode)
        require(mode == 0o1777 if path == Path('/var/tmp') else mode & 0o022 == 0, 'BASELINE_DIRECTORY_MODE')
        if path == PRIVATE or path.is_relative_to(PRIVATE) or path.parent == Path('/var/tmp'):
            require(mode == 0o700, 'BASELINE_PRIVATE_DIRECTORY_MODE')
        return info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid

    def directory(self, path):
        require(path.is_absolute() and '..' not in path.parts, 'BASELINE_ABSOLUTE_PATH')
        if path not in self.directories:
            flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
            fd = os.open('/', flags) if path == Path('/') else os.open(path.name, flags, dir_fd=self.directory(path.parent))
            try:
                identity = self.directory_info(os.fstat(fd), path)
            except BaseException:
                os.close(fd)
                raise
            self.directories[path] = fd, identity
        return self.directories[path][0]

    def read(self, path, limit=MAX_FILE, mode=0o400):
        path = Path(path)
        require(path in self.allowed or path.is_relative_to(REVIEW32), 'BASELINE_READ_SCOPE')
        require(0 < limit <= 32_000_000, 'BASELINE_READ_LIMIT')
        limit = min(limit, MAX_FILE)
        parent = self.directory(path.parent)
        fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=parent)
        try:
            before = os.fstat(fd)
            require(stat.S_ISREG(before.st_mode) and before.st_uid == before.st_gid == 0 and before.st_nlink == 1
                    and stat.S_IMODE(before.st_mode) == mode and 0 <= before.st_size <= limit, 'BASELINE_FILE_METADATA')
            with os.fdopen(fd, 'rb', closefd=False) as stream:
                raw = stream.read(limit + 1)
            after = os.fstat(fd)
            identity = self.file_info(before)
            require(identity == self.file_info(after) and len(raw) == before.st_size, 'BASELINE_FILE_CHANGED')
            record = (identity, sha(raw), mode, limit)
            require(path not in self.files or self.files[path] == record, 'BASELINE_FILE_CHANGED')
            self.files[path] = record
            return raw
        finally:
            os.close(fd)

    @staticmethod
    def file_info(info):
        return (info.st_dev, info.st_ino, info.st_mode, info.st_uid, info.st_gid,
                info.st_nlink, info.st_size, info.st_mtime_ns, info.st_ctime_ns)

    def tree(self, expected):
        require(len(expected) == 110, 'BASELINE_RUNTIME_COUNT')
        for name, raw in expected.items():
            relative(name)
            self.allowed.add(RUNTIME / name)
            require(self.read(RUNTIME / name, mode=0o444) == raw, 'BASELINE_RUNTIME_BYTES')
        allowed_files = set(expected)
        allowed_dirs = {'.', 'admission'}
        for name in allowed_files:
            allowed_dirs.update(str(p) for p in Path(name).parents if str(p) != '.')
        seen = set()
        def walk(path):
            fd = self.directory(path)
            for name in os.listdir(fd):
                child = path / name
                rel = child.relative_to(RUNTIME).as_posix()
                info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                if stat.S_ISDIR(info.st_mode):
                    require(rel in allowed_dirs, 'BASELINE_RUNTIME_EXTRA_DIRECTORY')
                    walk(child)
                else:
                    # Admission is deliberately mutable and not part of the 110
                    # immutable files. Only the established gate filename is allowed.
                    require(rel in allowed_files or rel == 'admission/open.json', 'BASELINE_RUNTIME_EXTRA_FILE')
                    if rel == 'admission/open.json':
                        require(stat.S_ISREG(info.st_mode) and info.st_uid == info.st_gid == 0
                                and info.st_nlink == 1 and stat.S_IMODE(info.st_mode) == 0o444,
                                'BASELINE_ADMISSION_METADATA')
                    else:
                        seen.add(rel)
        walk(RUNTIME)
        require(seen == allowed_files, 'BASELINE_RUNTIME_FILE_SET')

    def recheck(self):
        for path, (fd, identity) in self.directories.items():
            info = os.stat('/', follow_symlinks=False) if path == Path('/') else os.stat(path.name, dir_fd=self.directories[path.parent][0], follow_symlinks=False)
            require(self.directory_info(info, path) == identity == self.directory_info(os.fstat(fd), path), 'BASELINE_DIRECTORY_CHANGED')
        for path, (_, _, mode, limit) in list(self.files.items()):
            self.read(path, mode=mode, limit=limit)

    def close(self):
        for fd, _ in self.directories.values():
            os.close(fd)
        self.directories.clear()


def validate_receipt(receipt, builder, source, previous):
    before = previous['receipt']
    labels = dict(before['labels'])
    labels.update({'io.ido.unified.source-commit': SOURCE_COMMIT, 'io.ido.unified.source-manifest': SOURCE_SHA})
    expected = dict(status='api-hotfix-image-built-not-deployed', parentImage=builder.PARENT,
                    failedApiImage=builder.FAILED, sourceCommit=SOURCE_COMMIT, sourceManifestSha256=SOURCE_SHA,
                    labels=labels, imagesBuilt=1, layersSameAsFailedImage=True, servicesChanged=False,
                    databaseWrites=0, mobileBuilds=0, paidCalls=0, changedPaths=builder.CHANGED_PATHS)
    require(type(receipt) is dict and all(key in receipt and same(receipt[key], value) for key, value in expected.items()), 'BASELINE_IMAGE_RECEIPT_PROVENANCE')
    require(re.fullmatch(r'sha256:[a-f0-9]{64}', receipt.get('apiImage', '')) is not None
            and receipt['apiImage'] not in (builder.PARENT, builder.FAILED), 'BASELINE_IMAGE_ID')
    require(type(receipt.get('layers')) is int and receipt['layers'] > 0 and receipt['layers'] == before['layers']
            and type(receipt.get('treePaths')) is int and receipt['treePaths'] > 0, 'BASELINE_IMAGE_RECORDED_SHAPE')
    proof = dict(before['apiProof'])
    proof.update({key: source[key] for key in ('sourceCommit', 'serverFiles', 'addedServerFiles', 'changedServerFiles')})
    require(same(receipt.get('apiProof'), proof) and same(receipt.get('ledger'), before['ledger']), 'BASELINE_IMAGE_PROOF')
    require(builder.HOTFIX_COMMIT == SOURCE_COMMIT and builder.HOTFIX_SOURCE_MANIFEST == SOURCE_SHA, 'BASELINE_BUILD_SOURCE')



def expected_complete(files, pins, receipt, agent_image):
    """Reproduce the fixed original complete_record, then its reviewed v2 delta."""
    tree = ast.parse(files['switch.py'])
    factory = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'host_class')
    klass = next(node for node in factory.body if isinstance(node, ast.ClassDef))
    method = next(node for node in klass.body if isinstance(node, ast.FunctionDef) and node.name == 'complete_record')
    environment = {'manifest': pins['manifest']}
    exec(compile(ast.Module(body=[method], type_ignores=[]), '/sealed-baseline/complete_record.py', 'exec'), environment)
    result = environment['complete_record'](None, 'after')
    result.update(schemaChanges=0, crowdfundingCoverFixLive=True, aiQuotaAccountsLive=True,
                  creationDisplayFixLive=True, privateImageGatewayLive=True, apiImage=receipt['apiImage'],
                  agentImage=agent_image, agentPolicyChanged=False, retentionOwner=OPERATION.name,
                  imageReceiptSha256=receipt['receiptSha256'])
    return result


def _authenticate(reader):
    raw = reader.read(ENTRY, limit=ENTRY_BYTES)
    require(len(raw) == ENTRY_BYTES and sha(raw) == ENTRY_SHA, 'BASELINE_PUBLISHER_HASH')
    E = module('baseline_publisher', raw, ENTRY)
    assets = bundle(E)
    require(sha(assets['context/payload/unified-release-source.json']) == SOURCE_SHA, 'BASELINE_SOURCE_HASH')
    source = decode_json(assets['context/payload/unified-release-source.json'])
    nested_chain(assets['switch-creation.py'])
    prior_raw = reader.read(PRIVATE / E.PRIOR_JOB / 'run.py')
    require(sha(prior_raw) == E.PRIOR_ENTRY_SHA, 'BASELINE_PRIOR_PUBLISHER_HASH')
    prior = module('baseline_prior_publisher', prior_raw, PRIVATE / E.PRIOR_JOB / 'run.py')
    prior_assets = bundle(prior)
    # The prior quota switch shares the same bounded historical plan chain.
    nested_chain(prior_assets['switch-quota.py'])
    original_raw = reader.read(ORIGINAL_RECEIPT, mode=0o600, limit=100_000)
    require(sha(original_raw) == ORIGINAL_RECEIPT_SHA, 'BASELINE_ORIGINAL_RECEIPT_HASH')
    original = decode_json(original_raw)
    decode_json(reader.read(E.PRIOR_RECEIPT, mode=0o600, limit=1_000_000))
    read32 = lambda name: reader.read(REVIEW32 / relative(name), mode=0o444)
    # Intentionally leave prepare unset: original U.prepare reads and authenticates
    # its historical receipt itself. No C.target(), build(), main(), or pre-release
    # verify_previous_refusal() is called.
    previous = E.trusted_previous(reader=reader.read, read32=read32)
    builder = module('baseline_builder_constants', E.bind_builder(assets['build-template.py'], previous), HOME / 'build.py')
    receipt_raw = reader.read(IMAGE_RECEIPT, mode=0o600, limit=1_000_000)
    receipt = decode_json(receipt_raw)
    validate_receipt(receipt, builder, source, previous)
    sealed, pins = E.seal_switch(assets['switch-creation.py'], receipt, receipt_raw, previous, read32=read32)
    expected_binding = dict(apiImage=receipt['apiImage'], sourceCommit=receipt['sourceCommit'], receiptSha256=sha(receipt_raw),
                            switchSha256=sha(sealed), pins=pins, controllerSource=E.CONTROLLER_SOURCE,
                            entryPatchSource=E.REPAIR_SOURCE, priorReceiptSha256=previous['receiptRawSha256'],
                            priorMaintenanceSha256=previous['maintenanceSha256'])
    binding_raw = reader.read(HOME / 'binding.json')
    require(binding_raw == (json.dumps(expected_binding, sort_keys=True) + '\n').encode(), 'BASELINE_BINDING')
    require(reader.read(HOME / 'switch.py') == sealed
            and reader.read(OPERATION / 'maintenance.py') == sealed, 'BASELINE_MAINTENANCE_BYTES')
    Q, X, R, U, plan = nested_chain(sealed)
    value, files = U.payload()
    D1, _, value = U.prepare(value, files)
    web = {name.removeprefix('web/'): content for name, content in files.items() if name.startswith('web/')}
    _, D8, _, expected = Q.derive(X, R, U, files, D1, read32, web, plan)
    require(D8.AGENT_IMAGE == original['agentImage'], 'BASELINE_AGENT_LINEAGE')
    reader.tree(expected)
    complete_raw = reader.read(OPERATION / 'complete.json')
    complete = expected_complete(files, pins, {**receipt, 'receiptSha256': sha(receipt_raw)}, D8.AGENT_IMAGE)
    # Original Host.record uses C.canonical(value), with no trailing newline.
    require(complete_raw == json.dumps(complete, sort_keys=True, separators=(',', ':')).encode('ascii'), 'BASELINE_NOT_COMPLETE')
    reader.recheck()
    # Re-enumerate too: adding an unmanifested runtime file during the read fails.
    reader.tree(expected)
    reader.recheck()
    report = dict(format='ido-launch0149-host-baseline-v1', status='host-baseline-authenticated',
                  observedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),
                  evidenceScope='historical-publisher-and-current-disk-snapshot',
                  continuouslyProtected=False,
                  baselineAuthenticated=True, fullRuntimeTreeVerified=True, liveImagesVerified=False,
                  databaseSchemaRead=False, servicesChanged=False, databaseWrites=0, deploymentReady=False,
                  apiImage=receipt['apiImage'], agentImage=D8.AGENT_IMAGE,
                  apiParentImage=receipt['parentImage'], apiRecordedLayers=receipt['layers'],
                  agentParentImage=original['agentParentImage'], apiSourceCommit=SOURCE_COMMIT,
                  apiSourceManifestSha256=SOURCE_SHA, manifestSha256=pins['manifest'], templateSha256=pins['template'],
                  runtimeFiles=len(expected), entrySha256=ENTRY_SHA, imageReceiptSha256=sha(receipt_raw),
                  bindingSha256=sha(binding_raw), maintenanceSha256=sha(sealed), completeSha256=sha(complete_raw),
                  originalUnifiedReceiptSha256=ORIGINAL_RECEIPT_SHA, priorQuotaReceiptSha256=previous['receiptRawSha256'])
    context = {name.removeprefix('context/'): content for name, content in assets.items() if name.startswith('context/')}
    return dict(report=report, context=context)


def authenticate_details():
    """Same-process trusted result plus original complete API context, never JSON input.

    context contains only fixed-publisher embedded source bytes; callers must not
    treat the result as live Docker proof or as authorization to build/deploy.
    """
    require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'BASELINE_WRONG_HOST')
    reader = Reader()
    try:
        return _authenticate(reader)
    finally:
        reader.close()


def authenticate():
    return authenticate_details()['report']


def main():
    require(sys.argv[1:] == ['authenticate'], 'BASELINE_ARGUMENTS')
    print(json.dumps(authenticate(), sort_keys=True))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        message = str(error)
        code = message if re.fullmatch(r'[A-Z0-9_]{1,100}', message) else type(error).__name__
        print(json.dumps(dict(format='ido-launch0149-host-baseline-v1', status='host-baseline-refused', code=code,
                              baselineAuthenticated=False, deploymentReady=False, servicesChanged=False, databaseWrites=0)))
        sys.exit(1)
