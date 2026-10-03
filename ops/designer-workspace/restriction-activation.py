"""Activate only the two observed images, using pinned previous rollout machinery."""
import hashlib
import json
import types
from pathlib import Path

BUILD_ROOT = Path('/srv/ido-mobile-candidate-v1/restriction-images-20261003-v1')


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
    expected = module(PROOFS, 'restriction_expected_proofs').EXPECTED[role]
    require(canonical(proof) == canonical(expected) and proof['sourceCommit'] == derive.IMAGE_SOURCES[role],
            'RESTRICTION_IMAGE_PROOF_CHANGED')
    return proof


PROOFS = None  # Bound to committed expected proof fields by the assembler.


def read_images(parts, common, derive):
    inventory = json.loads(parts['image-inputs.json'])
    ready = json.loads(common.read(BUILD_ROOT / 'images-ready.json'))
    require(canonical(ready) == canonical({
        'status': 'restriction-images-ready-not-deployed', 'images': derive.IMAGES,
        'sourceCommit': derive.SOURCE, 'buildRoot': str(BUILD_ROOT),
        'runtimeManifest': derive.PARENT, 'serverImageBuilds': 2,
        'outputReviewSchemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'runtimeSwitched': False, 'schemaInstalled': False, 'outputReviewEnabled': False,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}),
        'RESTRICTION_BUILD_RECEIPT_CHANGED')
    for name, pin in inventory.items():
        raw = common.read(BUILD_ROOT / 'source' / name)
        require(canonical({'bytes': len(raw), 'sha256': sha(raw)}) == canonical(pin), 'RESTRICTION_BUILD_INPUT_CHANGED')
    for role, image in derive.IMAGES.items():
        require(common.read(BUILD_ROOT / (role + '-build.iid')).decode().strip() == image,
                'RESTRICTION_IMAGE_ID_CHANGED')
        value = json.loads(common.read(BUILD_ROOT / (role + '-build-receipt.json')))
        proof = value.get('verification', {})
        verify_proof(derive, role, proof)
        require(canonical(value) == canonical({'status': 'workspace-image-built-not-deployed', 'role': role,
            'image': image, 'parentImage': derive.OLD_IMAGES[role], 'sourceCommit': derive.SOURCE,
            'verification': proof, 'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0,
            'runtimeSwitched': False}), 'RESTRICTION_ROLE_RECEIPT_CHANGED')
    return derive.IMAGES['api']


def controller(parts, common):
    derive = module(parts['runtime/derive-runtime.py'], 'restriction_derivation')
    maintenance = parts['output-review-maintenance.py']
    maintenance_sha = sha(maintenance)

    def make_control(_parts, image):
        require(image == derive.IMAGES['api'], 'RESTRICTION_CONTROL_IMAGE')
        control = module(parts['control.py'], 'restriction_control')
        control.unpack = lambda: {k.removeprefix('runtime/'): v for k, v in parts.items()
                                 if k.startswith('runtime/')}
        original_module = control.module

        def load(name, raw, path):
            workspace = original_module(name, raw, path)
            if path.name != 'rollout-switch.py':
                return workspace
            adapter = module(parts['restriction-rollout.py'], 'restriction_rollout')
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
    trust = module(parts['trust.py'], 'restriction_trust')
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
        'additiveSchema': True, 'updatedRoles': ['api', 'agent'],
        'schemaActivation': 'after-closed-idle-backup-before-service-stop',
        'maintenanceSha256': sha(maintenance), 'retainSchemaOnRollback': True,
        'automaticDatabaseRestore': False, 'historicalMigrationsRewritten': False,
        'historicalBackfill': False, 'databaseBackup': True,
        'newStarts': 1, 'recoveryStarts': 1, 'windowSeconds': 1800,
        'databaseIdentity': {'systemIdentifier': '7683155203019587622', 'databaseOid': '16384'},
        'mobileBuilds': 0, 'paidCalls': 0}
    require(canonical(plan) == canonical(expected),
            'RESTRICTION_SCOPE_CHANGED')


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
            'RESTRICTION_POSTCHECK_ADMISSION')
        require(canonical(json.loads(common.read(folder / 'complete.json', mode=0o400))) == canonical(complete),
                'RESTRICTION_POSTCHECK_COMPLETE')
        require(canonical(json.loads(common.read(folder / 'intent.json', mode=0o400))['scope']) == canonical(plan),
                'RESTRICTION_POSTCHECK_SCOPE')
        require(sha(common.read(Path(derive.AFTER) / 'ai-deployment-manifest.json')) == plan['afterManifest']
            and sha(common.read(Path(derive.AFTER) / 'runtime/linux-runtime-template.json')) == plan['afterTemplate'],
            'RESTRICTION_POSTCHECK_MANIFEST')
        values = {}
        for role, image in derive.IMAGES.items():
            value = common.inspect('container', 'ido-mobile-candidate-v1-' + derive.ID + '-' + role)
            labels = value['Config']['Labels']
            require(value['Image'] == image and value['State']['Running'] is True
                and value['State']['OOMKilled'] is False
                and labels.get('io.ido.mobile-candidate-deployment') == derive.ID
                and labels.get('io.ido.mobile-candidate-role') == role,
                'RESTRICTION_POSTCHECK_RUNTIME')
            target = '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'
            source = 'api-start.mjs' if role == 'api' else 'agent-start.py'
            require(any(m['Destination'] == target and m['Source'] ==
                str(Path(derive.AFTER) / 'release' / derive.ID / source) for m in value['Mounts']),
                'RESTRICTION_POSTCHECK_MOUNT')
            if role == 'api':
                env = value['Config']['Env']
                require([s for s in env if s.startswith(derive.FLAG + '=')] == [derive.FLAG + '=true']
                    and [s for s in env if s.startswith('AGENT_APP_POLICIES=')] ==
                    ['AGENT_APP_POLICIES=' + expected_policies], 'RESTRICTION_POSTCHECK_ENABLEMENT')
            values[role] = (value['Id'], value['State']['StartedAt'], value['RestartCount'])
        return values

    before = snapshot()
    raw = common.command(['/usr/bin/python3', '-I', '-B', '-c',
        parts['output-review-maintenance.py'].decode(), 'check'], timeout=150, limit=4096)
    proof = json.loads(raw)
    require(canonical(proof) == canonical({'status': 'output-review-schema-verified',
        'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'alreadyPresent': True,
        'preservedSchemasVerified': True, 'maintenanceContainerRemoved': True,
        'historicalMigrationsRewritten': False, 'runtimeSwitched': False,
        'paidCalls': 0, 'mobileBuilds': 0}), 'RESTRICTION_POSTCHECK_SCHEMA')
    require(snapshot() == before, 'RESTRICTION_POSTCHECK_RUNTIME_CHANGED')
    return {'status': 'restriction-live-readonly-verified', 'outputReviewEnabled': True,
        'preservedSchemasVerified': True, 'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}


def run(parts):
    global PROOFS
    PROOFS = parts['expected-proofs.py']
    common = module(parts['common.py'], 'restriction_common')
    common.target()
    control, trust, derive = controller(parts, common)
    trust.verify_trust(common)
    read_images(parts, common, derive)
    for path in (Path(derive.AFTER), trust.PRIVATE / derive.OPERATION):
        require(not path.exists() and not path.is_symlink(), 'RESTRICTION_ALREADY_ATTEMPTED')
    staged = control.run('stage', None)
    print(json.dumps(staged, sort_keys=True), flush=True)
    checked = control.run('check', None)
    require(all(checked.get(k) is True for k in
        ('restartTlsVerified', 'cachedImagesVerified', 'preservedSchemasVerified')),
        'RESTRICTION_PREFLIGHT_INCOMPLETE')
    plan = checked['scope']
    validate_plan(plan, derive, trust, staged, parts['output-review-maintenance.py'])
    print(json.dumps(checked, sort_keys=True), flush=True)
    result = control.run('apply', sha(canonical(plan)))
    print(json.dumps(result, sort_keys=True), flush=True)
    require(canonical(result) == canonical({
        'status': 'restriction-live', 'outputReviewEnabled': True,
        'savedWorkRetentionEnabled': True, 'admissionOpen': True,
        'schemaChecksum': derive.OUTPUT_REVIEW_SCHEMA, 'images': derive.IMAGES,
        'automaticDatabaseRestore': False, 'paidCalls': 0, 'mobileBuilds': 0,
        'deviceAccepted': False}), 'RESTRICTION_NOT_LIVE_PRESERVE_RECEIPTS')
    postcheck = verify_live(parts, common, trust, derive, plan)
    return {**result, 'status': 'restriction-simplification-live',
        'operation': derive.OPERATION, 'sourceCommit': derive.SOURCE,
        'runtimeManifest': plan['afterManifest'], 'policyVersion': '2026-10-03-v7',
        'postcheck': postcheck, 'serverImageBuilds': 0, 'paidCalls': 0, 'mobileBuilds': 0,
        'historicalTasksRecovered': 0, 'deviceAccepted': False}
