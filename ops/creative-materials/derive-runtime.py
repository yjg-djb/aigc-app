"""Derive material candidate runtime from the exact deployed checkout runtime."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/checkout-direct-20261007-v2'
AFTER = '/srv/ido-mobile-candidate-v1/publication-materials-20261008-v1'
PARENT = '3b1b910b94ef1b0079c4272d4c7df8971ba2c8ef95f9ec29820ca60fe4e3de54'
OLD_TEMPLATE = '05cb61f8bc110cb32e344f63b956856d1b74bf5a39d478f4068ce4bd3ef74dd6'
IMAGE = 'sha256:432fbffe7d5fa16ceda838f61edb40d68abed8cf2549006b8395c9b50dcbcdf1'
OLD_IMAGE = 'sha256:c06a7158e693b88e07ea7bed5cf8cb2438927f0462fe6ad19aa4bb810d20165c'
SOURCE = '7f751dc3d6814ea4025114981e0b8dea9e6a800c'
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'

def require(ok, code='MATERIALS_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))

def derive(read, edge_source):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'MATERIALS_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 89)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
                and '\\' not in name and ':' not in name, 'MATERIALS_RUNTIME_PATH')
        content = read(name)
        require(pin(content) == expected, 'MATERIALS_PARENT_FILE_CHANGED')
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
    edge_key='release/'+ID+'/remote-edge.mjs'
    edge=files[edge_key].decode()
    marker='let f=U(l,t.method);'
    response='let x=g&&I.statusCode===200,u=await i(I,x?D:f.maxBytes);'
    require(edge.count(marker)==1 and edge.count(response)==1,'MATERIALS_EDGE_CONTEXT_CHANGED')
    require(edge_source.startswith(b'/** Stream only authorized material'), 'MATERIALS_EDGE_SOURCE_REQUIRED')
    helper=edge_source.decode().replace('export function ','function ').replace('export async function ','async function ')
    edge=helper+'\n'+edge.replace(marker,marker+"const materialPolicy=materialRequestPolicy(l,t.method);if(materialPolicy)f=materialPolicy;")
    edge=edge.replace(response,"if(materialByteRead(l,t.method)&&[200,206].includes(I.statusCode)){await streamMaterialResponse(I,o,t.method);m=!0;E();return}"+response)
    files[edge_key]=edge.encode()
    template['compose']['services']['api']['image'] = IMAGE
    require('CREATIVE_MATERIALS_ENABLED' not in template['compose']['services']['api']['environment'])
    template['compose']['services']['api']['environment']['CREATIVE_MATERIALS_ENABLED']='true'
    for launcher in template['launchers']:
        if launcher['name']=='remote-edge.mjs':launcher.update(pin(files[edge_key]))
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    del restored['compose']['services']['api']['environment']['CREATIVE_MATERIALS_ENABLED']
    for launcher in restored['launchers']:
        if launcher['name']=='remote-edge.mjs':launcher.update(pin(read(edge_key)))
    require(restored == original, 'MATERIALS_UNEXPECTED_TEMPLATE_CHANGE')
    for item in template['launchers']:
        require(pin(files['release/' + ID + '/' + item['name']]) ==
                {key: item[key] for key in ('bytes', 'sha256')}, 'MATERIALS_LAUNCHER_CHANGED')
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_template = sha(files['runtime/linux-runtime-template.json'])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT,
                    oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['publicationMaterials'] = dict(sourceCommit=SOURCE, image=IMAGE, previousImage=OLD_IMAGE,
        schemaChanges=2, additiveSchema=True, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'MATERIALS_STALE_RUNTIME_ROOT')
    return files
