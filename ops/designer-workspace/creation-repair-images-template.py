"""Build fixed API and Agent successors; no activation, schema or provider calls."""
import base64
import hashlib
import json
import os
import re
import socket
import sys
import types
import zlib
from pathlib import Path, PurePosixPath

SEALED = None


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def module(raw, name):
    value = types.ModuleType(name)
    value.__file__ = '/verified-memory/' + name
    exec(compile(raw, value.__file__, 'exec'), value.__dict__)  # noqa: S102 - pinned owned source modules
    return value


def unpack():
    parts = {}
    for name, item in SEALED.items():
        raw = zlib.decompress(base64.b64decode(item['data'], validate=True))
        require(len(raw) == item['bytes'] and hashlib.sha256(raw).hexdigest() == item['sha256'],
                'SEALED_SOURCE_CHANGED')
        parts[name] = raw
    return parts


def builder(parts, config):
    value = module(parts['offline-build.py'], 'creation_repair_image_builder')
    value.PARENTS = {role: (entry['parentImage'], entry['baselineCommit'], config['sourceCommit'])
                     for role, entry in config['roles'].items()}


    def proof(role, image, source, new):
        require(role in ('api', 'agent') and type(new) is bool, 'IMAGE_PROOF_SCOPE')
        entry = config['roles'][role]
        expected_source = config['sourceCommit'] if new else entry['baselineCommit']
        require(source == expected_source
                and (new or image == entry['parentImage']), 'IMAGE_PROOF_SCOPE')
        command = ['node', '/app/verify-api.mjs'] if role == 'api' else ['python', '-B', '/app/verify-agent.py']
        result = value.docker(['run', '--rm', '--pull=never', '--network=none', '--read-only',
            '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
            '--entrypoint', command[0], image, *command[1:]])
        checked = json.loads(result.stdout)
        require(type(checked) is dict and checked.get('status') == 'offline-image-verified'
                and checked.get('role') == role and checked.get('sourceCommit') == expected_source
                and checked.get('runtimeStarted') is False
                and type(checked.get('paidCalls')) is int and checked['paidCalls'] == 0, 'IMAGE_PROOF')
        require(type(checked.get('files')) is int
                and checked['files'] == entry['newFiles' if new else 'parentFiles'], 'SOURCE_COUNT')
        require(checked.get('restrictionSimplificationVerified') is True, 'RESTRICTION_PROOF')
        if role == 'api':
            require(type(checked.get('databaseWrites')) is int and checked['databaseWrites'] == 0
                and checked.get('schemaChecksum') == config['generationChecksum']
                and checked.get('workspaceSchemaChecksum') == config['workspaceChecksum']
                and checked.get('workspaceOperatorVerified') is True
                and checked.get('savedWorkSchemaChecksum') == config['savedWorkChecksum']
                and checked.get('savedWorkOperatorVerified') is True
                and checked.get('outputReviewSchemaChecksum') == config['outputReviewChecksum']
                and checked.get('outputReviewOperatorVerified') is True
                and checked.get('outputReviewSchemaImported') is True
                and checked.get('schemaInstalled') is False, 'PRESERVED_SCHEMA_PROOF')
            require(checked.get('inputPolicyVersion') == '2026-10-03-v7'
                and checked.get('policyVersion') == '2026-10-03-v7'
                and checked.get('inputIntegrityVerified') is True
                and checked.get('diagnosticPrivacyVerified') is True
                and checked.get('outputReviewDefaultDisabledVerified') is True
                and checked.get('outputReviewOptInVerified') is True, 'API_RESTRICTION_PROOF')
        else:
            require(all(checked.get(key) is True for key in (
                'qualityAdvisoryVerified', 'legacyDtoCompatible', 'restrictionQualityVerified',
                'qualityAdvisoryDeliveryVerified', 'qualityHardEvidenceVerified',
                'qualityLegacyDtoVerified', 'qualitySelectedPersonStrictVerified'))
                and type(checked.get('restrictionQualityCases')) is int
                and checked['restrictionQualityCases'] == 31
                and checked.get('qualityVerificationMode') == 'offline-synthetic-responses'
                and checked.get('qualityVerificationRuntimeStarted') is False
                and all(type(checked.get(key)) is int and checked[key] == 0 for key in (
                    'qualityVerificationPaidCalls', 'qualityVerificationDatabaseWrites')),
                'AGENT_QUALITY_PROOF')
            if new:
                require(checked.get('sourceCompositionVerified') is True
                    and type(checked.get('sourceCompositionCases')) is int
                    and checked['sourceCompositionCases'] == 4
                    and checked.get('creationRepairSourceCommit') == config['sourceCommit']
                    and checked.get('creationRepairVerificationMode') == 'offline-synthetic-responses'
                    and type(checked.get('candidateRefinementCases')) is int
                    and checked['candidateRefinementCases'] == 8
                    and all(checked.get(key) is True for key in (
                        'candidateRefinementVerified', 'candidateReferenceOrderVerified',
                        'candidateIdentityVerified', 'candidateExecutionIsolationVerified',
                        'candidateRefusalBeforeExtraCallVerified', 'candidateProviderIdempotencyVerified',
                        'candidatePixelsNotPersistedVerified')), 'AGENT_REPAIR_PROOF')
        return checked

    value.proof = proof
    return value


