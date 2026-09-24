"""Explicit, offline server image build. Never switches services or installs schema."""
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path, PurePosixPath

BASES = {
    'api': 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d',
    'agent': 'sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c',
}


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def verify_delivery(root, expected):
    require(re.fullmatch(r'[a-f0-9]{64}', expected) is not None, 'DELIVERY_PIN_REQUIRED')
    raw = (root / 'delivery.json').read_bytes()
    require(hashlib.sha256(raw).hexdigest() == expected, 'DELIVERY_PIN_MISMATCH')
    delivery = json.loads(raw)
    require(delivery['format'] == 'ido-designer-flow-delivery-v1', 'DELIVERY_FORMAT')
    require(re.fullmatch(r'[a-f0-9]{40}', delivery['sourceCommit']) is not None, 'SOURCE_COMMIT')
    require(set(delivery['roles']) == set(BASES), 'IMAGE_ROLE_SET')
    for role, base in BASES.items():
        entry = delivery['roles'][role]
        require(entry['baseImage'] == base, 'IMAGE_BASE_MISMATCH')
        require(entry['baseTag'] == f'ido-designer-flow-{role}-base:{delivery["sourceCommit"][:12]}', 'IMAGE_BASE_TAG')
    found = set()
    for path in root.rglob('*'):
        require(not path.is_symlink(), 'DELIVERY_LINK_REFUSED')
        if path.is_file():
            found.add(path.relative_to(root).as_posix())
    require(found == set(delivery['files']) | {'delivery.json'}, 'DELIVERY_FILE_SET')
    for name, item in delivery['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name, 'DELIVERY_PATH')
        raw = (root / name).read_bytes()
        require({'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()} == item, 'DELIVERY_FILE_CHANGED')
    for role in BASES:
        require(delivery['files'][f'{role}/designer-flow-source.json']['sha256']
                == delivery['roles'][role]['manifestSha256'], 'OVERLAY_MANIFEST_PIN')
    edge = delivery['edgeSourcePatch']
    require(edge['manifest'] == 'edge-source-patch/manifest.json'
            and edge['manifestSha256'] == delivery['files'][edge['manifest']]['sha256']
            and edge['requiresObservedParentSourceDerivation'] is True
            and edge['imageBuilt'] is False, 'EDGE_MANIFEST_PIN')
    return delivery


def command(args, *, allowed_failure=False):
    result = subprocess.run(['docker', *args], capture_output=True, text=True, check=False)
    require(allowed_failure or result.returncode == 0, 'OFFLINE_DOCKER_OPERATION_FAILED')
    return result


def inspect(identity):
    result = command(['image', 'inspect', identity])
    values = json.loads(result.stdout)
    require(len(values) == 1, 'IMAGE_INSPECT_INVALID')
    return values[0]


def build(root, delivery, role, receipt):
    require(not receipt.exists(), 'BUILD_RECEIPT_ALREADY_EXISTS')
    entry = delivery['roles'][role]
    base = inspect(entry['baseImage'])  # No pull or install fallback.
    require(base['Id'] == entry['baseImage'], 'LOCAL_BASE_MISMATCH')
    existing = command(['image', 'inspect', entry['baseTag']], allowed_failure=True)
    if existing.returncode == 0:
        require(json.loads(existing.stdout)[0]['Id'] == base['Id'], 'BASE_TAG_COLLISION')
    else:
        command(['image', 'tag', base['Id'], entry['baseTag']])
    iid = receipt.with_suffix('.iid')
    require(not iid.exists(), 'BUILD_IID_ALREADY_EXISTS')
    command(['build', '--network=none', '--pull=false', '--iidfile', str(iid), str(root / role)])
    image_id = iid.read_text().strip()
    require(re.fullmatch(r'sha256:[a-f0-9]{64}', image_id) is not None, 'BUILT_IMAGE_ID_INVALID')
    built = inspect(image_id)
    layers = base['RootFS']['Layers']
    require(built['RootFS']['Layers'][:len(layers)] == layers, 'IMAGE_BASE_LAYERS_CHANGED')
    for key in ('Entrypoint', 'Cmd', 'Env', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes'):
        require(built['Config'].get(key) == base['Config'].get(key), 'IMAGE_RUNTIME_CONFIG_CHANGED')
    executable = 'node' if role == 'api' else 'python'
    args = ['/app/verify-api.mjs'] if role == 'api' else ['-B', '/app/verify-agent.py']
    result = command(['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
                      '--security-opt=no-new-privileges', '--entrypoint', executable, image_id, *args])
    verification = json.loads(result.stdout.strip())
    require(verification['status'] == 'offline-image-verified'
            and verification['sourceCommit'] == delivery['sourceCommit'], 'IMAGE_VERIFICATION_FAILED')
    record = {'status': 'offline-image-built-not-deployed', 'role': role, 'image': image_id,
                  'baseImage': base['Id'], 'sourceCommit': delivery['sourceCommit'], 'verification': verification,
                  'paidCalls': 0, 'mobileBuilds': 0, 'schemaInstalled': False, 'runtimeSwitched': False}
    with receipt.open('x', encoding='utf-8') as stream:
        json.dump(record, stream, sort_keys=True)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('role', choices=tuple(BASES))
    parser.add_argument('--delivery-sha256', required=True)
    args = parser.parse_args()
    root = Path(__file__).resolve().parent
    delivery = verify_delivery(root, args.delivery_sha256)
    receipt = root.parent / f'designer-flow-{args.role}-offline-build.json'
    print(json.dumps(build(root, delivery, args.role, receipt), sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError):
        raise SystemExit('DESIGNER_FLOW_OFFLINE_BUILD_FAILED; no runtime switch or schema install was attempted') from None
