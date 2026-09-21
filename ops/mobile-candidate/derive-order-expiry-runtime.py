"""Pure image-only successor of the fixed current 0123 runtime; no activation."""
import argparse
import copy
import hashlib
import json
from pathlib import Path, PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/management-session-review-20260920-v1'
AFTER = '/srv/ido-mobile-candidate-v1/order-expiry-20260921-v1'
PARENT = '8913f216239d98a23c3c7c8db24c7b7be0e9941f8956311b2ae9cfbf6a857378'
INSTALLER = '342b183fcfd0b47b4d8a7fbdd8513bc8a1ed191e95df8979a47b17ed5b179d66'
SOURCE = '7b4a76a12a5a825b362c9db66dc986a0ec499c84'
IMAGE = {'image': 'sha256:7a8117250553f56a24ece39aa3cfb72f1303a72f2317392cffa7173681947e3e',
         'bytes': 83604097, 'sha256': '6da78a6f277f03b89089334b6c743340062b18355b5754a19b028d4602349491'}
MANIFEST = 'ai-deployment-manifest.json'
TEMPLATE = 'runtime/linux-runtime-template.json'


def require(value):
    if not value:
        raise ValueError('ORDER_EXPIRY_DERIVATION_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True, allow_nan=False).encode('ascii')


def spec(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def derive(read):
    raw = read(MANIFEST)
    require(sha(raw) == PARENT)
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['schema'] == '0123_management_account_domains')
    original = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name and str(path) == name)
        original[name] = read(name)
        require(spec(original[name]) == expected)
    require(len(original) == 80 and sha(original[TEMPLATE]) == parent['newTemplateSha256'])
    installer = read('deploy.py')
    require(sha(installer) == INSTALLER and installer.count(PARENT.encode()) == 1)
    def relocate(value):
        return value.replace(BEFORE.encode(), AFTER.encode()).replace(PurePosixPath(BEFORE).name.encode(), PurePosixPath(AFTER).name.encode())
    files = {name: relocate(value) if name.endswith(('.py', '.mjs', '.json')) else value for name, value in original.items()}
    prior = json.loads(original[TEMPLATE])
    template = json.loads(files[TEMPLATE])
    api = template['compose']['services']['api']
    old_image, old_source = parent['images']['api-image.tar.gz']['image'], parent['apiSourceCommit']
    require(api['image'] == old_image and api['environment']['APP_RELEASE_SHA'] == old_source)
    api['image'] = IMAGE['image']
    api['environment']['APP_RELEASE_SHA'] = SOURCE
    # Prove there are no changed ports, privileges, credentials, schema or workers.
    restored = json.loads(canonical(template).replace(AFTER.encode(), BEFORE.encode()))
    restored['compose']['services']['api']['image'] = old_image
    restored['compose']['services']['api']['environment']['APP_RELEASE_SHA'] = old_source
    require(restored == prior)
    files[TEMPLATE] = canonical(template)
    for name in ('operations/api-environment.json', 'operations/deployment-common.py'):
        require(old_source.encode() in files[name] or old_image.encode() in files[name])
        files[name] = files[name].replace(old_source.encode(), SOURCE.encode()).replace(old_image.encode(), IMAGE['image'].encode())
    require(files['runtime/linux-runtime.py'].count(parent['newTemplateSha256'].encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(parent['newTemplateSha256'].encode(), sha(files[TEMPLATE]).encode())
    manifest = {**copy.deepcopy(parent), 'destination': AFTER, 'parentManifestSha256': PARENT,
        'apiSourceCommit': SOURCE, 'oldTemplateSha256': parent['newTemplateSha256'], 'newTemplateSha256': sha(files[TEMPLATE]),
        'orderExpiryUpdate': {'schemaChanged': False, 'apiImageChanged': True, 'loginPolicyChanged': False,
            'reviewPolicyChanged': False, 'moderationCalls': 0, 'deploymentReady': False,
            'operatorRequired': 'order-expiry-bound-switch-not-yet-implemented'},
        'files': {name: spec(value) for name, value in sorted(files.items())}}
    manifest['images']['api-image.tar.gz'] = dict(IMAGE)
    files[MANIFEST] = canonical(manifest)
    files['deploy.py'] = relocate(installer).replace(PARENT.encode(), sha(files[MANIFEST]).encode()).replace(
        b'SESSION_REVIEW_USE_BOUND_SWITCH_OPERATOR', b'ORDER_EXPIRY_USE_BOUND_SWITCH_OPERATOR')
    require(b'ORDER_EXPIRY_USE_BOUND_SWITCH_OPERATOR' in files['deploy.py'])
    for name, value in files.items():
        if name.endswith('.py'):
            compile(value, name, 'exec')
    return files


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    source, output = args.source.resolve(), args.output.resolve()
    require(source.is_dir() and not output.exists() and not output.is_relative_to(source))
    def read(name):
        path = source / name
        require(path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(source))
        return path.read_bytes()
    result = derive(read)
    require(result == derive(read))
    for name, value in result.items():
        path = output / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open('xb') as stream:
            stream.write(value)
    print(json.dumps({'status': 'derived-not-deployable', 'files': len(result), 'manifestSha256': sha(result[MANIFEST]),
                      'templateSha256': json.loads(result[MANIFEST])['newTemplateSha256'], 'installerSha256': sha(result['deploy.py'])}))
