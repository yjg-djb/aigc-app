"""Pure web-only runtime derivation from the live mainline v2 runtime.

Changes exactly: the management web bundle (served contract, built from one committed source), the edge's
pinned web manifest, the start validator's mounted web pins, the release root, the template's edge launcher
pin and the template binding. The API image, schema, database and services are unchanged.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/mainline-20261014-v2'
AFTER = '/srv/ido-mobile-candidate-v1/mainline-web-20261015-v1'
PARENT = 'ab5d370f9056131917074fca04f99720e6f63b24e25e0b3c7dd0ea3c581a106b'
OLD_TEMPLATE = '068ef68dceee13a99cd4d52b10931d650f7850fb6466b344a1a40f72ea288880'
IMAGE = 'sha256:8c93ee43c40f6e4232132019d0616ba4966b98914d859151142a84ed26821f35'
OLD_IMAGE = IMAGE  # Web-only switch: the live mainline API image is kept.
OLD_WEB = '3d3143ebaa43cb68251a34f2f3356128e28006dfea80cc86e5e66050a302f30e'
SOURCE = None  # Web source commit; set by prepare-switch from the built web manifest.
WEB = None  # Built web manifest (ido-purchase-management-web-v1); set by prepare-switch.
WEB_SOURCE = None  # Patched purchase source manifest; set by prepare-switch.
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'


def require(ok, code='MAINLINE_WEB_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'MAINLINE_WEB_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'MAINLINE_WEB_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def served_web(web_read):
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged."""
    raw = web_read('management-web-manifest.json')
    require(WEB is not None and sha(raw) == WEB, 'MAINLINE_WEB_MANIFEST_CHANGED')
    built = json.loads(raw)
    require(built['format'] == 'ido-purchase-management-web-v1' and built['sourceManifestSha256'] == WEB_SOURCE
            and built['sourceCommits'] == dict(baseline=SOURCE, pricing=SOURCE)
            and built['basePath'] == '/manage/' and built['environment']['VITE_APP_RUNTIME_MODE'] == 'staging'
            and len(built['files']) == 51, 'MAINLINE_WEB_SCOPE')
    web = {}
    for row in built['files']:
        safe(row['path']); require(row['path'] not in web, 'MAINLINE_WEB_DUPLICATE')
        content = web_read(row['path'])
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'MAINLINE_WEB_CHANGED')
        web[row['path']] = content
    served = copy.deepcopy(built); served.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served)
    return web


def derive(read, web_read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'MAINLINE_WEB_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 100, 'MAINLINE_WEB_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'MAINLINE_WEB_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'MAINLINE_WEB_LIVE_WEB_CHANGED')
    web = served_web(web_read)
    files = {n: b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items() if not n.startswith('management-web/')}
    files.update({'management-web/' + n: b for n, b in web.items()})
    new_web = sha(web['management-web-manifest.json'])
    require(new_web != OLD_WEB and files[EDGE].count(OLD_WEB.encode()) == 1, 'MAINLINE_WEB_EDGE_WEB_PIN')
    files[EDGE] = files[EDGE].replace(OLD_WEB.encode(), new_web.encode())

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'MAINLINE_WEB_RELEASE_ROOT')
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
    require(len(nodes) == 1, 'MAINLINE_WEB_MOUNTED_WEB_PINS')
    files[name] = literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()

    name = 'runtime/linux-runtime-template.json'
    original_raw = current[name]
    require(sha(original_raw) == OLD_TEMPLATE, 'MAINLINE_WEB_TEMPLATE_CHANGED')
    original = json.loads(original_raw.replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    require(template == original and template['compose']['services']['api']['image'] == IMAGE, 'MAINLINE_WEB_TEMPLATE_SCOPE')
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[EDGE]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'MAINLINE_WEB_EDGE_LAUNCHER')
            launcher.update(pin(files[EDGE]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'MAINLINE_WEB_LAUNCHER_CHANGED')
    restored = copy.deepcopy(template)
    for launcher in restored['launchers']:
        if launcher['name'] == 'remote-edge.mjs': launcher.update(pin(current[EDGE]))
    require(restored == original, 'MAINLINE_WEB_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'MAINLINE_WEB_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['mainline']['image'] == IMAGE and OLD_IMAGE == IMAGE and SOURCE is not None, 'MAINLINE_WEB_PARENT_IMAGE_CHANGED')
    manifest['mainlineWeb'] = dict(webSourceCommit=SOURCE, image=IMAGE, imageChanged=False,
        builtWebManifestSha256=WEB, webSourceManifestSha256=WEB_SOURCE, servedWebManifestSha256=new_web,
        previousServedWebManifestSha256=OLD_WEB, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'MAINLINE_WEB_STALE_RUNTIME_ROOT')
    return files
