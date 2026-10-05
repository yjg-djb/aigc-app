"""Explicit server-image check/build only. Never deploys or opens business traffic."""
import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
import tempfile

PARENT = 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43'
ALIAS = 'ido-purchase-parent:' + PARENT.split(':')[1]
SOURCE = 'e1d172f4d0064e7468474736eb252d4fecefee3f32119b4f405a8bd69cc53d4a'
CONFIG_KEYS = ('Env', 'Entrypoint', 'Cmd', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts',
               'Volumes', 'Shell', 'OnBuild', 'StopSignal')


def require(ok, code):
    if not ok:
        raise ValueError(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read_context(directory, expected):
    directory = Path(directory)
    require(directory.is_dir() and not directory.is_symlink(), 'IMAGE_CONTEXT_DIRECTORY')
    manifest_path = directory / 'image-inputs.json'
    require(not manifest_path.is_symlink(), 'IMAGE_CONTEXT_LINK')
    raw = manifest_path.read_bytes()
    require(digest(raw) == expected, 'IMAGE_INPUTS_PIN')
    manifest = json.loads(raw)
    require(manifest['format'] == 'ido-purchase-image-inputs-v1' and manifest['parentImage'] == PARENT
            and manifest['parentAlias'] == ALIAS and manifest['sourceManifestSha256'] == SOURCE
            and manifest['roles'] == ['api', 'purchase-maintenance'], 'IMAGE_PARENT_SCOPE')
    found = set()
    for path in directory.rglob('*'):
        require(not path.is_symlink(), 'IMAGE_CONTEXT_LINK')
        if path.is_dir():
            continue
        name = path.relative_to(directory).as_posix()
        if name == 'image-inputs.json':
            continue
        require(name in manifest['files'], 'IMAGE_CONTEXT_EXTRA')
        data = path.read_bytes()
        require(manifest['files'][name] == dict(bytes=len(data), sha256=digest(data)), 'IMAGE_CONTEXT_CHANGED')
        found.add(name)
    require(found == set(manifest['files']), 'IMAGE_CONTEXT_MISSING')
    for name in found:
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name, 'IMAGE_CONTEXT_PATH')
    return manifest


def docker(args, timeout=60):
    result = subprocess.run(['docker', *args], capture_output=True, timeout=timeout)
    require(result.returncode == 0, 'DOCKER_COMMAND_FAILED')
    return result.stdout


def inspect_image(name):
    rows = json.loads(docker(['image', 'inspect', name]))
    require(isinstance(rows, list) and len(rows) == 1, 'IMAGE_INSPECT_REQUIRED')
    return rows[0]


def parent_image():
    try:
        parent = inspect_image(PARENT)
    except ValueError as error:
        raise ValueError('EXACT_PARENT_IMAGE_UNAVAILABLE') from error
    require(parent['Id'] == PARENT and parent['Os'] == 'linux' and parent['Architecture'] == 'amd64', 'IMAGE_PARENT_IDENTITY')
    require(parent['Config']['User'] == '1000:1000' and bool(parent['RootFS']['Layers']), 'IMAGE_PARENT_CONFIG')
    return parent


def verify_successor(parent, image, manifest):
    require(image['Os'] == parent['Os'] and image['Architecture'] == parent['Architecture'], 'IMAGE_PLATFORM_CHANGED')
    layers = parent['RootFS']['Layers']
    require(image['RootFS']['Layers'][:len(layers)] == layers and len(image['RootFS']['Layers']) > len(layers), 'IMAGE_PARENT_LAYERS')
    require(all(image['Config'].get(key) == parent['Config'].get(key) for key in CONFIG_KEYS), 'IMAGE_CONFIG_CHANGED')
    labels = dict(parent['Config'].get('Labels') or {})
    labels.update({'io.ido.purchase.source-manifest': SOURCE, 'io.ido.purchase.image-manifest': manifest['imageManifestSha256']})
    require(image['Config'].get('Labels') == labels, 'IMAGE_LABELS_CHANGED')


