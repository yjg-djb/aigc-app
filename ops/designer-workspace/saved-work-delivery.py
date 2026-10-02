"""Bind saved-work sources and two-phase rollout to the exercised TLS controller."""
import json
import types
from pathlib import Path

GENERATION = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
WORKSPACE = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
SAVED = '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def verify_proof(role, source, proof, *, retained):
    require(role in ('api', 'agent') and proof.get('status') == 'offline-image-verified'
        and proof.get('role') == role and proof.get('sourceCommit') == source
        and proof.get('runtimeStarted') is False and proof.get('paidCalls') == 0,
        'SAVED_WORK_IMAGE_PROOF')
    require(proof.get('files') == ((523 if retained else 522) if role == 'api' else 143),
            'SAVED_WORK_IMAGE_FILE_COUNT')
    if role == 'api':
        require(proof.get('schemaChecksum') == GENERATION and proof.get('databaseWrites') == 0
            and proof.get('workspaceSchemaChecksum') == WORKSPACE
            and proof.get('workspaceOperatorVerified') is True, 'SAVED_WORK_BASE_SCHEMA_PROOF')
        if retained:
            require(proof.get('savedWorkSchemaChecksum') == SAVED
                and proof.get('savedWorkOperatorVerified') is True, 'SAVED_WORK_SCHEMA_PROOF')
    return proof


def configure(update, parts):
    original_builder, original_control = update.builder, update.control
    original_derive = update.configure_derive

    def builder(values):
        value = original_builder(values)
        def proof(role, image, source, new):
            require(role == 'api', 'SAVED_WORK_BUILD_ROLE')
            result = value.docker(['run', '--rm', '--pull=never', '--network=none', '--read-only',
                '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
                '--entrypoint', 'node', image, '/app/verify-api.mjs'])
            return verify_proof(role, source, json.loads(result.stdout), retained=new)
        value.proof = proof
        return value
    update.builder = builder

    def configure_derive(value, image):
        original_derive(value, image)
        derive = value.derive
        def run(read):
            files = derive(read)
            manifest = json.loads(files['ai-deployment-manifest.json'])
            manifest['workspaceDelivery'].update(
                schemaChanged=True, additiveSchema='saved_work', schemaChecksum=SAVED,
                workspaceSchemaChecksum=WORKSPACE, schemaActivation='after-compatible-api-ready',
                historicalBackfill=False)
            files['ai-deployment-manifest.json'] = value.canonical(manifest)
            return files
        value.derive = run
    update.configure_derive = configure_derive
    # The facade below configures the unmodified workspace module exactly once.
    update.configure_switch = lambda _value: None

    def control(values, image):
        value = original_control(values, image)
        original_module = value.module
        def load(name, raw, path):
            workspace = original_module(name, raw, path)
            if path.name != 'rollout-switch.py':
                return workspace
            saved = update.module(parts['saved-work-rollout.py'], 'saved_work_switch')
            facade = types.SimpleNamespace()
            def scope(*args):
                return {**saved.scope(*args), 'schemaChanged': True, 'additiveSchema': True,
                        'updatedRoles': ['api']}
            def configure_flow(flow):
                workspace.configure(flow)
                saved.configure(workspace, parts['saved-work-maintenance.py'])
                # TLS wraps facade.scope after loading. Preserve that outer scope
                # while saved.BASE_SCOPE keeps the original workspace scope.
                flow.scope = facade.scope
                facade.FLOW = flow
            facade.configure, facade.scope, facade.host_class = configure_flow, scope, saved.host_class
            return facade
        value.module = load
        def verify_image(derive, role, proof):
            return verify_proof(role, derive.IMAGE_SOURCES[role], proof, retained=role == 'api')
        value.verify_image_proof = verify_image
        return value
    update.control = control


def inputs(parts, module):
    update = module(parts['update.py'], 'saved_bound_update')
    configure(update, parts)
    return update, module(parts['common.py'], 'saved_common')


def controller(update, parts, image, module, verify_parent):
    trust = module(parts['trust.py'], 'saved_trust')
    trust.API, trust.OPERATION = image, update.OPERATION
    original = trust.verify_trust
    def verify(common):
        receipt = original(common)
        verify_parent(common, update)
        return receipt
    trust.verify_trust = verify
    control = trust.controller(update, parts)
    trust.bind_pin(control)
    return control, trust


