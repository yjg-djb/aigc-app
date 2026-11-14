"""Sealed same-process orchestration; readonly phase results are separate snapshots."""
import base64
import datetime
import gzip
import hashlib
import io
import json
import os
import re
import socket
import sys
import types

MODULES = __MODULE_BUNDLE__
OUTPUT_LIMIT = 262144
OUTPUT_FD = globals().get('_COMBINED_OUTPUT_FD', 1)


class CombinedRefused(ValueError):
    pass


def require(value, code):
    if value is not True:
        raise CombinedRefused(code)


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def decode_modules():
    result = {}
    require(set(MODULES) == {'image', 'lifecycle'}, 'COMBINED_MODULE_SET')
    for name, value in MODULES.items():
        require(type(value) is dict and set(value) == {'bytes', 'sha256', 'gzipBase64'}
                and type(value['bytes']) is int and 0 < value['bytes'] <= 100000
                and type(value['sha256']) is str and re.fullmatch(r'[a-f0-9]{64}', value['sha256']) is not None
                and type(value['gzipBase64']) is str and len(value['gzipBase64']) <= 150000, 'COMBINED_MODULE_SHAPE')
        compressed = base64.b64decode(value['gzipBase64'], validate=True)
        require(len(compressed) <= 100000, 'COMBINED_MODULE_LIMIT')
        with gzip.GzipFile(fileobj=io.BytesIO(compressed)) as stream:
            raw = stream.read(value['bytes'] + 1)
        require(len(raw) == value['bytes'] and hashlib.sha256(raw).hexdigest() == value['sha256'], 'COMBINED_MODULE_DIGEST_MISMATCH')
        result[name] = raw
    return result


def load(name, raw):
    module = types.ModuleType('sealed_observation_' + name)
    module.__file__ = '/ido-sealed-observation/' + name + '.py'
    exec(compile(raw, module.__file__, 'exec'), module.__dict__)
    return module


def public_error(error, module, name):
    category = getattr(module, 'Refused' if name == 'image' else 'Refusal', None) if module else None
    prefix = 'AUDIT_' if name == 'image' else 'LIFECYCLE_'
    if isinstance(category, type) and type(error) is category and re.fullmatch(prefix + r'[A-Z0-9_]{1,100}', str(error)):
        return str(error)
    if type(error) is CombinedRefused and re.fullmatch(r'COMBINED_[A-Z0-9_]{1,100}', str(error)):
        return str(error)
    return 'COMBINED_' + name.upper() + '_PHASE_FAILED'


def validate_result(value, name):
    require(type(value) is dict, 'COMBINED_RESULT_SHAPE')
    expected = 'ido-launch0149-host-image-audit-v1' if name == 'image' else 'ido-launch0149-lifecycle-observation-v1'
    require(value.get('format') == expected and value.get('servicesChanged') is False
            and type(value.get('databaseWrites')) is int and value['databaseWrites'] == 0
            and value.get('deploymentReady') is False, 'COMBINED_RESULT_BOUNDARY')
    if name == 'image':
        require(value.get('status') in ('host-image-metadata-observed', 'host-image-metadata-refused')
                and type(value.get('metadataSupported')) is bool and value.get('baselineAuthenticated') is True
                and value.get('liveImagesVerified') is False and value.get('imageContentsVerified') is False
                and value.get('buildReady') is False, 'COMBINED_IMAGE_RESULT_BOUNDARY')
    else:
        require(value.get('status') == 'lifecycle-observed' and value.get('unitFilesAuthenticated') is False
                and value.get('writerQuiescenceVerified') is False and value.get('lockAcquired') is False,
                'COMBINED_LIFECYCLE_RESULT_BOUNDARY')



