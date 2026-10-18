"""Pure photos-fix runtime derivation from the live composition runtime.

Changes exactly: the API image (store product photos) and the engine image (creation fix) in the template, the
management web bundle (served contract, built from one committed source), the edge's pinned web manifest and its
media route list (store product photos get the same 8 MiB / 30 s bound as the other media reads), the start
validator's mounted web pins, the release root, the template's edge launcher pin and the template binding. Schema,
credentials, release launchers other than the edge, the API environment and every other service are unchanged.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/composition-20261018-v1'
AFTER = '/srv/ido-mobile-candidate-v1/photos-fix-20261018-v1'
PARENT = 'd58e0706f277b38fdd5b170fb5283f5b30cd9d752444ac44a20263cc58162930'
OLD_TEMPLATE = 'e6e3111cfb898c7a4e0b81d652f1ac57853c7c44c584f8a5482120c45d3d1fc7'
OLD_IMAGE = 'sha256:b8aec4ae4e5cf7b74c5d0e369e6936c7cdadbdaee1b989beb94df1336ce0aed4'
IMAGE = 'sha256:418cef803d5f207c1da3f43ca62081379a3b03e5224d6d280b7da63060b2f9e1'  # observed store-photos build receipt 2026-10-18
OLD_AGENT_IMAGE = 'sha256:08656fe13077471d475fbb31a518987682ed40c052b856173cc18c86b7ef3109'
AGENT_IMAGE = 'sha256:c0314aa8f239e37f900d0458f6c6dee987a48695b4d0a3df8e0893f3a619fad6'  # observed creation-fix build receipt 2026-10-18
API_SOURCE = '17d74072f8370d7dc2d31e0e26979b6e13035d54'
AGENT_SOURCE = 'aa70dd364d9d20e9c0b526a8bd6dd933d8986a9f'
OLD_WEB = 'b0a3748fd1fc4b8eb92a2103e9af5d91bb24bb4deddd1fff46c33d57ac1d5dcc'
SOURCE = None  # Web source commit; set by prepare-switch from the built web manifest.
WEB = None  # Built web manifest (ido-purchase-management-web-v1); set by prepare-switch.
WEB_SOURCE = None  # Patched purchase source manifest; set by prepare-switch.
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
WEB_FILES = None  # File count of the built web; set by prepare-switch from the built web manifest.
# The edge's media-read predicate: GET API reads it names get 8 MiB / 30 s and private caching; all else 1 MiB / 8 s.
EDGE_MEDIA = b'function B(e,r){let s=e.path.split("?",1)[0];return r==="GET"&&e.service==="api"&&/^\\/api\\/ai\\/(?:'
EDGE_MEDIA_PHOTOS = (b'function B(e,r){let s=e.path.split("?",1)[0];return r==="GET"&&e.service==="api"&&('
    b'/^\\/api\\/store-product-photos\\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\/[a-f0-9]{64}\\.(?:jpg|png|webp)$/u.test(s)||'
    b'/^\\/api\\/ai\\/(?:')
EDGE_MEDIA_END = b'$/u.test(s)}function G(e,r)'
EDGE_MEDIA_END_PHOTOS = b'$/u.test(s))}function G(e,r)'


def require(ok, code='PHOTOS_FIX_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'PHOTOS_FIX_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'PHOTOS_FIX_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def served_web(web_read):
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged."""
    raw = web_read('management-web-manifest.json')
    require(WEB is not None and sha(raw) == WEB, 'PHOTOS_FIX_WEB_MANIFEST_CHANGED')
    built = json.loads(raw)
    require(built['format'] == 'ido-purchase-management-web-v1' and built['sourceManifestSha256'] == WEB_SOURCE
            and built['sourceCommits'] == dict(baseline=SOURCE, pricing=SOURCE)
            and built['basePath'] == '/manage/' and built['environment']['VITE_APP_RUNTIME_MODE'] == 'staging'
            and len(built['files']) == WEB_FILES, 'PHOTOS_FIX_WEB_SCOPE')
    web = {}
    for row in built['files']:
        safe(row['path']); require(row['path'] not in web, 'PHOTOS_FIX_WEB_DUPLICATE')
        content = web_read(row['path'])
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'PHOTOS_FIX_WEB_CHANGED')
        web[row['path']] = content
    served = copy.deepcopy(built); served.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served)
    return web