def validate_plan(plan, update, trust, image, staged):
    require(plan == {**plan, 'operation': update.OPERATION, 'beforeManifest': update.MANIFEST,
        'afterManifest': staged['manifest'], 'afterTemplate': staged['template'],
        'sourceCommit': update.SOURCE, 'retentionSourceCommit': update.SOURCE,
        'images': {**update.IMAGES, 'api': image}, 'authorityPin': trust.PIN,
        'tlsStageReceipt': trust.STAGE_SHA,
        'tlsRecoveryReceipt': trust.sha(trust.canonical(trust.RECOVERY) + b'\n'),
        'schema': 'saved_work', 'schemaChecksum': SAVED, 'workspaceSchemaChecksum': WORKSPACE,
        'schemaChanged': True, 'additiveSchema': True, 'updatedRoles': ['api'],
        'schemaActivation': 'after-compatible-api-ready',
        'rollbackBeforeActivation': 'legacy-runtime-only-while-schema-absent',
        'rollbackAfterActivation': 'verify-compatible-runtime-or-stop-closed',
        'historicalBackfill': False, 'databaseBackup': True, 'automaticDatabaseRestore': False,
        'reuseBuiltImages': True, 'startupTls': 'both-runtime-readers-before-stop',
        'startupTlsReserveSeconds': 1800, 'newStarts': 1, 'recoveryStarts': 1,
        'windowSeconds': 1800, 'mobileBuilds': 0, 'paidCalls': 0}, 'SAVED_WORK_SCOPE_CHANGED')
    # Bind all seven source digests too, rather than trusting a correct file count.
    saved = update.module(update._saved_parts['saved-work-rollout.py'], 'saved_plan_pins')
    require(plan.get('retentionSources') == saved.PINS, 'SAVED_WORK_SCOPE_SOURCES')


def prepare(parts, module, verify_parent, mode):
    # This delivery deliberately has no apply/all/cleanup entry point. The
    # bucket audit has not returned; no unbound artifact may enable retention.
    require(mode in ('prepare', 'check'), 'SAVED_WORK_AUDIT_REQUIRED_BEFORE_ACTIVATION')
    update, common = inputs(parts, module)
    update._saved_parts = parts
    common.target()
    trust = module(parts['trust.py'], 'saved_preparation_trust')
    trust.verify_trust(common)
    verify_parent(common, update)
    if mode == 'prepare':
        for path in (update.BUILD_ROOT, Path(update.AFTER), trust.PRIVATE / update.OPERATION):
            require(not path.exists() and not path.is_symlink(), 'SAVED_WORK_ALREADY_PREPARED')
        image = update.build(parts)
    else:
        image = update.read_image(parts)
    control, trust = controller(update, parts, image, module, verify_parent)
    if mode == 'prepare':
        staged = control.run('stage', None)
        print(json.dumps(staged, sort_keys=True), flush=True)
    else:
        derive = control.module('derive', parts['runtime/derive-runtime.py'], Path('derive-runtime.py'))
        helper = module(parts['runtime/stage-support.py'], 'saved_stage_reader')
        expected = derive.derive(lambda n: helper.safe_read(Path(update.BEFORE) / n, protected=True))
        staged = {key: update.sha(expected[name]) for key, name in (
            ('manifest', 'ai-deployment-manifest.json'), ('template', 'runtime/linux-runtime-template.json'))}
    checked = control.run('check', None)
    require(all(checked.get(key) is True for key in
        ('restartTlsVerified', 'cachedImagesVerified', 'retentionSourcesVerified')),
        'SAVED_WORK_PREFLIGHT_INCOMPLETE')
    validate_plan(checked['scope'], update, trust, image, staged)
    return {**checked, 'status': 'saved-work-prepared-not-enabled',
            'apiImage': image, 'runtimeManifest': staged['manifest'], 'sourceCommit': update.SOURCE,
            'activationBlockedBy': 'pending-storage-audit-and-bound-activation-delivery',
            'servicesRestarted': 0, 'databaseWrites': 0, 'retentionEnabled': False,
            'historicalImagesRecovered': 0, 'mobileBuilds': 0, 'paidCalls': 0}
