"""Real R11 runtime staging/start and retention handoff components; library only.

No builds, migrations, R10 install/prune calls, automatic recovery or CLI.
The parent supplies its authenticated HostRuntime and durable action log. That
host owns the existing deployment lease, stop barrier, state-transition worker,
live health/TLS checks, database identities and recovery snapshot provenance.
"""
from dataclasses import dataclass, field
import ctypes
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import stat
import sys
from types import MappingProxyType, ModuleType

ID = '34bcd68236c945dcaa6c181b1d505867'
SOURCE = '631f201c90eafcd9560931a756e0b5f4a7f4556c'
IMAGE_TOOL = '0980bcc4c075ef2a8be096bd0fa19a23123359bd'
BEFORE = '/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review11-20261021-v1'
DERIVATION_SHA = '8e866a1dae584fb7c26d6907823248fc984f88fc2243a5be615e3c891ac23d9b'
RECEIPT = '/var/tmp/ido-creation-review11-images-0980bcc4c075/receipt.json'
WEB_ARCHIVE = '/home/ecs-user/creation-review11-management-web-20261021-v1.tar.gz'
RECEIPT_SHA = '17e5ef00fd4467fcacde990f91d5e8bdecb6f87ae51eb9e16336d1d1fb9e0072'
INPUTS_SHA = '9dda1e8ded00b15210a2444ba020ddb039a6b9ec2759a29e91c0ca2812d9242b'
MANIFEST = 'ai-deployment-manifest.json'
TEMPLATE = 'runtime/linux-runtime-template.json'
WEB_MANIFEST = 'management-web/management-web-manifest.json'
PINS = {
    'before': {'manifestSha256': '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0',
               'templateSha256': 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6',
               'apiImage': 'sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37',
               'agentImage': 'sha256:efc51913a7ef432cbbd7a867d324188237f67cbdd72c58b740b0a08384e67d49',
               'webManifestSha256': '1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1'},
    'after': {'manifestSha256': '4e9cb3991e884f4003c12416cb168234c4cde8229778560afb1deeff1b395788',
              'templateSha256': 'dee81e8dcc22b6c51176e694ef005d33f9507d861aae9d2b7903ff2fa445e64e',
              'apiImage': 'sha256:43d08c995d2c296b7a14b089159aa1fbbfb50ee68f40f5450a34aca64ac65715',
              'agentImage': 'sha256:261eb29af22158fae27e953539edb09929c76ca47dfb38d34bc1de97debed00d',
              'webManifestSha256': '7f193b8a7dbeb60fc201d467d7cf910533a0bfe114b2470449685a35efff9cbd'},
}
MAIN = 'ido-mobile-candidate-v1.service'
UNITS = (MAIN, 'ido-mobile-candidate-v1-recovery.service')
RETENTION = 'ido-creation-review11-retention-' + ID
PREVIOUS_RETENTION = 'ido-creation-review10-retention-' + ID
UNIT_ROOT = Path('/etc/systemd/system')
OLD_RETENTION_SHA = {
    'entry': 'c13bd118a90cdd809a5b602c22899931608e474d454fe6776004237b5185b8c2',
    'service': 'c06699056c392fd6ac67f23e24996a870571b5292adaa8f738e9fc6d14f7fbc8',
    'timer': 'bc9fa470cd2e668f626bd39d52a986f69b31d0c60744f7c0a06ba6d64812e46a',
}
BASE_BYTES = 75683
BASE_SHA = '09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c'
CHECKOUT = dict(contract='commerce-checkout-v2', direct=True, cart=True, submissionIntents=True)
PUBLIC_CODES = frozenset(('ACTION_ALREADY_CLAIMED ACTION_CLAIM_REFUSED ACTION_RECORD_REFUSED '
    'API_HEALTH ATOMIC_RENAME_UNAVAILABLE DERIVATION_SOURCE_CHANGED FRESH_RECOVERY_REQUIRED '
    'IMAGE_MISSING IMAGE_RECEIPT_CHANGED OLD_RETENTION_CHANGED PARENT_CHANGED '
    'RETENTION_ALREADY_INSTALLED RETENTION_BINDING_CHANGED RETENTION_ENTRY RETENTION_FILE_CHANGED '
    'RETENTION_NOT_ACTIVE RETENTION_NOT_CURRENT RETENTION_RESULT RETENTION_STILL_ACTIVE '
    'RETENTION_UNIT_CHANGED RETENTION_UNIT_SHAPE RUNNING_BINDING_CHANGED RUNNING_IMAGE '
    'RUNTIME_COMPONENT_REFUSED RUNTIME_GUARD RUNTIME_HEALTH RUNTIME_JSON RUNTIME_MEMBER_PIN RUNTIME_PIN '
    'SELECTION_REFUSED STAGE_HOST STAGE_PARENT_CHANGED STAGE_PUBLISH_REFUSED STAGED_EXTRA_FILE '
    'STAGED_FILE_CHANGED STAGED_GATE_OPEN STAGED_LINK STAGED_SPECIAL_FILE STARTUP_TLS TARGET '
    'UNIT_ACTIVE WEB_HEALTH WRITERS_NOT_STOPPED CATALOG_SOURCE_CHANGED CATALOG_RUNTIME_CHANGED '
    'CATALOG_BINDING CATALOG_RESULT CATALOG_BINDING_CHANGED').split())


