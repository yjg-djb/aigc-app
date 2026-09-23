"""Pure successor of the failed continuous-AI delivery; no DB/provider changes."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/ai-operations-20260923-v1'
AFTER = '/srv/ido-mobile-candidate-v1/ai-operations-repair-20260923-v1'
PARENT = 'dace9e2bcf999662e206c9673edb18d1f4b9e879133de5cfcd4fd2648ce86855'
AGENT = 'sha256:d52d25e1d01b3d77027ab9bc75f0042eca043e7eabcbff2f2142aa16f2869211'
# API is retained directly from the pinned parent below; no API source rebuild.
IMAGE = dict(image=AGENT, bytes=90482688, sha256='5a88ab2c43184661c3f3aca22320c465c4ff58bf237662b48411aaea9ed70d1c')
SOURCE = '9ef5d6a258c1018b966aee5257bca8695a6bfb9d'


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
    require(template['compose']['services']['agent']['image'] == 'sha256:ff8ace176239eb0c57c2631f8fedc9085afc692dffbe1e9ab69cdcd1c2d11d7d')
    template['compose']['services']['agent']['image'] = AGENT
    restored = copy.deepcopy(template); restored['compose']['services']['agent']['image'] = baseline['compose']['services']['agent']['image']
    require(restored == baseline)
    files['runtime/linux-runtime-template.json'] = canonical(template)
    old_pin = parent['newTemplateSha256'].encode(); require(files['runtime/linux-runtime.py'].count(old_pin) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(old_pin, sha(files['runtime/linux-runtime-template.json']).encode())
    result = copy.deepcopy(parent)
    result.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=parent['newTemplateSha256'],
                  newTemplateSha256=sha(files['runtime/linux-runtime-template.json']))
    result['images']['agent-image.tar'] = IMAGE
    result['agentRuntimeRepair'] = dict(sourceCommit=SOURCE, agentImage=AGENT, schemaChanges=0, paidCalls=0,
        existingActivationPreserved=True, originalMaintenanceExtended=False, displayAccepted=False)
    result['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(result)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
    return files
