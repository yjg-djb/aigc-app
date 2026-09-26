"""Derive a service-only repair from the host-confirmed 2026-09-24 runtime."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-display-20260927-v1'
PARENT = 'cd328d8df4e5138ce1c1e19daf1e0c29af3f4de89c54f9bf2b415a7c4c825f1b'
OLD_TEMPLATE = '666d9c755111c554990cabc988c409ff6726b1a2e8f8737caf1d950d07ed78ed'
SOURCE = '8b4cbee5a2d26c857f93b6a7360f417f3f8f3a0d'
ID = '34bcd68236c945dcaa6c181b1d505867'
SCHEMA = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
OLD_IMAGES = {
    'api': 'sha256:bbdcad0974d08394ff90d8e4d7f3b2074746314818a0792bdf2d4a934965cd99',
    'agent': 'sha256:0eaa6f7e149bac07fb7a669f1002cfa7273bb595a8da6f105a70e00cb1213426',
}
BASES = {
    'api': 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d',
    'agent': 'sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c',
}
IMAGES = {
    'api': 'sha256:9fd3cd9a68dbf61348476f7c97abee01c26b51e305dad140725566b16713c7e2',
    'agent': 'sha256:b7e3546f5391b9d898716d329771911dfd0e5f8fb7ca3b8a86cef12aff3e3626',
}


def require(ok, code='CREATION_DISPLAY_DERIVATION_REFUSED'):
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
    manifest['creationDisplayRepair'] = {'sourceCommit': SOURCE, 'images': IMAGES,
        'buildBaseImages': BASES, 'previousImages': OLD_IMAGES, 'schemaChecksum': SCHEMA,
        'schemaChanges': 0, 'paidCalls': 0, 'mobileBuilds': 0}
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'):
            compile(content, name, 'exec')
    return files
