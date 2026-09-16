"""Derive a same-schema API repair from the pinned management runtime.

This module only transforms verified public files. It neither deploys nor reads
credentials, modifies allowances, invokes models, or performs another review.
The successful one-call review is recorded in evidence/review-renewal-receipt.json.
"""
import copy
import hashlib
import json
from pathlib import PurePosixPath
import re

ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/management-20260913-v2'
AFTER = '/srv/ido-mobile-candidate-v1/media-repair-20260916-v1'
PARENT = 'd814700ff464f393686a180b83a0bd6765cc3c3ee8230eef6f293a73909fb150'
INSTALLER = '24f0e324591576f8eebf5c5cab9b4ccedef35b4aa62e11e2703f360896a97c43'
SOURCE_COMMIT = 'e22a60f53e501ab308c781bfb01df2ed3632168f'
SCHEMA = '0123_management_account_domains'
OLD_PROBE = '71cde990-3a06-431b-b13f-90690f2a5fc0'
NEW_PROBE = '8d591f34-0bd9-4b51-940f-d05261f0a67a'
ACCEPTANCE = '4f779aa7b46b35effce19677236887d5c6ed27439f109cd97c52caa7ec53890b'
TEMPLATE = 'runtime/linux-runtime-template.json'
STARTERS = ('operations/api-start.mjs', f'release/{ID}/api-start.mjs')
ENVIRONMENT = 'operations/api-environment.json'
COMMON = 'operations/deployment-common.py'
RUNTIME = 'runtime/linux-runtime.py'


