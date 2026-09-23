"""Pure, agent-image-only successor of the observed managed-model v3 runtime."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath
import re

BEFORE = '/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v3'
AFTER = '/srv/ido-mobile-candidate-v1/display-stability-20260923-v1'
PARENT = '632db549147ffbe0842cde43bc1cf243c89d05d33051749e92feaca1b3ac1a44'
API = 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
BASE = 'sha256:d52d25e1d01b3d77027ab9bc75f0042eca043e7eabcbff2f2142aa16f2869211'
SOURCE = 'a8f69175c'  # resolved to a full commit by preparation
PATCHES = ('app/agents/presentation.py', 'app/skills/presentation.py',
           'app/models/providers/ark.py', 'app/models/providers/ark_contract.py')


def require(ok):
    if ok is not True:
        raise ValueError('DISPLAY_REPAIR_REFUSED')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def derive(read, image, source, patch_pins):
    require(re.fullmatch(r'sha256:[a-f0-9]{64}', image) is not None and image != BASE)
    require(re.fullmatch(r'[a-f0-9]{40}', source) is not None and set(patch_pins) == set(PATCHES))
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT)
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name)
        content = read(name)
        require(pin(content) == expected)
        files[name] = (content.replace(BEFORE.encode(), AFTER.encode())
                       if name.endswith(('.py', '.json', '.mjs'))
                       and not name.startswith('management-web/') else content)
    release = files['runtime/linux-release.py'].decode()
    nodes = [node for node in ast.walk(ast.parse(release)) if isinstance(node, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in node.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
            ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    files['runtime/linux-release.py'] = release.replace(ast.get_source_segment(release, nodes[0].value),
        repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    template = json.loads(files['runtime/linux-runtime-template.json'])
    require(template['compose']['services']['agent']['image'] == BASE
            and template['compose']['services']['api']['image'] == API)
    template['compose']['services']['agent']['image'] = image
    files['runtime/linux-runtime-template.json'] = canonical(template)
    old_pin = parent['newTemplateSha256'].encode()
    require(files['runtime/linux-runtime.py'].count(old_pin) == 1)
    new_pin = sha(files['runtime/linux-runtime-template.json'])
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(old_pin, new_pin.encode())
    result = copy.deepcopy(parent)
    result.update(destination=AFTER, parentManifestSha256=PARENT,
                  oldTemplateSha256=parent['newTemplateSha256'], newTemplateSha256=new_pin)
    # No image archive is delivered: a four-file layer is built offline on the pinned base.
    result['images'].pop('agent-image.tar', None)
    result['displayRepair'] = dict(sourceCommit=source, baseImage=BASE, agentImage=image,
        patches=patch_pins, schemaChanges=0, paidCalls=0, catalogApplied=False)
    result['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(result)
    for name, content in files.items():
        if name.endswith('.py'):
            compile(content, name, 'exec')
    return files
