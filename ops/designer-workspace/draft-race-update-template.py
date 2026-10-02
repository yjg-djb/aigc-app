"""One-file draft-race successor of the confirmed-work runtime and renewed TLS."""
import base64
import hashlib
import json
import re
import signal
import types
import zlib
from pathlib import Path

SEALED = None
PARENT_OPERATION = 'workspace-confirmed-resume-20261002-v1'


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii')


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed committed sources
    return value


def unpack():
    parts = {}
    for name, item in SEALED.items():
        raw = zlib.decompress(base64.b64decode(item['data']))
        require(sha(raw) == item['sha256'], 'SEALED_SOURCE_CHANGED')
        parts[name] = raw
    return parts


def parent_receipt(update):
    return {'runtime': 'after', 'manifestSha256': update.MANIFEST, 'servicesHealthy': True,
            'admissionOpen': True, 'schema': {'present': True, 'automaticDatabaseRestore': False},
            'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}


def verify_parent(common, update):
    path = Path('/var/lib/ido-ai-deployment-' + update.ID) / PARENT_OPERATION / 'complete.json'
    require(common.read(path, mode=0o400) == canonical(parent_receipt(update)), 'PARENT_DELIVERY_INCOMPLETE')
    require(sha(common.read(Path(update.BEFORE) / 'ai-deployment-manifest.json')) == update.MANIFEST,
            'PARENT_RUNTIME_CHANGED')


def inputs(parts):
    update = module(parts['update.py'], 'race_update')
    common = module(parts['common.py'], 'race_common')
    return update, common


def controller(update, parts, image):
    # Reuse the exercised TLS adapters and UID worker bindings. No consumed
    # resume/all operation is executed; the new switch has its own receipt dir.
    trust = module(parts['trust.py'], 'race_trust')
    trust.API, trust.OPERATION = image, update.OPERATION
    original_trust = trust.verify_trust
    def verify(common):
        receipt = original_trust(common)
        verify_parent(common, update)
        return receipt
    trust.verify_trust = verify
    control = trust.controller(update, parts)
    trust.bind_pin(control)  # stage's real service-UID validator also needs the renewed authority.
    return control, trust


def validate_plan(plan, update, trust, image, staged):
    require(plan == {**plan, 'operation': update.OPERATION, 'beforeManifest': update.MANIFEST,
        'afterManifest': staged['manifest'], 'afterTemplate': staged['template'], 'sourceCommit': update.SOURCE,
        'images': {**update.IMAGES, 'api': image}, 'authorityPin': trust.PIN,
        'tlsStageReceipt': trust.STAGE_SHA, 'tlsRecoveryReceipt': sha(canonical(trust.RECOVERY) + b'\n'),
        'reuseBuiltImages': True, 'startupTls': 'both-runtime-readers-before-stop',
        'startupTlsReserveSeconds': 1800, 'schemaChanged': False, 'additiveSchema': False,
        'updatedRoles': ['api'], 'databaseBackup': True, 'automaticDatabaseRestore': False,
        'newStarts': 1, 'recoveryStarts': 1, 'windowSeconds': 1800, 'mobileBuilds': 0, 'paidCalls': 0},
        'DRAFT_RACE_SCOPE_CHANGED')


def run(parts):
    update, common = inputs(parts)
    common.target()
    trust = module(parts['trust.py'], 'race_prebuild_trust')
    trust.verify_trust(common)
    verify_parent(common, update)
    # Fail before building if any attempt of this fixed delivery already exists.
    for path in (update.BUILD_ROOT, Path(update.AFTER),
                 trust.PRIVATE / update.OPERATION):
        require(not path.exists() and not path.is_symlink(), 'DRAFT_RACE_ALREADY_ATTEMPTED')
    image = update.build(parts)
    control, trust = controller(update, parts, image)
    staged = control.run('stage', None)
    print(json.dumps(staged, sort_keys=True), flush=True)
    checked = control.run('check', None)
    require(checked['restartTlsVerified'] is True and checked['cachedImagesVerified'] is True,
            'DRAFT_RACE_PREFLIGHT_INCOMPLETE')
    validate_plan(checked['scope'], update, trust, image, staged)
    print(json.dumps(checked, sort_keys=True), flush=True)
    result = control.run('apply', sha(canonical(checked['scope'])))
    print(json.dumps(result, sort_keys=True), flush=True)
    require(result['status'] == 'workspace-live', 'DRAFT_RACE_NOT_LIVE_PRESERVE_RECEIPTS')
    return {**result, 'status': 'workspace-draft-race-live', 'sourceCommit': update.SOURCE,
            'operation': update.OPERATION, 'authorityPin': trust.PIN, 'runtimeManifest': staged['manifest'],
            'schemaChanged': False, 'serverImageBuilds': 1}


def main():
    try:
        def interrupted(_number, _frame):
            raise InterruptedError('DRAFT_RACE_INTERRUPTED')
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        print(json.dumps(run(unpack()), sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - redact host details, preserve fixed failure codes
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'workspace-draft-race-not-completed', 'code': code,
                          'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
