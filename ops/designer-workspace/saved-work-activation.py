"""One fixed saved-work release, bound to reviewed human storage evidence.

The original preparation delivery stays unchanged. This entry composes its
verified image and two-phase switch, with evidence in the durable intent.
"""
import hashlib
import json
import math
import time
from datetime import datetime
from pathlib import Path

EVIDENCE_SHA = 'ee6a5f88e18550b0e21cb731fcfd03222b3e3cc02b793ae60ac8ad8efd938c92'
PARENT_SHA = 'bbd992211dccbd588a53b1e6c01446c1d3f739c6218b7e0abe14202e9bc4f714'
ID = '34bcd68236c945dcaa6c181b1d505867'
BUCKET = 'ido-ai-private-staging-34bcd682'
REGION = 'cn-shenzhen'
RESERVE = 1800


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode('ascii')


def evidence(raw, now=None):
    require(type(raw) is bytes and sha(raw) == EVIDENCE_SHA, 'SAVED_STORAGE_REVIEW_CHANGED')
    review = json.loads(raw)
    require(review['format'] == 'ido-saved-work-storage-review-v1'
        and review['deployment'] == ID and review['bucket'] == BUCKET and review['region'] == REGION
        and review['owner'] == '1124450751804435'
        and review['source'] == 'user-confirmed-oss-console-screenshot'
        and review['consoleRuleList'] == 'empty'
        and review['automaticLifecycleReadVerified'] is False
        and review['historicalBackfill'] is False
        and review['retentionPolicy'] == 'until-user-deletes',
        'SAVED_STORAGE_REVIEW_INVALID')
    start = datetime.fromisoformat(review['reviewedAt'].replace('Z', '+00:00')).timestamp()
    current = time.time() if now is None else now
    require(type(current) in (float, int) and math.isfinite(current)
        and start - 300 <= current <= start + review['validForSeconds'] - RESERVE,
        'SAVED_STORAGE_REVIEW_EXPIRED')
    return review


def bind_controller(control, raw):
    """Include the review in both consent scope and the flow's immutable intent."""
    original_module = control.module

    def load(name, source, path):
        result = original_module(name, source, path)
        if path.name != 'rollout-switch.py':
            return result
        configure, scope, host_class = result.configure, result.scope, result.host_class

        def bound_scope(*args):
            # Expiry is checked at entry/preflight/pre-stop, not while recovering.
            return {**scope(*args), 'storageEvidenceSha256': EVIDENCE_SHA,
                    'storageEvidence': json.loads(raw)}

        def configure_flow(flow):
            configure(flow)
            flow.scope = bound_scope

        def bound_host(*args):
            parent = host_class(*args)

            class Host(parent):
                def check(self):
                    evidence(raw)
                    checked = super().check()
                    evidence(raw)
                    checked['storageEvidenceBound'] = True
                    return checked

                def record(self, name, value):
                    if name == 'stop-claim':
                        # Recheck before the first stop, leaving time for recovery.
                        evidence(raw)
                    return super().record(name, value)

            return Host

        result.scope, result.configure, result.host_class = bound_scope, configure_flow, bound_host
        return result

    control.module = load
    return control


def verify_result(result, plan, saved_schema):
    require(result.get('status') in ('saved-work-live', 'saved-work-live-after-verification')
        and result.get('retentionEnabled') is True and result.get('admissionOpen') is True
        and result.get('schemaChecksum') == saved_schema
        and result.get('automaticDatabaseRestore') is False
        and result.get('historicalImagesRecovered') == 0,
        'SAVED_WORK_NOT_LIVE_PRESERVE_RECEIPTS')
    # The inherited lost-install-reply recovery result omits images and counters.
    # They are proven independently from the running service and complete receipt.
    if result['status'] == 'saved-work-live':
        require(result.get('images') == plan['images'] and result.get('paidCalls') == 0
            and result.get('mobileBuilds') == 0 and result.get('deviceAccepted') is False,
            'SAVED_WORK_LIVE_RESULT_CHANGED')


