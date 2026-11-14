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

MODULES = {'image': {'bytes': 28701, 'sha256': 'abcd9f3ab2d4d0a9375c6b2f2f5e19473d3d2590d62dd9d2c253da4964bda3f4', 'gzipBase64': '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'}, 'lifecycle': {'bytes': 11545, 'sha256': '879493900b9b134b3bb6adcbfc06511062fc46619af5e52d000171ceb90aa919', 'gzipBase64': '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'}}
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
    expected_manifest = digest_path(image, 'baselineBindings', 'manifestSha256')
    observed_manifest = digest_path(lifecycle, 'deploymentProgress', 'manifestSha256')
    template_match = expected_template is not None and expected_template == observed_template
    manifest_match = expected_manifest is not None and expected_manifest == observed_manifest
    blockers = []
    if not template_match:
        blockers.append('COMBINED_RUNTIME_TEMPLATE_BINDING_MISMATCH')
    if not manifest_match:
        blockers.append('COMBINED_DEPLOYMENT_MANIFEST_BINDING_MISMATCH')
    return dict(runtimeTemplateSha256Matches=template_match, manifestSha256Matches=manifest_match,
        bindingValuesMatch=template_match and manifest_match,
        evidenceScope='equality-of-binding-values-in-separate-phase-snapshots',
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
    complete = image['metadataSupported'] and bindings['bindingValuesMatch']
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
