"""Derive the fixed workspace rollout from the host-confirmed native runtime."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/native-admission-20260927-v1'
AFTER = '/srv/ido-mobile-candidate-v1/designer-workspace-20261001-v1'
PARENT = '3e75f106b4aea03c3322acdfa2389c1cba0cf65675a719d4527edd1ae8bad3da'
OLD_TEMPLATE = '7c52d60d4b46dea47055b843247855bcda93d4a35a889eb67a53d34c72877824'
SOURCE = 'fc06ed76c98b7c72bf79a0f83b9e37302a7f4a10'
OPERATION = 'workspace-switch-20261001-v1'
IMAGE_SOURCES = {'api': SOURCE, 'agent': '10905c01259115560bdbbef504c2ee669dee1717'}
ID = '34bcd68236c945dcaa6c181b1d505867'
SCHEMA = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
GENERATION_SCHEMA = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
OLD_IMAGES = {
    'api': 'sha256:4bd765730726335c4ee44470c0d8b41908b0582b1ddeb11083722fe493e7f5fe',
    'agent': 'sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626',
}
BASES = OLD_IMAGES.copy()
IMAGES = {
    'api': 'sha256:7c06e9ebbfc4758b529ae6634d74611dc1a777b3fbc1dcb2fef8c7fd0f7a4e89',
    'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
}


def require(ok, code='WORKSPACE_DERIVATION_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def derive(read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['newTemplateSha256'] == OLD_TEMPLATE)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name)
        content = read(name)
        require(pin(content) == expected, 'PARENT_FILE_CHANGED')
        # Keep web assets byte-identical; only relocate runtime-bound paths.
        files[name] = content if name.startswith('management-web/') else content.replace(BEFORE.encode(), AFTER.encode())
    release = files['runtime/linux-release.py'].decode()
    nodes = [n for n in ast.walk(ast.parse(release)) if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
            ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    literal = ast.get_source_segment(release, nodes[0].value)
    require(release.count(literal) == 1)
    files['runtime/linux-release.py'] = release.replace(literal,
        repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    template = json.loads(files['runtime/linux-runtime-template.json'])
    original = copy.deepcopy(template)
    for role, image in IMAGES.items():
        require(template['compose']['services'][role]['image'] == OLD_IMAGES[role])
        template['compose']['services'][role]['image'] = image
    require(template['compose']['services']['api']['environment']['AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED'] == 'true')
    restored = copy.deepcopy(template)
    for item in template['launchers']:
        require(pin(files['release/' + ID + '/' + item['name']]) ==
                {key: item[key] for key in ('bytes', 'sha256')}, 'LAUNCHER_BYTES_CHANGED')
    for role, image in OLD_IMAGES.items():
        restored['compose']['services'][role]['image'] = image
    require(restored == original, 'UNEXPECTED_RUNTIME_CHANGE')
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_template = sha(files['runtime/linux-runtime-template.json'])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT,
                    oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['workspaceDelivery'] = {'sourceCommit': SOURCE, 'images': IMAGES,
        'imageSources': IMAGE_SOURCES, 'policyVersion': '2026-09-27-v4',
        'buildBaseImages': BASES, 'previousImages': OLD_IMAGES, 'schemaChecksum': SCHEMA,
        'additiveSchema': 'designer_workspace', 'paidCalls': 0, 'mobileBuilds': 0}
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'):
            compile(content, name, 'exec')
    return files