def protected_directory(path):
    for candidate in [path, *path.parents]:
        info = candidate.lstat()
        require(candidate.is_dir() and not candidate.is_symlink()
                and info.st_uid == 0 and not info.st_mode & 0o022, 'BUILD_DIRECTORY_PROTECTION')


def live_parents(value, config, reader):
    fmt = ('{"image":{{json .Image}},"running":{{json .State.Running}},'
        '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
        '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}')
    for role, entry in config['roles'].items():
        state = json.loads(value.docker(['inspect', '--type', 'container', '--format', fmt,
            'ido-mobile-candidate-v1-' + config['deployment'] + '-' + role]).stdout)
        expected = {'image': entry['parentImage'], 'running': True,
                    'deployment': config['deployment'], 'role': role}
        require(json.dumps(state, sort_keys=True) == json.dumps(expected, sort_keys=True),
                'LIVE_PARENT_CHANGED')
    raw = reader.safe_read(Path(config['runtimeRoot']) / 'ai-deployment-manifest.json', protected=True)
    require(hashlib.sha256(raw).hexdigest() == config['runtimeManifest'], 'LIVE_RUNTIME_MANIFEST_CHANGED')


def stage(parts, config, value):
    build_root = Path(config['buildRoot'])
    protected_directory(build_root.parent)
    require(not build_root.exists() and not build_root.is_symlink(),
            'BUILD_ALREADY_ATTEMPTED_PRESERVE_RECEIPTS')
    build_root.mkdir(mode=0o700)
    root = build_root / 'source'
    for key, raw in sorted(parts.items()):
        if not key.startswith('build/'):
            continue
        name = key.removeprefix('build/')
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name
                and str(path) == name, 'BUILD_SOURCE_PATH')
        target = root / name
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with target.open('xb') as stream:
            stream.write(raw)
        target.chmod(0o444)
    return root, value.verify_delivery(root, config['deliverySha256'])


def run(parts):
    config = json.loads(parts['config.json'])
    require(set(config['roles']) == {'api', 'agent'}, 'BOTH_ROLES_REQUIRED')
    value = builder(parts, config)
    reader = module(parts['stage-support.py'], 'creation_repair_source_reader')
    live_parents(value, config, reader)
    # Prove both parents before attempting either build.
    for role, entry in config['roles'].items():
        require(value.inspect(entry['parentImage'])['Id'] == entry['parentImage'], 'PARENT_IMAGE')
        value.proof(role, entry['parentImage'], entry['baselineCommit'], False)
    root, delivery = stage(parts, config, value)
    images = {role: value.build(root, delivery, role)['image'] for role in ('api', 'agent')}
    live_parents(value, config, reader)
    result = {'status': 'creation-repair-images-ready-not-deployed', 'images': images,
        'sourceCommit': config['sourceCommit'], 'buildRoot': config['buildRoot'],
        'runtimeManifest': config['runtimeManifest'], 'serverImageBuilds': 2,
        'outputReviewSchemaChecksum': config['outputReviewChecksum'],
        'runtimeSwitched': False, 'schemaInstalled': False, 'configurationUnchanged': True,
        'databaseWrites': 0, 'servicesRestarted': 0, 'paidCalls': 0, 'mobileBuilds': 0}
    with (root.parent / 'images-ready.json').open('x', encoding='utf-8') as stream:
        json.dump(result, stream, sort_keys=True)
    return result


def main():
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
                and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
        print(json.dumps(run(unpack()), sort_keys=True), flush=True)
        return 0
    except BaseException as error:  # noqa: BLE001 - fixed codes only at the host boundary
        code = str(error)
        if not re.fullmatch('[A-Z_0-9]{1,100}', code):
            code = type(error).__name__
        print(json.dumps({'status': 'creation-repair-images-not-completed', 'code': code,
            'automaticRetry': False, 'preserveEvidence': True}), flush=True)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
