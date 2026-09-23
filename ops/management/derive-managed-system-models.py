"""Pure managed-model runtime derivation. Database activation remains an explicit operation."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/ai-operations-repair-20260923-v1'
AFTER = '/srv/ido-mobile-candidate-v1/managed-system-models-20260923-v1'
PARENT = 'b3526999351a5f4e9e0efa0ee66c69166c39e0a8204fa10e8d446e65b87d18bf'
API = 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
AGENT = 'sha256:d52d25e1d01b3d77027ab9bc75f0042eca043e7eabcbff2f2142aa16f2869211'
# The recovered Agent image is retained; only API implementation changes.
IMAGE = dict(image=API, bytes=85749248, sha256='c329d089d5324531940eb4f5a383cc8cb2f5c9202dd6c9aec29e115aa454643d')
SOURCE = 'a203f32d46aaf85ff95cb9488507e09f2d0ac470'


def require(value):
    if value is not True: raise ValueError('AI_AGENT_REPAIR_DERIVATION_REFUSED')


def sha(raw): return hashlib.sha256(raw).hexdigest()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def derive(read, web_read=None):
    raw = read('ai-deployment-manifest.json'); require(sha(raw) == PARENT)
    parent = json.loads(raw); require(parent['destination'] == BEFORE and len(parent['files']) == 89)
    old = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name)
        old[name] = read(name); require(pin(old[name]) == expected)
    files = {name: content.replace(BEFORE.encode(), AFTER.encode())
             if name.endswith(('.py', '.mjs', '.json')) and not name.startswith('management-web/') else content
             for name, content in old.items()}
    release = files['runtime/linux-release.py'].decode()
    nodes = [n for n in ast.walk(ast.parse(release)) if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1)
    literal = ast.get_source_segment(release, nodes[0].value)
    require(ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    files['runtime/linux-release.py'] = release.replace(literal, repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    template = json.loads(files['runtime/linux-runtime-template.json']); baseline = copy.deepcopy(template)
    require(template['compose']['services']['api']['image'] == 'sha256:8191bb8a487a04271878e3fe59b374c2c5c3b206f9e5a4a013f269e619d27976')
    template['compose']['services']['api']['image'] = API
    require(template['compose']['services']['agent']['image'] == AGENT)
    require(template['compose']['services']['api']['environment']['APP_RELEASE_SHA'] == '1add9f39623040ee584253603476624e3a4c8769')
    template['compose']['services']['api']['environment']['APP_RELEASE_SHA'] = SOURCE
    restored = copy.deepcopy(template); restored['compose']['services']['api']['image'] = baseline['compose']['services']['api']['image']
    restored['compose']['services']['api']['environment']['APP_RELEASE_SHA'] = baseline['compose']['services']['api']['environment']['APP_RELEASE_SHA']
    require(restored == baseline)
    files['runtime/linux-runtime-template.json'] = canonical(template)
    old_pin = parent['newTemplateSha256'].encode(); require(files['runtime/linux-runtime.py'].count(old_pin) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(old_pin, sha(files['runtime/linux-runtime-template.json']).encode())
    result = copy.deepcopy(parent)
    result.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=parent['newTemplateSha256'],
                  newTemplateSha256=sha(files['runtime/linux-runtime-template.json']))
    result['images']['api-image.tar'] = IMAGE
    result['managedSystemModelRepair'] = dict(sourceCommit=SOURCE, apiImage=API, privateMediaExtension=1, paidCalls=0,
        existingActivationPreserved=True, originalMaintenanceExtended=False, displayAccepted=False)
    result['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(result)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
    return files

