"""Activate only the two observed images, using pinned previous rollout machinery."""
import functools
import hashlib
import json
import re
import types
from pathlib import Path

BUILD_ROOT = Path('/srv/ido-mobile-candidate-v1/creation-repair-images-20261004-v1')


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed owned modules
    return value


def verify_proof(derive, role, proof):
    expected = module(PROOFS, 'creation_repair_expected_proofs').EXPECTED[role]
    require(canonical(proof) == canonical(expected) and proof['sourceCommit'] == derive.IMAGE_SOURCES[role],
            'CREATION_REPAIR_IMAGE_PROOF_CHANGED')
    return proof


PROOFS = None  # Bound to committed expected proof fields by the assembler.


def read_images(parts, common, derive):
    inventory = json.loads(parts['image-inputs.json'])
    ready = json.loads(common.read(BUILD_ROOT / 'images-ready.json'))
    require(canonical(ready) == canonical({
        'status': 'creation-repair-images-ready-not-deployed', 'images': derive.IMAGES,
        'sourceCommit': derive.SOURCE, 'buildRoot': str(BUILD_ROOT),
        'runtimeManifest': derive.PARENT, 'serverImageBuilds': 2,
        'outputReviewSchemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'runtimeSwitched': False, 'schemaInstalled': False, 'configurationUnchanged': True,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}),
        'CREATION_REPAIR_BUILD_RECEIPT_CHANGED')
    for name, pin in inventory.items():
        raw = common.read(BUILD_ROOT / 'source' / name)
        require(canonical({'bytes': len(raw), 'sha256': sha(raw)}) == canonical(pin), 'CREATION_REPAIR_BUILD_INPUT_CHANGED')
    for role, image in derive.IMAGES.items():
        require(common.read(BUILD_ROOT / (role + '-build.iid')).decode().strip() == image,
                'CREATION_REPAIR_IMAGE_ID_CHANGED')
        value = json.loads(common.read(BUILD_ROOT / (role + '-build-receipt.json')))
        proof = value.get('verification', {})
        verify_proof(derive, role, proof)
        require(canonical(value) == canonical({'status': 'workspace-image-built-not-deployed', 'role': role,
            'image': image, 'parentImage': derive.OLD_IMAGES[role], 'sourceCommit': derive.SOURCE,
            'verification': proof, 'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0,
            'runtimeSwitched': False}), 'CREATION_REPAIR_ROLE_RECEIPT_CHANGED')
    return derive.IMAGES['api']


def controller(parts, common):
    derive = module(parts['runtime/derive-runtime.py'], 'creation_repair_derivation')
    maintenance = parts['creation-repair-maintenance.py']
    maintenance_sha = sha(maintenance)

    def make_control(_parts, image):
        require(image == derive.IMAGES['api'], 'CREATION_REPAIR_CONTROL_IMAGE')
        control = module(parts['control.py'], 'creation_repair_control')
        control.unpack = lambda: {k.removeprefix('runtime/'): v for k, v in parts.items()
                                 if k.startswith('runtime/')}
        original_module = control.module

        def load(name, raw, path):
            workspace = original_module(name, raw, path)
            if path.name != 'rollout-switch.py':
                return workspace
            adapter = module(parts['creation-repair-rollout.py'], 'creation_repair_rollout')
            facade = types.SimpleNamespace()

            def configure_flow(flow):
                workspace.configure(flow)
                adapter.configure(workspace, maintenance, maintenance_sha)
                flow.scope = facade.scope
                facade.FLOW = flow

            facade.configure = configure_flow
            facade.scope = lambda *args: adapter.scope(*args)
            facade.host_class = adapter.host_class
            return facade

        control.module = load
        control.verify_image_proof = verify_proof
        return control

    previous = types.SimpleNamespace(control=make_control, IMAGES=derive.OLD_IMAGES,
        read_image=lambda values: read_images(values, common, derive))
    trust = module(parts['trust.py'], 'creation_repair_trust')
    trust.API, trust.OPERATION = derive.IMAGES['api'], derive.OPERATION
    control = trust.controller(previous, parts)
    trust.bind_pin(control)
    return control, trust, derive


def validate_plan(plan, derive, trust, staged, maintenance):
    expected = {
        'operation': derive.OPERATION, 'beforeManifest': derive.PARENT,
        'beforeTemplate': derive.OLD_TEMPLATE, 'afterManifest': staged['manifest'],
        'afterTemplate': staged['template'], 'sourceCommit': derive.SOURCE,
        'images': derive.IMAGES, 'beforeImages': derive.OLD_IMAGES,
        'imageSources': derive.IMAGE_SOURCES, 'authorityPin': trust.PIN,
        'tlsStageReceipt': trust.STAGE_SHA,
        'tlsRecoveryReceipt': sha(canonical(trust.RECOVERY) + b'\n'),
        'reuseBuiltImages': True, 'templateProbe': 'anonymous-recommended-read-before-reopen',
        'startupTls': 'both-runtime-readers-before-stop',
        'startupTlsReserveSeconds': 1800, 'schema': 'output_review',
        'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'workspaceSchemaChecksum': derive.SCHEMA,
        'generationSchemaChecksum': derive.GENERATION_SCHEMA,
        'savedWorkSchemaChecksum': derive.SAVED_WORK_SCHEMA, 'savedWorkRetentionEnabled': True,
        'additiveSchema': False, 'schemaChanged': False, 'outputReviewEnabled': True, 'updatedRoles': ['api', 'agent'],
        'schemaActivation': 'none',
        'maintenanceSha256': sha(maintenance), 'retainSchemaOnRollback': True,
        'automaticDatabaseRestore': False, 'historicalMigrationsRewritten': False,
        'historicalBackfill': False, 'databaseBackup': True,
        'newStarts': 1, 'recoveryStarts': 1, 'windowSeconds': 1800,
        'databaseIdentity': {'systemIdentifier': '7683155203019587622', 'databaseOid': '16384'},
        'mobileBuilds': 0, 'paidCalls': 0}
    require(canonical(plan) == canonical(expected),
            'CREATION_REPAIR_SCOPE_CHANGED')


def verify_live(parts, common, trust, derive, plan):
    folder = trust.PRIVATE / derive.OPERATION
    schema = {'present': True, 'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
              'preservedSchemasVerified': True, 'automaticDatabaseRestore': False}
    complete = {'runtime': 'after', 'manifestSha256': plan['afterManifest'],
        'servicesHealthy': True, 'admissionOpen': True, 'schema': schema,
        'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}
    template = json.loads(common.read(Path(derive.AFTER) / 'runtime/linux-runtime-template.json'))
    expected_policies = template['compose']['services']['api']['environment']['AGENT_APP_POLICIES']

    def snapshot():
        trust.verify_trust(common)
        require(common.read(Path(derive.AFTER) / 'admission/open.json', mode=0o444) ==
            canonical({'executionId': derive.ID, 'format': 'ido-ai-admission-v1', 'open': True}) + b'\n',
            'CREATION_REPAIR_POSTCHECK_ADMISSION')
        require(canonical(json.loads(common.read(folder / 'complete.json', mode=0o400))) == canonical(complete),
                'CREATION_REPAIR_POSTCHECK_COMPLETE')
        require(canonical(json.loads(common.read(folder / 'intent.json', mode=0o400))['scope']) == canonical(plan),
                'CREATION_REPAIR_POSTCHECK_SCOPE')
        require(sha(common.read(Path(derive.AFTER) / 'ai-deployment-manifest.json')) == plan['afterManifest']
            and sha(common.read(Path(derive.AFTER) / 'runtime/linux-runtime-template.json')) == plan['afterTemplate'],
            'CREATION_REPAIR_POSTCHECK_MANIFEST')
        values = {}
        for role, image in derive.IMAGES.items():
            value = common.inspect('container', 'ido-mobile-candidate-v1-' + derive.ID + '-' + role)
            labels = value['Config']['Labels']
            require(value['Image'] == image and value['State']['Running'] is True
                and value['State']['OOMKilled'] is False
                and labels.get('io.ido.mobile-candidate-deployment') == derive.ID
                and labels.get('io.ido.mobile-candidate-role') == role,
                'CREATION_REPAIR_POSTCHECK_RUNTIME')
            target = '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'
            source = 'api-start.mjs' if role == 'api' else 'agent-start.py'
            require(any(m['Destination'] == target and m['Source'] ==
                str(Path(derive.AFTER) / 'release' / derive.ID / source) for m in value['Mounts']),
                'CREATION_REPAIR_POSTCHECK_MOUNT')
            if role == 'api':
                env = value['Config']['Env']
                require([s for s in env if s.startswith(derive.FLAG + '=')] == [derive.FLAG + '=true']
                    and [s for s in env if s.startswith('AGENT_APP_POLICIES=')] ==
                    ['AGENT_APP_POLICIES=' + expected_policies], 'CREATION_REPAIR_POSTCHECK_ENABLEMENT')
            values[role] = (value['Id'], value['State']['StartedAt'], value['RestartCount'])
        return values

    before = snapshot()
    raw = common.command(['/usr/bin/python3', '-I', '-B', '-c',
        parts['creation-repair-maintenance.py'].decode(), 'check'], timeout=150, limit=4096)
    proof = json.loads(raw)
    require(canonical(proof) == canonical({'status': 'output-review-schema-verified',
        'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'alreadyPresent': True,
        'preservedSchemasVerified': True, 'maintenanceContainerRemoved': True,
        'historicalMigrationsRewritten': False, 'runtimeSwitched': False,
        'paidCalls': 0, 'mobileBuilds': 0}), 'CREATION_REPAIR_POSTCHECK_SCHEMA')
    require(snapshot() == before, 'CREATION_REPAIR_POSTCHECK_RUNTIME_CHANGED')
    return {'status': 'creation-repair-live-readonly-verified', 'outputReviewEnabled': True,
        'savedWorkRetentionEnabled': True, 'schemaChanged': False,
        'preservedSchemasVerified': True, 'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}



TRACE = None
TRACING = None
APPLY_ATTEMPTED = False
PHASES = {
    '__init__': 'host-init', 'check': 'check', 'verify_delivery': 'verify-delivery',
    'verify_release_inputs': 'public-release-inputs', 'live_database': 'live-database',
    'live_review': 'live-review', 'theme_health': 'health',
    'output_review_operation': 'output-review-check', 'verify_startup_tls': 'startup-tls',
    'close': 'close',
}
PUBLIC_CODES = frozenset((
    'CREATION_REPAIR_IMAGE_PROOF_CHANGED', 'CREATION_REPAIR_BUILD_RECEIPT_CHANGED',
    'CREATION_REPAIR_BUILD_INPUT_CHANGED', 'CREATION_REPAIR_IMAGE_ID_CHANGED',
    'CREATION_REPAIR_ROLE_RECEIPT_CHANGED', 'CREATION_REPAIR_CONTROL_IMAGE',
    'CREATION_REPAIR_SCOPE_CHANGED', 'CREATION_REPAIR_POSTCHECK_ADMISSION',
    'CREATION_REPAIR_POSTCHECK_COMPLETE', 'CREATION_REPAIR_POSTCHECK_SCOPE',
    'CREATION_REPAIR_POSTCHECK_MANIFEST', 'CREATION_REPAIR_POSTCHECK_RUNTIME',
    'CREATION_REPAIR_POSTCHECK_MOUNT', 'CREATION_REPAIR_POSTCHECK_ENABLEMENT',
    'CREATION_REPAIR_POSTCHECK_SCHEMA', 'CREATION_REPAIR_POSTCHECK_RUNTIME_CHANGED',
    'CREATION_REPAIR_ALREADY_ATTEMPTED', 'CREATION_REPAIR_PREFLIGHT_INCOMPLETE',
    'CREATION_REPAIR_NOT_LIVE_PRESERVE_RECEIPTS', 'CREATION_REPAIR_STAGE_RECEIPT',
    'CREATION_REPAIR_INTERRUPTED', 'CREATION_REPAIR_SWITCH_REFUSED',
    'CREATION_REPAIR_FLOW_BINDING', 'CREATION_REPAIR_MAINTENANCE_SOURCE',
    'CREATION_REPAIR_DELIVERY_BINDING', 'CREATION_REPAIR_RUNTIME_DIGEST',
    'CREATION_REPAIR_DATABASE_BINDING', 'CREATION_REPAIR_WORKSPACE_REQUIRED',
    'CREATION_REPAIR_SCHEMA_REQUIRED', 'CREATION_REPAIR_ADMISSION_OPEN',
    'CREATION_REPAIR_OPERATION_INVALID', 'CREATION_REPAIR_MAINTENANCE_PROOF',
    'CREATION_REPAIR_RUNTIME_CHANGED', 'CREATION_REPAIR_SWITCH_RESULT',
    'BACKUP_MODULE_REQUIRED', 'PARENT_MANIFEST_CHANGED', 'PARENT_FILE_CHANGED',
    'OUTPUT_REVIEW_PREVIOUS_FLAG_CHANGED', 'UNDELIVERED_POLICY_CHANGED',
    'LAUNCHER_BYTES_CHANGED', 'UNEXPECTED_RUNTIME_CHANGE',
))


def emit(value):
    print(json.dumps(value, sort_keys=True), flush=True)


def failure(error):
    """Return only fixed codes and phase metadata, never exception text."""
    if TRACING is None:
        code = 'CREATION_REPAIR_ACTIVATION_FAILED'
    else:
        code = TRACING.safe_code(error)
        if code == 'DIAGNOSTIC_FAILED':
            code = 'CREATION_REPAIR_ACTIVATION_FAILED'
    return {'status': 'creation-repair-activation-not-completed', 'code': code,
        'failedPhase': TRACE.failed_phase or 'initialization' if TRACE else 'initialization',
        'applyAttempted': APPLY_ATTEMPTED, 'automaticRetry': False, 'preserveEvidence': True}


def make_trace(parts):
    global TRACING, TRACE
    TRACING = module(parts['trace.py'], 'creation_repair_trace')
    TRACING.PHASES |= frozenset(('target', 'controller', 'trust', 'read-images', 'unused-operation',
                               'stage', 'scope', 'apply', 'postcheck'))
    TRACING.SAFE_CODES |= PUBLIC_CODES

    def report(event):
        emit({**event, 'status': 'creation-repair-command-failed'})

    TRACE = TRACING.Trace(parts['creation-repair-maintenance.py'], report)
    return TRACE


def instrument(control, trace):
    """Observe the same legacy methods; do not authorize or replace their result."""
    original_module = control.module

    def traced(function, phase):
        @functools.wraps(function)
        def call(*args, **kwargs):
            with trace.phase(phase):
                return function(*args, **kwargs)
        return call

    def load(name, raw, path):
        value = original_module(name, raw, path)
        if path.name == 'maintenance-host-entry.py':
            value.context = traced(value.context, 'host-context')
        if path.name == 'rollout-switch.py':
            original_class = value.host_class

            def host_class(*args, **kwargs):
                parent = original_class(*args, **kwargs)
                methods = {key: traced(getattr(parent, key), phase)
                           for key, phase in PHASES.items() if hasattr(parent, key)}
                return type('CreationRepairTraceHost', (parent,), methods)
            value.host_class = host_class
        return value

    control.module = load


def run(parts):
    global PROOFS, APPLY_ATTEMPTED, TRACE, TRACING
    APPLY_ATTEMPTED, TRACE, TRACING = False, None, None
    PROOFS = parts['expected-proofs.py']
    trace = make_trace(parts)
    with trace.capture():
        with trace.phase('target'):
            common = module(parts['common.py'], 'creation_repair_common')
            common.target()
        with trace.phase('controller'):
            control, trust, derive = controller(parts, common)
            instrument(control, trace)
        with trace.phase('trust'):
            trust.verify_trust(common)
        with trace.phase('read-images'):
            read_images(parts, common, derive)
        with trace.phase('unused-operation'):
            for path in (Path(derive.AFTER), trust.PRIVATE / derive.OPERATION):
                require(not path.exists() and not path.is_symlink(), 'CREATION_REPAIR_ALREADY_ATTEMPTED')
        with trace.phase('stage'):
            staged = control.run('stage', None)
            require(type(staged) is dict and all(type(staged.get(k)) is str
                and re.fullmatch('[a-f0-9]{64}', staged[k]) is not None for k in ('manifest', 'template')),
                'CREATION_REPAIR_STAGE_RECEIPT')
            require(canonical(staged) == canonical({
                'status': 'workspace-staged-not-active', 'images': derive.IMAGES,
                'manifest': staged['manifest'], 'template': staged['template'],
                'databaseWrites': 0, 'mobileBuilds': 0, 'paidCalls': 0}), 'CREATION_REPAIR_STAGE_RECEIPT')
            emit(staged)
        with trace.phase('check'):
            checked = control.run('check', None)
            require(type(checked) is dict and checked.get('status') == 'creation-repair-preflight-passed'
                and all(checked.get(k) is True for k in
                    ('restartTlsVerified', 'cachedImagesVerified', 'preservedSchemasVerified', 'schemaPresent')),
                'CREATION_REPAIR_PREFLIGHT_INCOMPLETE')
        with trace.phase('scope'):
            plan = checked['scope']
            validate_plan(plan, derive, trust, staged, parts['creation-repair-maintenance.py'])
            emit({'status': 'creation-repair-preflight-passed', 'scope': plan,
                  'scopeSha256': sha(canonical(plan)), 'schemaPresent': True,
                  'restartTlsVerified': True, 'cachedImagesVerified': True,
                  'preservedSchemasVerified': True})
        with trace.phase('apply'):
            APPLY_ATTEMPTED = True
            result = control.run('apply', sha(canonical(plan)))
            require(canonical(result) == canonical({
                'status': 'creation-repair-live', 'outputReviewEnabled': True,
                'savedWorkRetentionEnabled': True, 'schemaChanged': False, 'admissionOpen': True,
                'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
                'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0,
                'deviceAccepted': False}), 'CREATION_REPAIR_NOT_LIVE_PRESERVE_RECEIPTS')
            emit(result)
        with trace.phase('postcheck'):
            postcheck = verify_live(parts, common, trust, derive, plan)
        return {**result, 'status': 'creation-repair-live',
            'operation': derive.OPERATION, 'sourceCommit': derive.SOURCE,
            'runtimeManifest': plan['afterManifest'], 'policyVersion': '2026-10-03-v7',
            'postcheck': postcheck, 'serverImageBuilds': 0, 'paidCalls': 0, 'mobileBuilds': 0,
            'historicalTasksRecovered': 0, 'deviceAccepted': False}