def edge_media(edge):
    """Store product photos (up to 6 MB uploads) are media reads, not 1 MiB API answers."""
    require(edge.count(EDGE_MEDIA) == 1 and edge.count(EDGE_MEDIA_END) == 1 and b'store-product-photos' not in edge, 'PHOTOS_FIX_EDGE_MEDIA_ROUTES')
    start, end = edge.index(EDGE_MEDIA), edge.index(EDGE_MEDIA_END)
    require(start < end and edge[start:end].count(b'$/u.test(s)') == 0, 'PHOTOS_FIX_EDGE_MEDIA_ROUTES')
    return edge.replace(EDGE_MEDIA, EDGE_MEDIA_PHOTOS).replace(EDGE_MEDIA_END, EDGE_MEDIA_END_PHOTOS)


def derive(read, web_read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'PHOTOS_FIX_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 100, 'PHOTOS_FIX_PARENT_SCOPE')
    require(WEB_FILES is not None, 'PHOTOS_FIX_WEB_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'PHOTOS_FIX_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'PHOTOS_FIX_LIVE_WEB_CHANGED')
    web = served_web(web_read)
    files = {n: b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items() if not n.startswith('management-web/')}
    files.update({'management-web/' + n: b for n, b in web.items()})
    new_web = sha(web['management-web-manifest.json'])
    require(new_web != OLD_WEB and files[EDGE].count(OLD_WEB.encode()) == 1, 'PHOTOS_FIX_EDGE_WEB_PIN')
    files[EDGE] = edge_media(files[EDGE].replace(OLD_WEB.encode(), new_web.encode()))

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'PHOTOS_FIX_RELEASE_ROOT')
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
    require(len(nodes) == 1, 'PHOTOS_FIX_MOUNTED_WEB_PINS')
    files[name] = literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()

    name = 'runtime/linux-runtime-template.json'
    original_raw = current[name]
    require(sha(original_raw) == OLD_TEMPLATE, 'PHOTOS_FIX_TEMPLATE_CHANGED')
    original = json.loads(original_raw.replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    services = template['compose']['services']
    require(template == original and services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE, 'PHOTOS_FIX_TEMPLATE_SCOPE')
    # The only service changes: the two image identities. Environment, mounts and limits stay byte-equal.
    services['api']['image'], services['agent']['image'] = IMAGE, AGENT_IMAGE
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[EDGE]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'PHOTOS_FIX_EDGE_LAUNCHER')
            launcher.update(pin(files[EDGE]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'PHOTOS_FIX_LAUNCHER_CHANGED')
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'], restored['compose']['services']['agent']['image'] = OLD_IMAGE, OLD_AGENT_IMAGE
    for launcher in restored['launchers']:
        if launcher['name'] == 'remote-edge.mjs': launcher.update(pin(current[EDGE]))
    require(restored == original, 'PHOTOS_FIX_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'PHOTOS_FIX_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['compositionRelease']['image'] == OLD_IMAGE and parent['compositionRelease']['agentImage'] == OLD_AGENT_IMAGE
            and parent['compositionRelease']['servedWebManifestSha256'] == OLD_WEB and SOURCE is not None, 'PHOTOS_FIX_PARENT_IMAGE_CHANGED')
    manifest['photosFixRelease'] = dict(apiSourceCommit=API_SOURCE, agentSourceCommit=AGENT_SOURCE, webSourceCommit=SOURCE, image=IMAGE,
        previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE, previousAgentImage=OLD_AGENT_IMAGE, builtWebManifestSha256=WEB,
        webSourceManifestSha256=WEB_SOURCE, servedWebManifestSha256=new_web, previousServedWebManifestSha256=OLD_WEB,
        storeProductPhotos=True, edgePhotoMediaRoute=True, creationFix=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'PHOTOS_FIX_STALE_RUNTIME_ROOT')
    return files