def require(value, code='MEDIA_REPAIR_DERIVATION_REFUSED'):
    if not value:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def spec(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def relocate(raw):
    return raw.replace(BEFORE.encode(), AFTER.encode()).replace(
        PurePosixPath(BEFORE).name.encode(), PurePosixPath(AFTER).name.encode())


def valid_name(name):
    require(isinstance(name, str) and 0 < len(name) <= 512, 'MEDIA_REPAIR_PATH_INVALID')
    path = PurePosixPath(name)
    require(not path.is_absolute() and path.as_posix() == name and
            all(part not in ('', '.', '..') for part in name.split('/')) and
            re.fullmatch(r'[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*', name), 'MEDIA_REPAIR_PATH_INVALID')


def replace_once(raw, before, after):
    require(before != after and raw.count(before) == 1 and after not in raw, 'MEDIA_REPAIR_REPLACEMENT_INVALID')
    return raw.replace(before, after)


def validate_image(api_image):
    require(isinstance(api_image, dict) and set(api_image) == {'image', 'bytes', 'sha256'}, 'MEDIA_REPAIR_IMAGE_INVALID')
    require(isinstance(api_image['image'], str) and re.fullmatch('sha256:[a-f0-9]{64}', api_image['image'])
            and type(api_image['bytes']) is int and 0 < api_image['bytes'] < 400 * 1024 * 1024
            and isinstance(api_image['sha256'], str) and re.fullmatch('[a-f0-9]{64}', api_image['sha256']),
            'MEDIA_REPAIR_IMAGE_INVALID')


def verify_changes(baseline, files, parent, api_image, source_commit):
    """Reverse precisely each authorized delta; never exempt whole services."""
    require(set(files) == set(baseline), 'MEDIA_REPAIR_FILE_SET_CHANGED')
    special = {*STARTERS, TEMPLATE, ENVIRONMENT, COMMON, RUNTIME}
    for name in set(files) - special:
        require(files[name] == baseline[name], 'MEDIA_REPAIR_UNRELATED_FILE_CHANGE')
    for name in STARTERS:
        require(replace_once(files[name], NEW_PROBE.encode(), OLD_PROBE.encode()) == baseline[name],
                'MEDIA_REPAIR_STARTER_CHANGED')
    before = json.loads(baseline[TEMPLATE])
    template = json.loads(files[TEMPLATE])
    restored = copy.deepcopy(template)
    service = restored['compose']['services']['api']
    prior = before['compose']['services']['api']
    require(service['image'] == api_image['image'] and service['environment']['APP_RELEASE_SHA'] == source_commit)
    service['image'] = prior['image']
    service['environment']['APP_RELEASE_SHA'] = prior['environment']['APP_RELEASE_SHA']
    require(len(restored['launchers']) == len(before['launchers']))
    for index, launcher in enumerate(restored['launchers']):
        if launcher['name'] == 'api-start.mjs':
            require(launcher == {'name': 'api-start.mjs', **spec(files[STARTERS[1]])})
            restored['launchers'][index] = copy.deepcopy(before['launchers'][index])
    require(restored == before, 'MEDIA_REPAIR_UNRELATED_RUNTIME_CHANGE')
    environment = json.loads(files[ENVIRONMENT])
    require(environment == template['compose']['services']['api']['environment'], 'MEDIA_REPAIR_ENVIRONMENT_MISMATCH')
    environment['APP_RELEASE_SHA'] = prior['environment']['APP_RELEASE_SHA']
    require(environment == json.loads(baseline[ENVIRONMENT]), 'MEDIA_REPAIR_UNRELATED_ENVIRONMENT_CHANGE')
    old_constant = ("API = '" + prior['image'] + "'").encode()
    new_constant = ("API = '" + api_image['image'] + "'").encode()
    require(replace_once(files[COMMON], new_constant, old_constant) == baseline[COMMON], 'MEDIA_REPAIR_COMMON_CHANGED')
    require(replace_once(files[RUNTIME], sha(files[TEMPLATE]).encode(), parent['newTemplateSha256'].encode())
            == baseline[RUNTIME], 'MEDIA_REPAIR_RUNTIME_CHANGED')


def derive(read, *, api_image, source_commit):
    require(source_commit == SOURCE_COMMIT, 'MEDIA_REPAIR_SOURCE_CHANGED')
    validate_image(api_image)
    manifest_raw, installer = read('ai-deployment-manifest.json'), read('deploy.py')
    require(sha(manifest_raw) == PARENT and sha(installer) == INSTALLER, 'MEDIA_REPAIR_PARENT_CHANGED')
    parent = json.loads(manifest_raw)
    require(parent['destination'] == BEFORE and parent['schema'] == SCHEMA and parent['executionId'] == ID
            and len(parent['files']) == 80 and 'mediaRepair' not in parent, 'MEDIA_REPAIR_PARENT_INVALID')
    original = {}
    for name, expected in parent['files'].items():
        valid_name(name)
        require(name not in ('deploy.py', 'ai-deployment-manifest.json'), 'MEDIA_REPAIR_PARENT_INVALID')
        raw = read(name)
        require(isinstance(raw, bytes) and spec(raw) == expected, 'MEDIA_REPAIR_PARENT_FILE_CHANGED')
        original[name] = raw
    baseline = {name: relocate(raw) if name.endswith(('.py', '.mjs', '.json')) else raw
                for name, raw in original.items()}
    files = dict(baseline)
    for name in STARTERS:
        files[name] = replace_once(files[name], OLD_PROBE.encode(), NEW_PROBE.encode())
    template = json.loads(files[TEMPLATE])
    require(sha(original[TEMPLATE]) == parent['newTemplateSha256'], 'MEDIA_REPAIR_TEMPLATE_CHANGED')
    api = template['compose']['services']['api']
    old_image = api['image']
    require(old_image == parent['images']['api-image.tar.gz']['image'] and old_image != api_image['image'])
    env = api['environment']
    require(env == json.loads(files[ENVIRONMENT]) and env['APP_SCHEMA_VERSION'] == SCHEMA
            and env['AGENT_APP_REVIEW_MAX_CALLS'] == '18' and env['APP_RELEASE_SHA'] == parent['apiSourceCommit'])
    env['APP_RELEASE_SHA'] = source_commit
    api['image'] = api_image['image']
    require(sum(item['name'] == 'api-start.mjs' for item in template['launchers']) == 1)
    for launcher in template['launchers']:
        require(launcher == {'name': launcher['name'], **spec(original[f'release/{ID}/' + launcher['name']])},
                'MEDIA_REPAIR_LAUNCHER_CHANGED')
        if launcher['name'] == 'api-start.mjs':
            launcher.update(spec(files[STARTERS[1]]))
    files[TEMPLATE] = canonical(template)
    files[ENVIRONMENT] = canonical(env)
    files[COMMON] = replace_once(files[COMMON], ("API = '" + old_image + "'").encode(),
                                ("API = '" + api_image['image'] + "'").encode())
    files[RUNTIME] = replace_once(files[RUNTIME], parent['newTemplateSha256'].encode(), sha(files[TEMPLATE]).encode())
    verify_changes(baseline, files, parent, api_image, source_commit)
    manifest = {**parent, 'destination': AFTER, 'parentManifestSha256': PARENT,
        'apiSourceCommit': source_commit, 'oldTemplateSha256': parent['newTemplateSha256'],
        'newTemplateSha256': sha(files[TEMPLATE]), 'images': {**parent['images'], 'api-image.tar.gz': dict(api_image)},
        'mediaRepair': {'operatorRequired': 'switch-media-runtime.py', 'sourceRevision': 214,
            'schemaChanged': False, 'quotaChanges': False, 'modelCallsByDerivation': 0,
            'moderationCallsByDerivation': 0, 'probeId': NEW_PROBE, 'acceptanceId': ACCEPTANCE,
            'historicalReceiptsPreserved': True, 'reviewBudgetReset': False,
            'inheritedDeploymentMetadataIsProvenance': True, 'requiresFreshSuccessfulReview': True},
        'files': {name: spec(raw) for name, raw in sorted(files.items())}}
    unchanged = copy.deepcopy(manifest)
    unchanged.pop('mediaRepair')
    for field in ('destination', 'parentManifestSha256', 'apiSourceCommit', 'oldTemplateSha256',
                  'newTemplateSha256', 'images', 'files'):
        unchanged[field] = parent[field]
    require(unchanged == parent, 'MEDIA_REPAIR_PROVENANCE_CHANGED')
    files['ai-deployment-manifest.json'] = canonical(manifest)
    files['deploy.py'] = replace_once(relocate(installer), PARENT.encode(), sha(files['ai-deployment-manifest.json']).encode())
    for name, raw in files.items():
        if name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in raw and PurePosixPath(BEFORE).name.encode() not in raw,
                    'MEDIA_REPAIR_OLD_PATH_REMAINS')
        if name.endswith('.py'):
            compile(raw, name, 'exec')
    return files