def offline(image, script, *args):
    return json.loads(docker(['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--user=1000:1000', '--memory=512m', '--pids-limit=128',
        '--entrypoint=node', image, script, *args], timeout=120))


def check(directory, expected):
    manifest = read_context(directory, expected)
    parent_image()
    return dict(status='purchase-image-parent-present', parentImage=PARENT,
                imageManifestSha256=manifest['imageManifestSha256'], imagesBuilt=0, mobileBuilds=0, deploymentReady=False)


def build(directory, expected, receipt_path):
    directory = Path(directory).resolve()
    receipt_path = Path(receipt_path).resolve()
    require(not receipt_path.exists() and receipt_path.parent.is_dir()
            and not receipt_path.is_relative_to(directory), 'NEW_EXTERNAL_RECEIPT_REQUIRED')
    manifest = read_context(directory, expected)
    parent = parent_image()  # Missing/wrong parent stops before any Docker mutation.
    proof = offline(PARENT, '/app/verify-api.mjs')
    require(proof.get('status') == 'offline-image-verified' and proof.get('role') == 'api'
            and proof.get('sourceCommit') == '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
            and proof.get('files') == 529 and proof.get('runtimeStarted') is False, 'PARENT_SOURCE_PROOF')
    aliases = docker(['image', 'ls', '--no-trunc', '--format', '{{.ID}}', ALIAS]).decode().split()
    require(not aliases or aliases == [PARENT], 'PARENT_ALIAS_OCCUPIED')
    if not aliases:
        docker(['image', 'tag', PARENT, ALIAS])
    require(inspect_image(ALIAS)['Id'] == PARENT, 'PARENT_ALIAS_CHANGED')
    read_context(directory, expected)
    with tempfile.TemporaryDirectory(prefix='ido-purchase-image-') as temporary:
        iid = Path(temporary) / 'image-id'
        docker(['build', '--pull=false', '--network=none', '--no-cache', '--iidfile', str(iid),
                '--file', str(directory / 'Dockerfile'), str(directory)], timeout=600)
        image_id = iid.read_text().strip()
    require(len(image_id) == 71 and image_id.startswith('sha256:')
            and all(c in '0123456789abcdef' for c in image_id[7:]), 'IMAGE_ID_REQUIRED')
    verify_successor(parent, inspect_image(image_id), manifest)
    proof = offline(image_id, '/app/verify-purchase-image.mjs', manifest['imageManifestSha256'])
    expected_proof = dict(status='purchase-image-source-verified', roles=['api', 'purchase-maintenance'],
        serverFiles=536, maintenanceFiles=12, manifestSha256=manifest['imageManifestSha256'],
        sourceManifestSha256=SOURCE, databaseWrites=0, servicesStarted=0, imagesBuilt=0, mobileBuilds=0)
    require(proof == expected_proof and all(type(proof[key]) is type(value) for key, value in expected_proof.items()), 'IMAGE_SOURCE_PROOF')
    read_context(directory, expected)
    receipt = dict(status='purchase-image-built-not-deployed', image=image_id, parentImage=PARENT,
        inputSha256=expected, proof=proof, imagesBuilt=1, mobileBuilds=0, deploymentReady=False)
    with receipt_path.open('x', encoding='utf-8', newline='\n') as output:
        json.dump(receipt, output, sort_keys=True)
        output.write('\n')
    return receipt


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['check', 'build'])
    parser.add_argument('directory')
    parser.add_argument('inputs_sha256')
    parser.add_argument('--receipt')
    args = parser.parse_args()
    try:
        require((args.mode == 'build') == bool(args.receipt), 'IMAGE_RECEIPT_ARGUMENT')
        result = check(args.directory, args.inputs_sha256) if args.mode == 'check' else build(args.directory, args.inputs_sha256, args.receipt)
        print(json.dumps(result))
    except (ValueError, OSError, subprocess.TimeoutExpired, KeyError) as error:
        code = str(error) if isinstance(error, ValueError) and str(error).replace('_', '').isupper() else 'IMAGE_PREPARATION_FAILED'
        print(json.dumps(dict(status='purchase-image-preparation-failed', code=code, deploymentReady=False)))
        raise SystemExit(1)
