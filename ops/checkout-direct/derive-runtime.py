"""Pure API-image-only derivation from the observed purchase runtime."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/purchase-edge-repair-20261006-v1'
AFTER = '/srv/ido-mobile-candidate-v1/checkout-direct-20261007-v2'
PARENT = '50823ab84ffb1b6ab7701294303d164896aafe39283fb74524ad17d314dc781b'
OLD_TEMPLATE = 'b1b3b73a4ce04ef6ab748fbbe0426094c36f7e8b6348b74b392475229c27ac3a'
IMAGE = 'sha256:c06a7158e693b88e07ea7bed5cf8cb2438927f0462fe6ad19aa4bb810d20165c'
OLD_IMAGE = 'sha256:99fd3afdf5fe15a91d35dd9fe2a25240a9161d60a1c4aa3cb86e53561d73d6a7'
SOURCE = 'f99aaf3d9ce4cf4e04933289ff167bb4a092f05f'
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'

def require(ok, code='CHECKOUT_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))

def derive(read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'CHECKOUT_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 89)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
                and '\\' not in name and ':' not in name, 'CHECKOUT_RUNTIME_PATH')
        content = read(name)
        require(pin(content) == expected, 'CHECKOUT_PARENT_FILE_CHANGED')
        files[name] = content if name.startswith('management-web/') else content.replace(BEFORE.encode(), AFTER.encode())
    text = files['runtime/linux-release.py'].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
            ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    literal = ast.get_source_segment(text, nodes[0].value)
    require(text.count(literal) == 1)
    files['runtime/linux-release.py'] = text.replace(literal,
        repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    # Relocate mounted public paths; all other template values stay unchanged.
    original_raw = read('runtime/linux-runtime-template.json')
    require(sha(original_raw) == OLD_TEMPLATE)
    original = json.loads(original_raw.replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files['runtime/linux-runtime-template.json'])
    require(template == original and template['compose']['services']['api']['image'] == OLD_IMAGE)
    template['compose']['services']['api']['image'] = IMAGE
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    require(restored == original, 'CHECKOUT_UNEXPECTED_TEMPLATE_CHANGE')
    for item in template['launchers']:
        require(pin(files['release/' + ID + '/' + item['name']]) ==
                {key: item[key] for key in ('bytes', 'sha256')}, 'CHECKOUT_LAUNCHER_CHANGED')
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_template = sha(files['runtime/linux-runtime-template.json'])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT,
                    oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['checkoutDirectRepair'] = dict(sourceCommit=SOURCE, image=IMAGE, previousImage=OLD_IMAGE,
        schemaChanges=0, databaseWrites=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'CHECKOUT_STALE_RUNTIME_ROOT')
    return files
