"""Renew the current 0121 runtime's launcher without changing images or data."""
import copy
import hashlib
import json
from pathlib import Path

ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/alipay-ai-flow-20260913-v3'
AFTER = '/srv/ido-mobile-candidate-v1/management-restartable-20260913-v1'
PARENT = 'b8148f0fdb62c2266cf5c2f900fd9e2a6d5f6bfd1f3a0e6189fbcf351cc1193a'
INSTALLER = '79552e02d1bb3402fde45028ca3c10669634d4f611f66a68615cc63e7fb5dc6a'
OLD_PROBE = '9fb67ced-e0f5-49c9-bdb9-9cdd78c04bbf'
NEW_PROBE = '71cde990-3a06-431b-b13f-90690f2a5fc0'
ACCEPTANCE = 'f6d938d899d14c6a68756f17777200070e8eb48ba3ff5588809f9b212fff9803'
TEMPLATE = 'runtime/linux-runtime-template.json'


def require(value):
    if not value:
        raise ValueError('MANAGEMENT_RESTARTABLE_DERIVATION_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def spec(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def relocate(raw):
    return raw.replace(BEFORE.encode(), AFTER.encode()).replace(Path(BEFORE).name.encode(), Path(AFTER).name.encode())


def derive(read):
    raw, installer = read('ai-deployment-manifest.json'), read('deploy.py')
    require(sha(raw) == PARENT and sha(installer) == INSTALLER)
    parent = json.loads(raw)
    original = {name: read(name) for name in parent['files']}
    require(len(original) == 41 and all(spec(v) == parent['files'][k] for k, v in original.items()))
    files = {k: relocate(v) if k.endswith(('.json', '.py', '.mjs')) else v for k, v in original.items()}
    for name in ('operations/api-start.mjs', f'release/{ID}/api-start.mjs'):
        require(files[name].count(OLD_PROBE.encode()) == 1 and NEW_PROBE.encode() not in files[name])
        files[name] = files[name].replace(OLD_PROBE.encode(), NEW_PROBE.encode())
    previous = json.loads(files[TEMPLATE])
    template = copy.deepcopy(previous)
    env = template['compose']['services']['api']['environment']
    require(env['AGENT_APP_REVIEW_MAX_CALLS'] == '18' and env['APP_SCHEMA_VERSION'] == '0121_display_try_on_v2_candidate')
    for launcher in template['launchers']:
        if launcher['name'] == 'api-start.mjs':
            launcher.update(spec(files[f'release/{ID}/api-start.mjs']))
    reverted = copy.deepcopy(template)
    reverted['launchers'] = previous['launchers']
    require(reverted == previous)
    files[TEMPLATE] = canonical(template)
    require(files['runtime/linux-runtime.py'].count(parent['newTemplateSha256'].encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(
        parent['newTemplateSha256'].encode(), sha(files[TEMPLATE]).encode())
    manifest = {**parent, 'destination': AFTER, 'parentManifestSha256': PARENT,
        'oldTemplateSha256': parent['newTemplateSha256'], 'newTemplateSha256': sha(files[TEMPLATE]),
        'managementRestartableBaseline': {'acceptanceId': ACCEPTANCE, 'probeId': NEW_PROBE,
            'imagesChanged': False, 'schemaChanged': False, 'additionalModerationCalls': 0},
        'files': {k: spec(v) for k, v in sorted(files.items())}}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    require(installer.count(PARENT.encode()) == 1)
    files['deploy.py'] = relocate(installer).replace(PARENT.encode(), sha(files['ai-deployment-manifest.json']).encode())
    return files
