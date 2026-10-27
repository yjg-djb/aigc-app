"""Pure creation-review-13 runtime derivation from the live creation-review-12 runtime.

Changes exactly: the API image in the template (the engine image stays), one edge media route (a model card,
/api/ai/system-models/:id/card, gets the same image byte budget, timeout and private cache policy as that model's
content) and the template's edge launcher pin, the release root, the template binding and the relocation of runtime
paths. The management web, the start validator's mounted web pins, every other edge route and bound, the migration
ledger, credentials, the API environment (including VIEWING_HISTORY_ENABLED) and every other service are unchanged.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review12-20261026-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review13-20261027-v1'
PARENT = '6934ebccc16059b9a427a2450656ea21e766bcea038196d1fd3914eb93ffdbb9'
OLD_TEMPLATE = '48af703107df3741c6440731bf2355024a8685887bd236fa8ca31e9d2b4c9c49'
OLD_IMAGE = 'sha256:e344c4266abe77eba527f8f9b42f96e0e43ed704e7b2edace4cbaeccd532ac13'
IMAGE = None  # The creation-review-13 API image; set from the observed build receipt before the switch is sealed.
OLD_AGENT_IMAGE = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.
IMAGE_SOURCE = None  # Release commit the API image was built from; set with IMAGE.
WEB_SERVED = 'dac72909c0ba8c0ef02ab10b6d7c67766144ead53dfe7e972d06caf483d6398d'  # Unchanged served web (creation-review-12).
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
# The one edge route change, the same text as ops/mobile-candidate/edge-response.ts in the release commit.
OLD_ROUTE = rb'system-models\/[a-f0-9-]{36}\/content|'
NEW_ROUTE = rb'system-models\/[a-f0-9-]{36}\/(?:content|card)|'


def require(ok, code='REVIEW_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'REVIEW_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'REVIEW_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def derive(read, web_read=None):
    """`web_read` is unused: this release carries no web (kept for the shared switch call shape)."""
    require(IMAGE is not None and IMAGE != OLD_IMAGE and IMAGE_SOURCE is not None, 'REVIEW_IMAGE_UNSET')
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'REVIEW_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 100, 'REVIEW_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == WEB_SERVED, 'REVIEW_LIVE_WEB_CHANGED')
    # The web bundle is served bytes, never relocated; every runtime file moves to the new root.
    files = {n: b if n.startswith('management-web/') else b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items()}
    require(files[EDGE] == current[EDGE], 'REVIEW_EDGE_ROOT_BOUND')
    # The edge changes in exactly one route: the model card joins the model content's image policy.
    require(current[EDGE].count(OLD_ROUTE) == 1 and NEW_ROUTE not in current[EDGE] and current[EDGE].count(b'(?:content|card)') == 0, 'REVIEW_EDGE_ROUTE_CHANGED')
    files[EDGE] = current[EDGE].replace(OLD_ROUTE, NEW_ROUTE)

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'REVIEW_RELEASE_ROOT')
    files[name] = literal(text, nodes[0].value, ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()

    name = 'runtime/linux-runtime-template.json'
    require(sha(current[name]) == OLD_TEMPLATE, 'REVIEW_TEMPLATE_CHANGED')
    original = json.loads(current[name].replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    services = template['compose']['services']
    require(template == original and services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE
            and services['api']['environment'].get('VIEWING_HISTORY_ENABLED') == 'true', 'REVIEW_TEMPLATE_SCOPE')
    # The only service change: the API image. Environment, mounts, limits and the engine stay byte-equal.
    services['api']['image'] = IMAGE
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[EDGE]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_EDGE_LAUNCHER')
            launcher.update(pin(files[EDGE]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    for launcher in restored['launchers']:
        if launcher['name'] == 'remote-edge.mjs': launcher.update(pin(current[EDGE]))
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['creationReview12Release']['image'] == OLD_IMAGE and parent['creationReview12Release']['agentImage'] == OLD_AGENT_IMAGE
            and parent['creationReview12Release']['servedWebManifestSha256'] == WEB_SERVED, 'REVIEW_PARENT_IMAGE_CHANGED')
    manifest['creationReview13Release'] = dict(imageSourceCommit=IMAGE_SOURCE, image=IMAGE, previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE,
        previousAgentImage=OLD_AGENT_IMAGE, servedWebManifestSha256=WEB_SERVED, webChanged=False, agentChanged=False,
        edgeRoutesChanged=True, edgeModelCardImagePolicy=True, previousEdgeSha256=sha(current[EDGE]), edgeSha256=sha(files[EDGE]),
        presentationStores=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
