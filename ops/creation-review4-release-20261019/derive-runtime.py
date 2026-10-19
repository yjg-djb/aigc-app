"""Pure creation-review-4 runtime derivation from the live creation-review-3 runtime.

Changes exactly: the API image and the engine (agent) image in the template, the release root, the template binding,
and the relocation of runtime paths. The management web, the edge (its pinned web and media routes), the start
validator's mounted web pins, schema, credentials, the API environment and every other service are unchanged.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review3-20261019-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review4-20261019-v1'
PARENT = '3b2d8f06f1e8ecbe5915e36d77ecb57d05e737e2f2d279ed0ca5af47ad74bed6'
OLD_TEMPLATE = '2ddd47aa9c2f835e5b63c8c7149feb896537e27a76ab2de26994719d25f6e016'
OLD_IMAGE = 'sha256:9d07acf1bd3403b75039b80499e5d386817268e4cdef85d1682a1bc689021ece'
IMAGE = 'sha256:48f7401d25ef57ace06de176e07fa212c1b10a34814c426805ef910c35c8d528'  # observed creation-review-4 build receipt 2026-10-19
OLD_AGENT_IMAGE = 'sha256:778932704149262d2a6bc9fcde57bcd1a312a1ef3e8da9508e1656f8f76aa746'
AGENT_IMAGE = 'sha256:dcd5a8530a1e81623de0e7e2c4537236117d7f211d5e6255f5c87e97286e7ff7'  # observed creation-review-4 build receipt 2026-10-19
IMAGE_SOURCE = '8154460aabc750d949d02ba5b64d5514fb26305e'
WEB_SERVED = '1bf10ce0fb8f23af07751eb24513c149b3d7c633f29eb472d48c8af6f06687d1'  # Unchanged served web (photos-fix, kept by every release since).
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'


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
    require(files[EDGE] == current[EDGE], 'REVIEW_EDGE_WOULD_CHANGE')

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'REVIEW_RELEASE_ROOT')
    files[name] = literal(text, nodes[0].value, ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()

    name = 'runtime/linux-runtime-template.json'
    require(sha(current[name]) == OLD_TEMPLATE, 'REVIEW_TEMPLATE_CHANGED')
    original = json.loads(current[name].replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    services = template['compose']['services']
    require(template == original and services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE, 'REVIEW_TEMPLATE_SCOPE')
    # The only service changes: the two image identities. Environment, mounts and limits stay byte-equal.
    services['api']['image'], services['agent']['image'] = IMAGE, AGENT_IMAGE
    for launcher in template['launchers']:
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'], restored['compose']['services']['agent']['image'] = OLD_IMAGE, OLD_AGENT_IMAGE
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['creationReview3Release']['image'] == OLD_IMAGE and parent['creationReview3Release']['agentImage'] == OLD_AGENT_IMAGE
            and parent['creationReview3Release']['servedWebManifestSha256'] == WEB_SERVED, 'REVIEW_PARENT_IMAGE_CHANGED')
    manifest['creationReview4Release'] = dict(imageSourceCommit=IMAGE_SOURCE, image=IMAGE, previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE,
        previousAgentImage=OLD_AGENT_IMAGE, servedWebManifestSha256=WEB_SERVED, webChanged=False, edgeChanged=False, aiWorkerNotGating=True,
        passCausesLogged=True, compositionOffLoop=True, fastThreads=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