def cross_phase_bindings(image, lifecycle):
    def digest_path(value, *keys):
        for key in keys:
            value = value.get(key) if type(value) is dict else None
        return value if type(value) is str and re.fullmatch(r'[a-f0-9]{64}', value) else None
    expected_template = digest_path(image, 'baselineBindings', 'templateSha256')
    observed_template = digest_path(lifecycle, 'ownerState', 'value', 'runtimeTemplateSha256')
    progress_manifest = digest_path(lifecycle, 'deploymentProgress', 'manifestSha256')
    template_match = expected_template is not None and expected_template == observed_template
    # Progress.manifestSha256 belongs to the original long-lived deployment
    # lease. Current creation releases preserve it while replacing the runtime.
    # Only the owner state's runtime template is the cross-phase binding here.
    blockers = []
    if not template_match:
        blockers.append('COMBINED_RUNTIME_TEMPLATE_BINDING_MISMATCH')
    if progress_manifest is None:
        blockers.append('COMBINED_DEPLOYMENT_PROGRESS_MANIFEST_INVALID')
    return dict(runtimeTemplateSha256Matches=template_match, bindingValuesMatch=template_match,
        deploymentProgressManifestFormatValid=progress_manifest is not None,
        deploymentProgressComparedToCurrentRuntimeManifest=False,
        deploymentProgressAuthorityAuthenticated=False,
        deploymentProgressManifestScope='original-deployment-lease-not-current-runtime-manifest',
        evidenceScope='current-runtime-template-equality-in-separate-phase-snapshots',
        crossPhaseAtomic=False, continuouslyProtected=False), blockers

def collect():
    started = now()
    report = dict(format='ido-launch0149-combined-observation-v1', status='combined-observation-refused',
        startedAt=started, completedAt=None, modulePins={name: dict(bytes=value['bytes'], sha256=value['sha256']) for name, value in MODULES.items()},
        phases={'image': {'status': 'not-run'}, 'lifecycle': {'status': 'not-run'}},
        crossPhaseAtomic=False, continuouslyProtected=False, buildReady=False, deploymentReady=False,
        servicesChanged=False, databaseWrites=0, containersCreated=0, archivesSaved=0, imagesBuilt=0,
        credentialFilesRead=False, coverageInitialized=False, paidCalls=0, mobileBuilds=0)
    try:
        require(sys.argv[1:] == ['collect'], 'COMBINED_ARGUMENTS')
        require(sys.platform == 'linux' and os.geteuid() == 0 and os.getegid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'COMBINED_WRONG_HOST')
        raw = decode_modules()
    except BaseException as error:
        report.update(phase='initialization', code=public_error(error, None, 'image'), completedAt=now())
        return 1, report
    for name in ('image', 'lifecycle'):
        phase = report['phases'][name]
        phase.update(status='running', startedAt=now())
        module = None
        try:
            module = load(name, raw[name])
            # Baseline refusal in the image phase never reaches lifecycle loading/collection.
            value = module.audit(module.embedded_authenticator()) if name == 'image' else module.collect()
            validate_result(value, name)
            phase.update(status='observed', result=value, completedAt=now())
        except BaseException as error:
            phase.update(status='refused', code=public_error(error, module, name), completedAt=now())
            report.update(phase=name, code=phase['code'], completedAt=now())
            return 1, report
    image = report['phases']['image']['result']
    lifecycle = report['phases']['lifecycle']['result']
    bindings, blockers = cross_phase_bindings(image, lifecycle)
    complete = image['metadataSupported'] and bindings['bindingValuesMatch'] and not blockers
    report.update(status='combined-observation-complete' if complete else 'combined-observation-with-blockers',
        crossPhaseBindingComparison=bindings, crossPhaseBlockers=blockers,
        completedAt=now(), summary=dict(baselineAuthenticated=True, liveImageBindingsVerified=image.get('liveImageBindingsVerified') is True,
            imageMetadataVerified=image.get('imageMetadataVerified') is True, liveImagesVerified=False, imageContentsVerified=False,
            metadataSupported=image['metadataSupported'], crossPhaseBindingValuesMatch=bindings['bindingValuesMatch'], lifecycleCoreSnapshotStable=lifecycle.get('coreSnapshotStable') is True,
            unitFilesAuthenticated=False, writerQuiescenceVerified=False, buildReady=False, deploymentReady=False))
    return (0 if complete else 1), report


def emit(code, report):
    try:
        raw = (json.dumps(report, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n').encode()
        require(len(raw) <= OUTPUT_LIMIT, 'COMBINED_OUTPUT_LIMIT')
    except BaseException:
        code = 1
        raw = (json.dumps(dict(format='ido-launch0149-combined-observation-v1', status='combined-observation-refused',
            phase='output', code='COMBINED_OUTPUT_LIMIT', buildReady=False, deploymentReady=False,
            servicesChanged=False, databaseWrites=0)) + '\n').encode()
    pending = memoryview(raw)
    while pending:
        size = os.write(OUTPUT_FD, pending)
        if size <= 0:
            raise SystemExit(2)
        pending = pending[size:]
    return code


if __name__ == '__main__':
    code, report = collect()
    sys.exit(emit(code, report))
