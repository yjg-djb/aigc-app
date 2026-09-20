"""Derive a public runtime with one new review probe reference; no server writes.

Retain the 24-hour proof requirement, all immutable historical receipts, and the
same 18-call scope. A new real successful probe is required BEFORE switching.
"""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath

ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/management-20260913-v2'
AFTER = '/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1'
PARENT_PIN = 'd814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150'
PARENT_INSTALLER = '24f0e324591576f8eebf5c5cab9b4ccedef35b4aa62e11e2703f360896a97c43'
OLD_PROBE = '71cde990-3a06-431b-b13f-90690f2a5fc0'
NEW_PROBE = '00bcaab9-8079-455d-b817-ffe116cee3c7'
SCHEMA = '0123_management_account_domains'
MANIFEST = 'ai-deployment-manifest.json'
TEMPLATE = 'runtime/linux-runtime-template.json'
ENTRYPOINTS = ('operations/api-start.mjs', f'release/{ID}/api-start.mjs')


def require(value):
    if not value:
        raise ValueError('REVIEW_RENEWAL_DERIVATION_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False).encode('ascii')


def spec(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def relocate(raw):
    return raw.replace(BEFORE.encode(), AFTER.encode()).replace(
        PurePosixPath(BEFORE).name.encode(), PurePosixPath(AFTER).name.encode())


def derive(read):
    raw = read(MANIFEST)
    require(sha(raw) == PARENT_PIN)
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID and parent['schema'] == SCHEMA)
    original = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name and str(path) == name)
        original[name] = read(name)
        require(spec(original[name]) == expected)
    require(len(original) == 80 and sha(original[TEMPLATE]) == parent['newTemplateSha256'])
    installer = read('deploy.py')
    require(sha(installer) == PARENT_INSTALLER and installer.count(PARENT_PIN.encode()) == 1
            and installer.count(b'AI_HELD_USE_BOUND_SWITCH_OPERATOR') == 1)
    files = {name: relocate(value) if name.endswith(('.json', '.py', '.mjs')) else value for name, value in original.items()}
    for name in ENTRYPOINTS:
        require(files[name].count(OLD_PROBE.encode()) == 1 and NEW_PROBE.encode() not in files[name])
        files[name] = files[name].replace(OLD_PROBE.encode(), NEW_PROBE.encode())
    prior = json.loads(original[TEMPLATE])
    template = json.loads(files[TEMPLATE])
    environment = template['compose']['services']['api']['environment']
    require(environment['APP_SCHEMA_VERSION'] == SCHEMA and environment['AGENT_APP_REVIEW_MAX_CALLS'] == '18')
    # Only the launcher fingerprint and relocated mount paths may differ.
    for launcher in template['launchers']:
        expected = spec(files[f"release/{ID}/" + launcher['name']])
        if launcher['name'] != 'api-start.mjs':
            require(expected == {'bytes': launcher['bytes'], 'sha256': launcher['sha256']})
        launcher.update(expected)
    restored = json.loads(canonical(template).replace(AFTER.encode(), BEFORE.encode()))
    for launcher in restored['launchers']:
        if launcher['name'] == 'api-start.mjs':
            launcher.update(spec(original[f'release/{ID}/api-start.mjs']))
    require(restored == prior)
    files[TEMPLATE] = canonical(template)
    old_digest = parent['newTemplateSha256'].encode()
    require(files['runtime/linux-runtime.py'].count(old_digest) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(old_digest, sha(files[TEMPLATE]).encode())
    manifest = {**parent, 'destination': AFTER, 'parentManifestSha256': PARENT_PIN,
        'oldTemplateSha256': parent['newTemplateSha256'], 'newTemplateSha256': sha(files[TEMPLATE]),
        'sessionMaintenanceReviewPreparation': {'oldProbeId': OLD_PROBE, 'newProbeId': NEW_PROBE,
            'maximumAdditionalModerationCalls': 1, 'existingScopeMaximumCalls': 18,
            'requiresRealSuccessfulProbe': True, 'freshnessHours': 24,
            'historicalReceiptsPreserved': True, 'budgetReset': False,
            'schemaChanged': False, 'imagesChanged': False, 'paymentOperation': False},
        'files': {name: spec(value) for name, value in sorted(files.items())}}
    files[MANIFEST] = canonical(manifest)
    files['deploy.py'] = relocate(installer).replace(PARENT_PIN.encode(), sha(files[MANIFEST]).encode()).replace(
        b'AI_HELD_USE_BOUND_SWITCH_OPERATOR', b'SESSION_REVIEW_USE_BOUND_SWITCH_OPERATOR')
    require(len(files) == 82)
    for name, value in files.items():
        if name.endswith('.py'):
            compile(value, name, 'exec')
    return files


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True)
    parser.add_argument('--destination', required=True)
    args = parser.parse_args()
    source, destination = Path(args.source).resolve(), Path(args.destination).resolve()
    require(source.is_dir() and not destination.exists() and not destination.is_relative_to(source))
    def read(name):
        path = source / name
        require(path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(source))
        return path.read_bytes()
    files = derive(read)
    for name, value in files.items():
        path = destination / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('xb') as stream:
            stream.write(value)
    print(json.dumps({'status': 'session-review-runtime-derived-not-approved', 'manifestSha256': sha(files[MANIFEST]),
        'installerSha256': sha(files['deploy.py']), 'newTemplateSha256': json.loads(files[MANIFEST])['newTemplateSha256'],
        'files': len(files), 'serverChanged': False, 'moderationCalls': 0, 'paymentCalls': 0, 'deploymentReady': False}))


if __name__ == '__main__':
    main()