class CutoverRefused(ValueError):
    pass


def require(ok, code='REVIEW11_RUNTIME_COMPONENT_REFUSED'):
    if ok is not True:
        raise CutoverRefused(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()


def closed(function):
    def invoke(*args, **kwargs):
        try:
            return function(*args, **kwargs)
        except CutoverRefused as error:
            code = error.args[0] if len(error.args) == 1 else None
            if type(code) is str and code.startswith('REVIEW11_') and code[9:] in PUBLIC_CODES:
                raise
            raise CutoverRefused('REVIEW11_RUNTIME_COMPONENT_REFUSED') from None
        except BaseException:
            raise CutoverRefused('REVIEW11_RUNTIME_COMPONENT_REFUSED') from None
    invoke.__name__ = function.__name__
    return invoke


def call_guard(callback):
    try:
        require(callback() is True, 'REVIEW11_RUNTIME_GUARD')
    except BaseException:
        raise CutoverRefused('REVIEW11_RUNTIME_GUARD') from None


def decode(raw):
    def unique(rows):
        result = {}
        for key, value in rows:
            require(key not in result, 'REVIEW11_RUNTIME_JSON')
            result[key] = value
        return result
    def invalid(value):
        raise CutoverRefused('REVIEW11_RUNTIME_JSON')
    return json.loads(raw, object_pairs_hook=unique, parse_constant=invalid)


def _safe_name(name):
    require(type(name) is str and 0 < len(name) <= 512)
    p = PurePosixPath(name)
    require(not p.is_absolute() and str(p) == name and name != '.' and '..' not in p.parts
            and '\\' not in name and ':' not in name and all(ord(c) >= 32 for c in name))


def verify_tree_bytes(files, target):
    require(target in PINS and type(files) in (dict, MappingProxyType))
    require(set((MANIFEST, TEMPLATE, WEB_MANIFEST)) <= set(files) and len(files) == 101)
    for name, raw in files.items():
        _safe_name(name)
        require(type(raw) is bytes and len(raw) <= 8 * 1024 * 1024)
    expected = PINS[target]
    require(all(sha(files[name]) == expected[key] for name, key in
                ((MANIFEST, 'manifestSha256'), (TEMPLATE, 'templateSha256'),
                 (WEB_MANIFEST, 'webManifestSha256'))), 'REVIEW11_RUNTIME_PIN')
    manifest, template = decode(files[MANIFEST]), decode(files[TEMPLATE])
    require(type(manifest.get('files')) is dict and set(files) == set(manifest['files']) | {MANIFEST})
    require(manifest['destination'] == (AFTER if target == 'after' else BEFORE)
            and manifest['executionId'] == ID and manifest['newTemplateSha256'] == expected['templateSha256'])
    for name, pin in manifest['files'].items():
        require(pin == {'bytes': len(files[name]), 'sha256': sha(files[name])}, 'REVIEW11_RUNTIME_MEMBER_PIN')
    services = template['compose']['services']
    require(services['api']['image'] == expected['apiImage'] and services['agent']['image'] == expected['agentImage']
            and services['api']['environment']['VIEWING_HISTORY_ENABLED'] == 'true')
    if target == 'after':
        release = manifest['creationReview11Release']
        require(release['sourceCommit'] == SOURCE and release['imageToolCommit'] == IMAGE_TOOL
                and release['databaseSchemaChanges'] == 0 and release['mobileBuilds'] == 0
                and release['imageInputsSha256'] == INPUTS_SHA and release['imageReceiptSha256'] == RECEIPT_SHA)
    return True


@dataclass(frozen=True, repr=False)
class Prepared:
    D: object = field(repr=False)
    parent_files: object = field(repr=False)
    expected_files: object = field(repr=False)
    _snapshot: object = field(repr=False)
    _receipt: bytes = field(repr=False)

    @property
    def public_pins(self):
        return dict(PINS['after'], sourceCommit=SOURCE, candidateFiles=101,
                    imagesBuilt=0, servicesChanged=False, rolloutReady=False)

    @closed
    def recheck(self):
        verify_tree_bytes(self.parent_files, 'before')
        verify_tree_bytes(self.expected_files, 'after')
        self._snapshot.verify()
        require(canonical(decode(self._snapshot.read(RECEIPT, 'receipt', 32768))) == self._receipt,
                'REVIEW11_IMAGE_RECEIPT_CHANGED')
        self._snapshot.verify()
        return True


@closed
def prepare(snapshot, derivation_raw):
    """Only reads authenticated input paths and derives in memory; no stage or claim."""
    require(type(derivation_raw) is bytes and sha(derivation_raw) == DERIVATION_SHA,
            'REVIEW11_DERIVATION_SOURCE_CHANGED')
    D = ModuleType('sealed_review11_runtime_derivation')
    exec(compile(derivation_raw, '<sealed-review11-derivation>', 'exec'), D.__dict__)
    receipt = decode(snapshot.read(RECEIPT, 'receipt', 32768))
    require(sha(canonical(receipt)) == RECEIPT_SHA and receipt['status'] == 'creation-review11-images-built-not-deployed'
            and receipt['sourceCommit'] == SOURCE and receipt['toolCommit'] == IMAGE_TOOL
            and receipt['apiImage'] == PINS['after']['apiImage'] and receipt['agentImage'] == PINS['after']['agentImage'],
            'REVIEW11_IMAGE_RECEIPT_CHANGED')
    web = D.web_from_archive(snapshot.read(WEB_ARCHIVE, 'web', 272815))
    parent = {}
    def read(name):
        _safe_name(name)
        raw = snapshot.read(BEFORE + '/' + name, 'runtime')
        if name in parent:
            require(parent[name] == raw, 'REVIEW11_PARENT_CHANGED')
        parent[name] = raw
        return raw
    spec = dict(format='ido-review11-runtime-derivation-v1', sourceCommit=SOURCE, imageToolCommit=IMAGE_TOOL,
        imageInputsSha256=INPUTS_SHA, imageReceiptSha256=RECEIPT_SHA,
        apiImage=PINS['after']['apiImage'], agentImage=PINS['after']['agentImage'], engineSourcePolicy=D.SOURCE_POLICY)
    expected = D.derive(read, web, spec)
    result = Prepared(D, MappingProxyType(parent), MappingProxyType(expected), snapshot, canonical(receipt))
    result.recheck()
    return result


def _scope(host, action, extra=None):
    require(type(host.execution_id) is str and re.fullmatch('[0-9a-f]{32}', host.execution_id) is not None)
    return sha(canonical(dict(action=action, executionId=host.execution_id, sourceCommit=SOURCE,
                              candidate=PINS['after'], previous=PINS['before'], extra=extra or {})))


def _claim(host, action, extra=None):
    scope = _scope(host, action, extra)
    try:
        result = host.actionlog.claim(action, {'scopeSha256': scope})
        require(type(result) is dict and result.get('freshDispatchClaim') is True
                and type(result.get('claimSha256')) is str
                and re.fullmatch('[0-9a-f]{64}', result['claimSha256']) is not None, 'REVIEW11_ACTION_ALREADY_CLAIMED')
    except BaseException:
        raise CutoverRefused('REVIEW11_ACTION_CLAIM_REFUSED') from None


def _record(host, action, result):
    try:
        receipt = host.actionlog.record(action, {'verified': True, 'resultSha256': sha(canonical(result))})
        require(type(receipt) is dict and type(receipt.get('recordSha256')) is str
                and re.fullmatch('[0-9a-f]{64}', receipt['recordSha256']) is not None)
    except BaseException:
        raise CutoverRefused('REVIEW11_ACTION_RECORD_REFUSED') from None
    return result


def _host_guard(host, phase='select'):
    call_guard(lambda: host.guard(phase))


@closed
def verify_staged(host, prepared):
    prepared.recheck()
    C, destination = host.C, Path(AFTER)
    C.directory(destination)
    for name, raw in prepared.expected_files.items():
        require(C.read(destination / name, mode=0o444) == raw, 'REVIEW11_STAGED_FILE_CHANGED')
    actual = set()
    for path in destination.rglob('*'):
        require(not path.is_symlink(), 'REVIEW11_STAGED_LINK')
        if path.is_dir():
            C.directory(path)
        elif path.is_file():
            actual.add(path.relative_to(destination).as_posix())
        else:
            raise CutoverRefused('REVIEW11_STAGED_SPECIAL_FILE')
    require(actual == set(prepared.expected_files), 'REVIEW11_STAGED_EXTRA_FILE')
    C.directory(destination / 'admission')
    require(list((destination / 'admission').iterdir()) == [], 'REVIEW11_STAGED_GATE_OPEN')
    prepared.recheck()
    return True


def _rename_no_replace(parent_fd, temporary, destination):
    """Atomic publish without replacing even an empty foreign destination."""
    libc = ctypes.CDLL(None, use_errno=True)
    function = getattr(libc, 'renameat2', None)
    require(function is not None, 'REVIEW11_ATOMIC_RENAME_UNAVAILABLE')
    function.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
    function.restype = ctypes.c_int
    require(function(parent_fd, temporary.encode(), parent_fd, destination.encode(), 1) == 0,
            'REVIEW11_STAGE_PUBLISH_REFUSED')


@closed
def stage(host, prepared):
    """Real Linux write: immutable candidate only, never modify selected runtime."""
    require(sys.platform == 'linux' and os.geteuid() == 0, 'REVIEW11_STAGE_HOST')
    _host_guard(host)
    prepared.recheck()
    C, destination = host.C, Path(AFTER)
    C.directory(destination.parent)
    if destination.exists() or destination.is_symlink():
        verify_staged(host, prepared)
        _claim(host, 'candidate-stage')
        _host_guard(host)
        return _record(host, 'candidate-stage', dict(status='candidate-already-staged-verified',
                       filesWritten=0, servicesChanged=False))
    _claim(host, 'candidate-stage')
    _host_guard(host)
    fd = os.open(destination.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC)
    temporary = '.review11-stage-' + host.execution_id + '-' + secrets.token_hex(8)
    try:
        initial = os.fstat(fd)
        require(stat.S_ISDIR(initial.st_mode) and initial.st_uid == 0 and not initial.st_mode & 0o022)
        os.mkdir(temporary, mode=0o755, dir_fd=fd)
        root = destination.parent / temporary
        os.chmod(root, 0o755)
        for name, raw in sorted(prepared.expected_files.items()):
            _safe_name(name)
            _host_guard(host)
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
            for directory in (target.parent, *target.parent.parents):
                if directory == root:
                    break
                os.chmod(directory, 0o755)
            C.write_new(target, raw, 0o444)
        (root / 'admission').mkdir(mode=0o755)
        os.chmod(root / 'admission', 0o755)
        for path in sorted((p for p in root.rglob('*') if p.is_dir()), key=lambda p: len(p.parts), reverse=True):
            C.fsync_directory(path)
        C.fsync_directory(root)
        prepared.recheck()
        _host_guard(host)
        named = destination.parent.lstat()
        require((initial.st_dev, initial.st_ino) == (named.st_dev, named.st_ino), 'REVIEW11_STAGE_PARENT_CHANGED')
        _rename_no_replace(fd, temporary, destination.name)
        os.fsync(fd)
    finally:
        os.close(fd)
        # An incomplete unselected tree is retained for inspection, never retried/overwritten.
    verify_staged(host, prepared)
    return _record(host, 'candidate-stage', dict(status='candidate-staged', filesWritten=101,
                   manifestSha256=PINS['after']['manifestSha256'], servicesChanged=False))


@closed
def runtime_release_marker(host):
    """Pin the runtime-configured health marker separately from the new image's source provenance."""
    raw_manifest = host.C.read(Path(AFTER) / MANIFEST, mode=0o444)
    raw_template = host.C.read(Path(AFTER) / TEMPLATE, mode=0o444)
    require(sha(raw_manifest) == PINS['after']['manifestSha256']
            and sha(raw_template) == PINS['after']['templateSha256'], 'REVIEW11_RUNTIME_PIN')
    manifest, template = decode(raw_manifest), decode(raw_template)
    marker = template['compose']['services']['api']['environment']['APP_RELEASE_SHA']
    require(type(marker) is str and re.fullmatch('[a-f0-9]{40}', marker) is not None
            and marker == manifest['apiSourceCommit'], 'REVIEW11_RUNTIME_PIN')
    return marker


@closed
def api_health(host):
    """Anonymous HTTPS GET only; releaseSha reports the preserved APP_RELEASE_SHA marker."""
    release = runtime_release_marker(host)
    for path in ('/api/health', '/api/health/ready'):
        call_guard(host.lease)
        status, raw = host.https('GET', path, limit=65536)
        require(type(status) is int and status == 200 and type(raw) is bytes and 0 < len(raw) <= 65536,
                'REVIEW11_API_HEALTH')
        value = decode(raw)
        require(type(value) is dict and value.get('ok') is True and value.get('releaseSha') == release
                and canonical(value.get('checkout')) == canonical(CHECKOUT)
                and (path != '/api/health/ready' or value.get('status') == 'ready'), 'REVIEW11_API_HEALTH')
    call_guard(host.lease)
    require(runtime_release_marker(host) == release, 'REVIEW11_RUNTIME_PIN')
    return True


@closed
def live_database_catalog(host, sealed_base_raw):
    """Read-only identity, exact migration ledger, and four-table catalog check.

    The fixed v2 collector's SQL and validator are reused byte-for-byte. Its
    activity SELECTs also run, but no worker, DDL, pruning or admission change
    occurs. This verifies only the defined release/retention scope, not a whole
    database integrity audit or a stopped-writer compatibility proof.
    """
    require(type(sealed_base_raw) is bytes and len(sealed_base_raw) == BASE_BYTES
            and sha(sealed_base_raw) == BASE_SHA, 'REVIEW11_CATALOG_SOURCE_CHANGED')
    ns = {'__name__': 'sealed_review11_live_catalog'}
    exec(compile(sealed_base_raw, '<sealed-review11-live-catalog>', 'exec'), ns)
    expected = ns['inputs'](ns['EXPECTED'])
    sql = ns['sql_for'](expected)
    call_guard(host.lease)
    before = host.reader.read()
    require(before['runtimeTemplateSha256'] in {row['templateSha256'] for row in PINS.values()},
            'REVIEW11_CATALOG_RUNTIME_CHANGED')
    bound = host.db.binding(before)
    require(type(bound) is tuple and len(bound) >= 1 and type(bound[0]) is str
            and re.fullmatch('[a-f0-9]{64}', bound[0]) is not None, 'REVIEW11_CATALOG_BINDING')
    raw = host.C.docker(['exec', '-i', '--user', 'postgres', bound[0], 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-p', '5432', '-U', 'postgres', '-d', ns['DATABASE'],
        '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=sqlstate'], sql, timeout=15, limit=262144)
    require(type(raw) is bytes and 0 < len(raw) <= 262144, 'REVIEW11_CATALOG_RESULT')
    ns['validate_result'](raw, expected)
    call_guard(host.lease)
    require(host.reader.read() == before and host.db.binding(before) == bound, 'REVIEW11_CATALOG_BINDING_CHANGED')
    return True


@closed
def verify_artifacts(host, key, admission_open=False):
    require(key in PINS and type(admission_open) is bool)
    _host_guard(host, 'finish')
    require(host.selected() == key and host.binding.verify_effective_units(key) is True)
    require(host.health.verify_ready(key, admission_open) is True, 'REVIEW11_RUNTIME_HEALTH')
    before = host.reader.read()
    require(before['runtimeTemplateSha256'] == PINS[key]['templateSha256'])
    for role, name in (('api', 'apiImage'), ('agent', 'agentImage')):
        identifier = before['resources']['container'][role]
        value = host.C.inspect('container', identifier)
        require(value['Id'] == identifier and value['Image'] == PINS[key][name]
                and value['State']['Running'] is True and value['State']['Restarting'] is False
                and value['State']['OOMKilled'] is False, 'REVIEW11_RUNNING_IMAGE')
    require(host.reader.read() == before, 'REVIEW11_RUNNING_BINDING_CHANGED')
    require(host.web_health(key) is True, 'REVIEW11_WEB_HEALTH')
    if key == 'after':
        api_health(host)
    _host_guard(host, 'finish')
    return True


@closed
def select_and_start(host, prepared, target='candidate', fresh_recovery_guard=None):
    """Exactly one explicit forward/recovery attempt; any failure propagates closed."""
    require(target in ('candidate', 'previous'), 'REVIEW11_TARGET')
    key = 'after' if target == 'candidate' else 'before'
    prefix = 'candidate' if key == 'after' else 'recovery'
    def ready():
        _host_guard(host, 'start')
        prepared.recheck()
        require(host.stopped() is True, 'REVIEW11_WRITERS_NOT_STOPPED')
        if key == 'before':
            require(callable(fresh_recovery_guard), 'REVIEW11_FRESH_RECOVERY_REQUIRED')
            call_guard(fresh_recovery_guard)
        tls = host.verify_startup_tls()
        require(tls is True or (type(tls) is dict and tls.get('status') == 'startup-tls-verified'),
                'REVIEW11_STARTUP_TLS')
        for image in (PINS['before']['apiImage'], PINS['before']['agentImage'],
                      PINS['after']['apiImage'], PINS['after']['agentImage']):
            require(host.C.inspect('image', image)['Id'] == image, 'REVIEW11_IMAGE_MISSING')
    ready()
    _claim(host, prefix + '-select')
    ready()
    require(host.select(reverse=(key == 'before')) is not False, 'REVIEW11_SELECTION_REFUSED')
    require(host.selected() == key and host.binding.verify_effective_units(key) is True)
    _record(host, prefix + '-select', dict(selected=key, templateSha256=PINS[key]['templateSha256']))
    ready()
    _claim(host, prefix + '-start')
    ready()
    for unit in UNITS:
        state = host.systemctl('show', unit, '--property=ActiveState', '--value').strip()
        require(state in (b'inactive', b'failed'), 'REVIEW11_UNIT_ACTIVE')
        if state == b'failed':
            host.systemctl('reset-failed', unit)
            require(host.systemctl('show', unit, '--property=ActiveState', '--value').strip() == b'inactive')
    host.systemctl('start', MAIN, timeout=630)
    verify_artifacts(host, key, False)
    return _record(host, prefix + '-start', dict(status='runtime-started-gate-closed', selected=key,
                 apiImage=PINS[key]['apiImage'], agentImage=PINS[key]['agentImage'], admissionOpen=False,
                 automaticRetry=False, automaticDatabaseRestore=False, rolloutReady=False))


def retention_units(private, runner):
    require(type(private) is Path or isinstance(private, Path))
    require(private.is_absolute() and runner.is_absolute() and runner.parent.parent == private
            and runner.name == 'maintenance.py' and '..' not in runner.parts
            and all(re.fullmatch('[a-zA-Z0-9_.-]+', part) is not None for part in runner.parts[1:]))
    service = (f'[Unit]\nDescription=IDO recommendation 30 day and viewing history 90 day retention (review11)\n'
        f'After=docker.service\n[Service]\nType=oneshot\nUser=root\nUMask=0077\nRestart=no\n'
        f'NoNewPrivileges=true\nProtectSystem=strict\nReadWritePaths={private}\n'
        f'Environment=TMPDIR={private}\nTimeoutStartSec=180\n'
        f'ExecStart=/usr/bin/python3 -I -B {runner} retention-review11\n'
        f'StandardOutput=journal\nStandardError=journal\n').encode()
    timer = (f'[Unit]\nDescription=Daily IDO recommendation and viewing history retention\n'
        f'[Timer]\nOnCalendar=*-*-* 04:20:00 Asia/Shanghai\nRandomizedDelaySec=600\n'
        f'Persistent=true\nUnit={RETENTION}.service\n[Install]\nWantedBy=timers.target\n').encode()
    return service, timer


def _retention_assets(host, entry):
    require(type(entry) is bytes and 0 < len(entry) <= 8 * 1024 * 1024
            and sha(entry) == host.controller_entry_sha256, 'REVIEW11_RETENTION_ENTRY')
    runner = host.folder / 'maintenance.py'
    service, timer = retention_units(host.C.PRIVATE, runner)
    return {runner: (entry, 0o400), UNIT_ROOT / (RETENTION + '.service'): (service, 0o644),
            UNIT_ROOT / (RETENTION + '.timer'): (timer, 0o644)}


def _verify_old_retention(host):
    paths = {'entry': (host.C.PRIVATE / 'creation-review10-switch-20261020-v1' / 'maintenance.py', 0o400),
             'service': (UNIT_ROOT / (PREVIOUS_RETENTION + '.service'), 0o644),
             'timer': (UNIT_ROOT / (PREVIOUS_RETENTION + '.timer'), 0o644)}
    for key, (path, mode) in paths.items():
        require(sha(host.C.read(path, mode=mode)) == OLD_RETENTION_SHA[key], 'REVIEW11_OLD_RETENTION_CHANGED')


def _unit(host, name, kind, allow_absent=False):
    keys = {'LoadState', 'UnitFileState', 'ActiveState', 'SubState', 'FragmentPath', 'DropInPaths', 'NeedDaemonReload'}
    if kind == 'service':
        keys.add('MainPID')
    raw = host.systemctl('show', name + '.' + kind, '--no-pager',
        '--property=' + ','.join(sorted(keys)))
    require(type(raw) is bytes and len(raw) <= 16384)
    rows = raw.decode().splitlines()
    fields = dict(row.split('=', 1) for row in rows)
    require(len(rows) == len(fields) == len(keys) and set(fields) == keys, 'REVIEW11_RETENTION_UNIT_SHAPE')
    if allow_absent and fields['LoadState'] == 'not-found':
        require(fields['UnitFileState'] == '' and fields['ActiveState'] == 'inactive'
                and fields['SubState'] == 'dead' and fields['FragmentPath'] == ''
                and fields['DropInPaths'] == '' and fields['NeedDaemonReload'] == 'no'
                and (kind != 'service' or fields['MainPID'] == '0'), 'REVIEW11_RETENTION_UNIT_CHANGED')
        return fields
    require(fields['LoadState'] == 'loaded' and fields['FragmentPath'] == str(UNIT_ROOT / (name + '.' + kind))
            and fields['DropInPaths'] == '' and fields['NeedDaemonReload'] == 'no', 'REVIEW11_RETENTION_UNIT_CHANGED')
    return fields


def _inactive(host, name):
    timer, service = _unit(host, name, 'timer'), _unit(host, name, 'service')
    require(timer['UnitFileState'] == 'disabled' and timer['ActiveState'] == 'inactive'
            and service['ActiveState'] in ('inactive', 'failed') and service['MainPID'] == '0',
            'REVIEW11_RETENTION_STILL_ACTIVE')
    return True


def _own_files(host, entry):
    for path, (raw, mode) in _retention_assets(host, entry).items():
        require(host.C.read(path, mode=mode) == raw, 'REVIEW11_RETENTION_FILE_CHANGED')


def _asset_present(path):
    try:
        path.lstat()
    except FileNotFoundError:
        return False
    return True


def _new_retention_quiet(host, entry):
    """Recovery also handles a failed/never-attempted install, without fabricating absence."""
    assets = _retention_assets(host, entry)
    present = {}
    for path, (raw, mode) in assets.items():
        host.C.directory(path.parent)
        present[path] = _asset_present(path)
        if present[path]:
            require(host.C.read(path, mode=mode) == raw, 'REVIEW11_RETENTION_FILE_CHANGED')
    for kind in ('service', 'timer'):
        value = _unit(host, RETENTION, kind, allow_absent=True)
        if value['LoadState'] == 'loaded':
            require(present[UNIT_ROOT / (RETENTION + '.' + kind)], 'REVIEW11_RETENTION_UNIT_CHANGED')
            require(value['ActiveState'] in (('inactive', 'failed') if kind == 'service' else ('inactive',))
                    and (value['MainPID'] == '0' if kind == 'service' else value['UnitFileState'] == 'disabled'),
                    'REVIEW11_RETENTION_STILL_ACTIVE')
    return True


@closed
def install_retention(host, entry):
    """Install the sealed executable disabled, while BOTH old timer and job are stopped."""
    _host_guard(host)
    _verify_old_retention(host)
    _inactive(host, PREVIOUS_RETENTION)
    assets = _retention_assets(host, entry)
    runner = host.folder / 'maintenance.py'
    if _asset_present(runner):
        raw, mode = assets[runner]
        require(host.C.read(runner, mode=mode) == raw, 'REVIEW11_RETENTION_FILE_CHANGED')
        del assets[runner]
    require(all(not _asset_present(p) for p in assets), 'REVIEW11_RETENTION_ALREADY_INSTALLED')
    _claim(host, 'retention-install', {str(p): sha(raw) for p, (raw, _) in assets.items()})
    for path, (raw, mode) in assets.items():
        _host_guard(host)
        _inactive(host, PREVIOUS_RETENTION)
        host.C.write_new(path, raw, mode)
    host.C.command(['/usr/bin/systemd-analyze', 'verify', str(UNIT_ROOT / (RETENTION + '.service')),
                    str(UNIT_ROOT / (RETENTION + '.timer'))], timeout=20, limit=16384)
    host.systemctl('daemon-reload')
    _own_files(host, entry)
    _inactive(host, RETENTION)
    _inactive(host, PREVIOUS_RETENTION)
    _host_guard(host)
    return _record(host, 'retention-install', dict(status='retention-installed-disabled', retentionDays=30,
                    viewingHistoryRetentionDays=90, cleanupTriggered=False, rolloutReady=False))


@closed
def enable_retention(host, entry):
    """Only after successful API+agent+web verification and admission opening."""
    _host_guard(host, 'finish')
    _verify_old_retention(host)
    _own_files(host, entry)
    _inactive(host, PREVIOUS_RETENTION)
    _inactive(host, RETENTION)
    verify_artifacts(host, 'after', True)
    call_guard(host.retention_handoff_guard)
    _claim(host, 'retention-enable')
    _inactive(host, PREVIOUS_RETENTION)
    _host_guard(host, 'finish')
    host.systemctl('enable', '--now', RETENTION + '.timer')
    _inactive(host, PREVIOUS_RETENTION)
    _own_files(host, entry)
    timer = _unit(host, RETENTION, 'timer')
    require(timer['UnitFileState'] == 'enabled' and timer['ActiveState'] == 'active', 'REVIEW11_RETENTION_NOT_ACTIVE')
    _host_guard(host, 'finish')
    return _record(host, 'retention-enable', dict(status='retention-owner-review11', retentionDays=30,
                    viewingHistoryRetentionDays=90, immediatePruneRequested=False, rolloutReady=False))


@closed
def restore_retention(host, entry, fresh_recovery_guard):
    """Explicit recovery only; caller already stopped new timer AND service."""
    require(callable(fresh_recovery_guard), 'REVIEW11_FRESH_RECOVERY_REQUIRED')
    call_guard(fresh_recovery_guard)
    _host_guard(host, 'finish')
    _new_retention_quiet(host, entry)
    _verify_old_retention(host)
    _inactive(host, PREVIOUS_RETENTION)
    verify_artifacts(host, 'before', True)
    _claim(host, 'retention-restore')
    call_guard(fresh_recovery_guard)
    _new_retention_quiet(host, entry)
    host.systemctl('enable', '--now', PREVIOUS_RETENTION + '.timer')
    _new_retention_quiet(host, entry)
    timer = _unit(host, PREVIOUS_RETENTION, 'timer')
    require(timer['UnitFileState'] == 'enabled' and timer['ActiveState'] == 'active')
    _host_guard(host, 'finish')
    return _record(host, 'retention-restore', dict(status='retention-owner-review10', automaticRetry=False))


RETENTION_SQL = b"""BEGIN;
SET LOCAL statement_timeout='45s';
SET LOCAL lock_timeout='3s';
SET LOCAL idle_in_transaction_session_timeout='50s';
SET LOCAL search_path=pg_catalog,public;
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' OR
 (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622' OR
 (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 THEN RAISE EXCEPTION 'REVIEW11_RETENTION_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('content-recommendations-prune-v1',0));
END$$;
WITH expired AS (DELETE FROM public.content_recommendation_sessions WHERE created_at<now()-interval '30 days' RETURNING 1),
viewed AS (DELETE FROM public.viewing_history WHERE viewed_at<now()-interval '90 days' RETURNING 1)
SELECT json_build_object('pruned',(SELECT count(*) FROM expired),'viewingHistoryPruned',(SELECT count(*) FROM viewed));
COMMIT;
"""


@closed
def daily_run(host, entry):
    """Standalone daily branch: own deployment lock, current R11 binding, fixed SQL.

    No cutover window or old-live preflight, and no retry on an ambiguous COMMIT.
    The service manager's Restart=no preserves that property. A later daily
    schedule is a new maintenance transaction, not continuation of a switch.
    """
    call_guard(host.lease)
    call_guard(host.daily_completion_guard)
    _verify_old_retention(host)
    _own_files(host, entry)
    _inactive(host, PREVIOUS_RETENTION)
    timer = _unit(host, RETENTION, 'timer')
    require(timer['UnitFileState'] == 'enabled' and timer['ActiveState'] == 'active')
    require(host.selected() == 'after' and host.health.verify_ready('after', True) is True,
            'REVIEW11_RETENTION_NOT_CURRENT')
    call_guard(host.daily_catalog_guard)
    before = host.reader.read()
    require(before['runtimeTemplateSha256'] == PINS['after']['templateSha256'])
    bound = host.db.binding(before)
    call_guard(host.lease)
    raw = host.C.docker(['exec', '-i', '--user', 'postgres', bound[0], 'psql', '-X', '--no-password',
        '-h', '/var/run/postgresql', '-p', '5432', '-U', 'postgres', '-d', 'ido_mobile_candidate_' + ID,
        '-qAt', '-v', 'ON_ERROR_STOP=1'], RETENTION_SQL, timeout=60, limit=65536)
    require(type(raw) is bytes and 0 < len(raw) <= 65536)
    result = decode(raw)
    require(type(result) is dict and set(result) == {'pruned', 'viewingHistoryPruned'}
            and all(type(v) is int and v >= 0 for v in result.values()), 'REVIEW11_RETENTION_RESULT')
    call_guard(host.lease)
    require(host.reader.read() == before and host.db.binding(before) == bound, 'REVIEW11_RETENTION_BINDING_CHANGED')
    _inactive(host, PREVIOUS_RETENTION)
    call_guard(host.daily_completion_guard)
    return dict(status='creation-review11-retention-complete', retentionDays=30,
                viewingHistoryRetentionDays=90, **result, rolloutReady=False)


if __name__ == '__main__':
    raise SystemExit('REVIEW11_RUNTIME_COMPONENT_LIBRARY_ONLY')