def verify_live(sealed, parts, update, common, trust, plan):
    """Independent read-only verification after apply releases its host lease."""
    saved = sealed.module(parts['saved-work-rollout.py'], 'saved_postcheck_sources')
    database = sealed.module(parts['runtime/rollout-database.py'], 'saved_postcheck_database')
    folder = trust.PRIVATE / update.OPERATION
    expected_complete = {'runtime': 'after', 'manifestSha256': plan['afterManifest'],
        'servicesHealthy': True, 'admissionOpen': True,
        'schema': {'present': True, 'automaticDatabaseRestore': False},
        'paidCalls': 0, 'mobileBuilds': 0, 'deviceAccepted': False}
    expected_retained = {'schemaChecksum': saved.SCHEMA, 'sourceCommit': update.SOURCE,
                        'historicalImagesRecovered': 0}

    def snapshot():
        require(common.read(Path(update.AFTER)/'admission/open.json', mode=0o444) ==
            canonical({'executionId': ID, 'format': 'ido-ai-admission-v1', 'open': True}) + b'\n',
            'SAVED_POSTCHECK_ADMISSION')
        require(json.loads(common.read(folder/'complete.json', mode=0o400)) == expected_complete,
                'SAVED_POSTCHECK_COMPLETE')
        require(json.loads(common.read(folder/'retention-verified.json', mode=0o400)) == expected_retained,
                'SAVED_POSTCHECK_RETENTION')
        intent = json.loads(common.read(folder/'intent.json', mode=0o400))
        require(intent['scope'] == plan, 'SAVED_POSTCHECK_SCOPE')
        require(sha(common.read(Path(update.AFTER)/'ai-deployment-manifest.json')) == plan['afterManifest'],
                'SAVED_POSTCHECK_MANIFEST')
        result = {}
        for role, image in plan['images'].items():
            value = common.inspect('container', 'ido-mobile-candidate-v1-' + ID + '-' + role)
            labels = value['Config']['Labels']
            require(value['Image'] == image and value['State']['Running'] is True
                and value['State']['OOMKilled'] is False
                and labels.get('io.ido.mobile-candidate-deployment') == ID
                and labels.get('io.ido.mobile-candidate-role') == role,
                'SAVED_POSTCHECK_RUNTIME')
            identifier = value['Id']
            require(type(identifier) is str and len(identifier) == 64
                and all(c in '0123456789abcdef' for c in identifier), 'SAVED_POSTCHECK_RUNTIME')
            target = '/candidate-start.mjs' if role == 'api' else '/candidate/agent-start.py'
            source = 'api-start.mjs' if role == 'api' else 'agent-start.py'
            require(any(m['Destination'] == target and m['Source'] ==
                str(Path(update.AFTER)/'release'/ID/source) for m in value['Mounts']),
                'SAVED_POSTCHECK_MOUNT')
            result[role] = (identifier, value['State']['StartedAt'], value['RestartCount'])
        return result

    before = snapshot()
    maintenance = parts['saved-work-maintenance.py']
    require(sha(maintenance) == saved.MAINTENANCE_SHA, 'SAVED_POSTCHECK_MAINTENANCE')
    command = ['/app/ops/designer-workspace/saved-work-schema-operation.mjs', '--operation', 'check',
        '--database-name', database.DATABASE, '--system-identifier', database.SYSTEM,
        '--database-oid', database.OID, '--expected-checksum', saved.SCHEMA]
    program = saved.SOURCE_CHECK + saved.OPERATOR.replace('__COMMAND_JSON__', json.dumps(command))
    proof = json.loads(common.command(['/usr/bin/python3', '-I', '-B', '-c',
        maintenance.decode('utf-8'), before['api'][0], program], timeout=85, limit=4096))
    require(proof == {'status': 'saved-work-schema-verified', 'schemaChecksum': saved.SCHEMA,
        'alreadyPresent': True, 'historicalImagesRecovered': 0, 'historicalMigrationsRewritten': False,
        'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0}, 'SAVED_POSTCHECK_SCHEMA')
    require(snapshot() == before, 'SAVED_POSTCHECK_RUNTIME_CHANGED')
    return {'status': 'saved-work-live-readonly-verified', 'schemaChecksum': saved.SCHEMA,
            'storageEvidenceSha256': EVIDENCE_SHA, 'databaseWrites': 0, 'servicesRestarted': 0}


def run(sealed, raw):
    review = evidence(raw)
    parts = sealed.unpack()
    delivery = sealed.module(parts['saved-work-delivery.py'], 'saved_activation_delivery')
    update, common = delivery.inputs(parts, sealed.module)
    update._saved_parts = parts
    common.target()
    trust = sealed.module(parts['trust.py'], 'saved_activation_pretrust')
    trust.verify_trust(common)
    sealed.verify_parent(common, update)
    for path in (update.BUILD_ROOT, Path(update.AFTER), trust.PRIVATE / update.OPERATION):
        require(not path.exists() and not path.is_symlink(), 'SAVED_WORK_ALREADY_ATTEMPTED')
    image = update.build(parts)
    evidence(raw)
    control, trust = delivery.controller(update, parts, image, sealed.module, sealed.verify_parent)
    bind_controller(control, raw)
    staged = control.run('stage', None)
    print(json.dumps(staged, sort_keys=True), flush=True)
    checked = control.run('check', None)
    require(all(checked.get(key) is True for key in ('restartTlsVerified', 'cachedImagesVerified',
        'retentionSourcesVerified', 'storageEvidenceBound')), 'SAVED_WORK_PREFLIGHT_INCOMPLETE')
    plan = checked['scope']
    delivery.validate_plan(plan, update, trust, image, staged)
    require(plan.get('storageEvidenceSha256') == EVIDENCE_SHA
        and plan.get('storageEvidence') == review, 'SAVED_STORAGE_SCOPE_CHANGED')
    print(json.dumps(checked, sort_keys=True), flush=True)
    evidence(raw)
    result = control.run('apply', sha(canonical(plan)))
    print(json.dumps(result, sort_keys=True), flush=True)
    verify_result(result, plan, delivery.SAVED)
    postcheck = verify_live(sealed, parts, update, common, trust, plan)
    return {**result, 'status': 'saved-work-retention-live', 'operation': update.OPERATION,
        'runtimeManifest': staged['manifest'], 'sourceCommit': update.SOURCE, 'postcheck': postcheck,
        'storageEvidenceSha256': EVIDENCE_SHA, 'storageEvidenceSource': review['source'],
        'images': plan['images'], 'serverImageBuilds': 1, 'mobileBuilds': 0, 'paidCalls': 0,
        'deviceAccepted': False}
