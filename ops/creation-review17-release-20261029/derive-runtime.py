"""Pure creation-review-17 runtime derivation from the live creation-review-16 runtime.

Changes exactly: the API image in the template (the engine image stays), the management web bundle (served contract,
built from one committed source: store sign-in without a one-time code), the edge's pinned web manifest and the
template's edge launcher pin, the start validator's mounted web pins, the release root, the template binding and the
relocation of runtime paths. The edge's routes (including creation-review-13's model-card policy), the migration ledger,
credentials, the API environment (including VIEWING_HISTORY_ENABLED) and every other service are unchanged. The login
service's store settings live in its database, not in these files; the switch changes them (identity.py).
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review16-20261028-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review17-20261029-v1'
PARENT = '240804596a83d2cb020286b4bc54f6bda53f463764276bf30cd3a49dcfeb8d68'
OLD_TEMPLATE = '508908ab70df30f23cf0c9a37788de8e2e94112904c29a8260eb1e694865df92'
OLD_IMAGE = 'sha256:4e433b3821ffd89daec92a523d1eb3ebfd5e8d771ed4a03c9b0e832e11131678'
IMAGE = 'sha256:c01444a95e1a3fe95fc3b23f73d5fbfa32282e997f85a1e034fb1be977763196'  # observed creation-review-17 build receipt 2026-10-29
OLD_AGENT_IMAGE = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.
IMAGE_SOURCE = 'a43d184f3657a0a4fcdef963b225dea3b7ae0710'
OLD_WEB = 'b8df50371460f49629269cdeac7b30fb82419a4f4f300678827983187ad7a14f'  # Live served web (creation-review-16).
SOURCE = None  # Web source commit; set by prepare-switch from the built web manifest.
WEB = None  # Built web manifest (ido-purchase-management-web-v1); set by prepare-switch.
WEB_SOURCE = None  # Purchase source manifest the web was built from; set by prepare-switch.
WEB_FILES = None  # File count of the built web; set by prepare-switch.
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
# The edge as creation-review-13 left it: the model card already has the image policy.
CARD_ROUTE = rb'system-models\/[a-f0-9-]{36}\/(?:content|card)|'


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


def served_web(web_read):
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged (as creation-review-12)."""
    raw = web_read('management-web-manifest.json')
    require(WEB is not None and sha(raw) == WEB, 'REVIEW_WEB_MANIFEST_CHANGED')
    built = json.loads(raw)
    require(built['format'] == 'ido-purchase-management-web-v1' and built['sourceManifestSha256'] == WEB_SOURCE
            and built['sourceCommits'] == dict(baseline=SOURCE, pricing=SOURCE)
            and built['basePath'] == '/manage/' and built['environment']['VITE_APP_RUNTIME_MODE'] == 'staging'
            and len(built['files']) == WEB_FILES, 'REVIEW_WEB_SCOPE')
    web = {}
    for row in built['files']:
        safe(row['path']); require(row['path'] not in web, 'REVIEW_WEB_DUPLICATE')
        content = web_read(row['path'])
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'REVIEW_WEB_CHANGED')
        web[row['path']] = content
    served = copy.deepcopy(built); served.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served)
    return web


def derive(read, web_read):
    require(IMAGE is not None and IMAGE != OLD_IMAGE and IMAGE_SOURCE is not None, 'REVIEW_IMAGE_UNSET')
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'REVIEW_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 102, 'REVIEW_PARENT_SCOPE')
    require(WEB_FILES is not None and SOURCE is not None, 'REVIEW_WEB_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'REVIEW_LIVE_WEB_CHANGED')
    require(current[EDGE].count(CARD_ROUTE) == 1, 'REVIEW_EDGE_ROUTES_CHANGED')
    web = served_web(web_read)
    # The old web is replaced whole; every runtime file moves to the new root.
    files = {n: b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items() if not n.startswith('management-web/')}
    files.update({'management-web/' + n: b for n, b in web.items()})
    new_web = sha(web['management-web-manifest.json'])
    require(new_web != OLD_WEB and files[EDGE].count(OLD_WEB.encode()) == 1, 'REVIEW_EDGE_WEB_PIN')
    # Only the edge's pinned web manifest changes; its routes and media bounds stay byte-equal.
    files[EDGE] = files[EDGE].replace(OLD_WEB.encode(), new_web.encode())

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'REVIEW_RELEASE_ROOT')
    files[name] = literal(text, nodes[0].value, ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()

    # The start validator pins every mounted web byte on its own; update that literal, never disable it.
    name = 'runtime/linux-start.py'; text = files[name].decode()
    previous = {n.removeprefix('management-web/'): pin(b) for n, b in current.items() if n.startswith('management-web/')}
    nodes = []
    for node in ast.walk(ast.parse(text)):
        if isinstance(node, ast.Dict):
            try:
                if ast.literal_eval(node) == previous: nodes.append(node)
            except (ValueError, TypeError):
                continue
    require(len(nodes) == 1, 'REVIEW_MOUNTED_WEB_PINS')
    files[name] = literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()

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
    require(parent['creationReview16Release']['image'] == OLD_IMAGE and parent['creationReview16Release']['agentImage'] == OLD_AGENT_IMAGE
            and parent['creationReview16Release']['servedWebManifestSha256'] == OLD_WEB, 'REVIEW_PARENT_IMAGE_CHANGED')
    manifest['creationReview17Release'] = dict(imageSourceCommit=IMAGE_SOURCE, webSourceCommit=SOURCE, image=IMAGE, previousImage=OLD_IMAGE,
        agentImage=AGENT_IMAGE, previousAgentImage=OLD_AGENT_IMAGE, builtWebManifestSha256=WEB, webSourceManifestSha256=WEB_SOURCE,
        servedWebManifestSha256=new_web, previousServedWebManifestSha256=OLD_WEB, webChanged=True, agentChanged=False, edgeRoutesChanged=False,
        storePasswordSignIn=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
