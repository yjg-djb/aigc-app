"""Build only the two fixed server images. No runtime switch, schema or provider calls."""
import argparse
import hashlib
import json
import os
import re
import socket
import subprocess
from pathlib import Path, PurePosixPath

ID = '34bcd68236c945dcaa6c181b1d505867'
PARENTS = {
    'api': ('sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe',
            '7fe4a77f5535d1bf018301d8f11d2cbf49194e34', 'fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10'),
    'agent': ('sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626',
              '8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d', '10905c01259115560bdbbef504c2ee669dee1717'),
}
GENERATION = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
WORKSPACE = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
DOCKER = ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock']


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def read(path):
    require(not any(p.is_symlink() for p in [path, *path.parents]) and path.is_file(), 'SOURCE_PATH')
    with path.open('rb') as stream:
        raw = stream.read(2 * 1024**2 + 1)
    require(0 < len(raw) <= 2 * 1024**2, 'SOURCE_SIZE')
    return raw


def verify_delivery(root, digest):
    raw = read(root / 'delivery.json')
    require(pin(raw)['sha256'] == digest, 'DELIVERY_DIGEST')
    delivery = json.loads(raw)
    require(delivery['format'] == 'ido-workspace-image-inputs-v1', 'DELIVERY_FORMAT')
    require(set(delivery['roles']) == set(PARENTS), 'DELIVERY_ROLES')
    found = set()
    for path in root.rglob('*'):
        require(not path.is_symlink(), 'DELIVERY_LINK')
        if path.is_file():
            found.add(path.relative_to(root).as_posix())
        else:
            require(path.is_dir(), 'DELIVERY_TYPE')
    require(found == set(delivery['files']) | {'delivery.json'}, 'DELIVERY_FILES')
    for name, expected in delivery['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name, 'DELIVERY_PATH')
        require(pin(read(root / name)) == expected, 'DELIVERY_FILE_DIGEST')
    for role, (parent, baseline, source) in PARENTS.items():
        entry = delivery['roles'][role]
        require((entry['parentImage'], entry['baselineCommit'], entry['sourceCommit'])
                == (parent, baseline, source), 'SOURCE_SCOPE')
        require(entry['baseTag'] == 'ido-workspace-' + role + '-base:' + source[:12], 'BASE_TAG')
    return delivery


def docker(args, *, timeout=60, allow_failure=False):
    result = subprocess.run(DOCKER + args, capture_output=True, text=True, timeout=timeout, check=False)
    require(allow_failure or result.returncode == 0, 'DOCKER_OPERATION_FAILED')
    return result


def inspect(image):
    values = json.loads(docker(['image', 'inspect', image]).stdout)
    require(len(values) == 1, 'IMAGE_INSPECT')
    return values[0]


def proof(role, image, source, new):
    command = ['node', '/app/verify-api.mjs'] if role == 'api' else ['python', '-B', '/app/verify-agent.py']
    result = docker(['run', '--rm', '--network=none', '--read-only', '--cap-drop=ALL',
        '--security-opt=no-new-privileges', '--pids-limit=128', '--entrypoint', command[0], image, *command[1:]])
    value = json.loads(result.stdout)
    require(value['status'] == 'offline-image-verified' and value['role'] == role
            and value['sourceCommit'] == source and value['runtimeStarted'] is False
            and value['paidCalls'] == 0, 'IMAGE_PROOF')
    expected_count = (522 if new else 511) if role == 'api' else 143
    require(value['files'] == expected_count, 'SOURCE_COUNT')
    if role == 'api':
        require(value['schemaChecksum'] == GENERATION and value['databaseWrites'] == 0, 'GENERATION_SCHEMA')
        if new:
            require(value['workspaceSchemaChecksum'] == WORKSPACE and value['workspaceOperatorVerified'] is True,
                    'WORKSPACE_SCHEMA')
    return value


def build(root, delivery, role):
    parent_id, baseline, source = PARENTS[role]
    entry = delivery['roles'][role]
    receipt = root.parent / (role + '-build-receipt.json')
    iid = root.parent / (role + '-build.iid')
    require(not receipt.exists() and not receipt.is_symlink() and not iid.exists() and not iid.is_symlink(),
            'BUILD_ALREADY_ATTEMPTED_PRESERVE_RECEIPTS')
    parent = inspect(parent_id)
    require(parent['Id'] == parent_id, 'PARENT_IMAGE')
    proof(role, parent_id, baseline, False)
    existing = docker(['image', 'inspect', entry['baseTag']], allow_failure=True)
    if existing.returncode == 0:
        require(json.loads(existing.stdout)[0]['Id'] == parent_id, 'BASE_TAG_COLLISION')
    else:
        # Fixed cached parent ID; never fetch an external image.
        docker(['image', 'tag', parent_id, entry['baseTag']])
    print(json.dumps({'status': 'workspace-image-building', 'role': role}), flush=True)
    log = root.parent / (role + '-build.log')
    with log.open('x', encoding='utf-8') as stream:
        result = subprocess.run(DOCKER + ['build', '--network=none', '--pull=false', '--iidfile', str(iid),
            str(root / role)], stdout=stream, stderr=subprocess.STDOUT, text=True, timeout=900, check=False)
    require(result.returncode == 0, 'IMAGE_BUILD_FAILED_PRESERVE_LOG')
    image = read(iid).decode().strip()
    require(re.fullmatch('sha256:[a-f0-9]{64}', image) is not None, 'IMAGE_ID')
    built = inspect(image)
    layers = parent['RootFS']['Layers']
    require(built['RootFS']['Layers'][:len(layers)] == layers, 'IMAGE_PARENT_LAYERS')
    for key in ('Entrypoint', 'Cmd', 'Env', 'User', 'WorkingDir', 'Healthcheck', 'ExposedPorts', 'Volumes'):
        require(built['Config'].get(key) == parent['Config'].get(key), 'IMAGE_RUNTIME_CONFIG')
    verification = proof(role, image, source, True)
    value = {'status': 'workspace-image-built-not-deployed', 'role': role, 'image': image,
        'parentImage': parent_id, 'sourceCommit': source, 'verification': verification,
        'databaseWrites': 0, 'paidCalls': 0, 'mobileBuilds': 0, 'runtimeSwitched': False}
    with receipt.open('x', encoding='utf-8') as stream:
        json.dump(value, stream, sort_keys=True)
    print(json.dumps(value, sort_keys=True), flush=True)
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--delivery-sha256', required=True)
    args = parser.parse_args()
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'WRONG_HOST')
    root = Path(__file__).resolve().parent
    delivery = verify_delivery(root, args.delivery_sha256)
    # Inspect only public container fields. No env/credential access, stop or restart commands.
    fmt = '{{json .Image}} {{json .State.Running}} {{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}}'
    for role, (parent, _, _) in PARENTS.items():
        raw = docker(['inspect', '--type', 'container', '--format', fmt,
                      'ido-mobile-candidate-v1-' + ID + '-' + role]).stdout.strip()
        require(raw == json.dumps(parent) + ' true ' + json.dumps(ID), 'LIVE_PARENT_CHANGED')
    result = {role: build(root, delivery, role)['image'] for role in PARENTS}
    print(json.dumps({'status': 'workspace-images-ready-not-deployed', 'images': result,
        'runtimeSwitched': False, 'schemaInstalled': False, 'paidCalls': 0, 'mobileBuilds': 0}), flush=True)


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        code = str(error)
        if not re.fullmatch('[A-Z_]{1,100}', code):
            code = type(error).__name__
        raise SystemExit('WORKSPACE_IMAGE_BUILD_STOPPED: ' + code + '; preserve directory and logs; runtime unchanged') from None
