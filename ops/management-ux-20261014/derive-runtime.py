"""Pure management-ux runtime derivation from the live management-link runtime.

Web-only: the API image stays exactly the live one. Changes exactly: the management web
bundle (served contract), the edge's pinned web manifest, the start validator's mounted web
pins, the release root, the template launcher pin and the template binding. No writes or services.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/management-link-20261014-v1'
AFTER = '/srv/ido-mobile-candidate-v1/management-ux-20261014-v1'
PARENT = '28810f5fdadeb0b7f18d9e54347e4e89bde9fefc0549ef716d8310c415f52ab2'
OLD_TEMPLATE = '648dccb8e7c083176ba8fd57853542a04d14871bd5ab116c5d394eb375fec2cb'
IMAGE = 'sha256:d08d0d6401f7a6c38c9854283fda89d1460b4a5910f0253d43054d0e8c7fd6ea'
OLD_IMAGE = IMAGE  # Web-only switch: the live API image is kept.
SOURCE = '4ca24918aba95fd06560fec5e0699993e0d5bfbf'
FIX = '1168002c7827505f98590eef729b7199be14e378'
OVERLAY_COMMIT = 'bf9c31b431533a81ebe1d4fc746d8410ac229ce5'  # ops/management-ux-20261014/overlay
OLD_WEB = 'bb18c9ac479c220974f4e6d7fba2674c62295a47771e1b02433c5117662fabe2'
WEB = None  # Built web manifest (ido-purchase-management-web-v1); set by prepare-switch.
WEB_SOURCE = None  # Patched purchase source manifest; set by prepare-switch.
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'


def require(ok, code='MANAGEMENT_UX_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'MANAGEMENT_UX_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'MANAGEMENT_UX_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def served_web(web_read):
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged."""
    raw = web_read('management-web-manifest.json')
    require(WEB is not None and sha(raw) == WEB, 'MANAGEMENT_UX_WEB_MANIFEST_CHANGED')
    built = json.loads(raw)
    require(built['format'] == 'ido-purchase-management-web-v1' and built['sourceManifestSha256'] == WEB_SOURCE
            and built['basePath'] == '/manage/' and built['environment']['VITE_APP_RUNTIME_MODE'] == 'staging'
            and len(built['files']) == 43, 'MANAGEMENT_UX_WEB_SCOPE')
    web = {}
    for row in built['files']:
        safe(row['path']); require(row['path'] not in web, 'MANAGEMENT_UX_WEB_DUPLICATE')
        content = web_read(row['path'])
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'MANAGEMENT_UX_WEB_CHANGED')
        web[row['path']] = content
    served = copy.deepcopy(built); served.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served)
    return web


def derive(read, web_read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'MANAGEMENT_UX_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 89, 'MANAGEMENT_UX_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'MANAGEMENT_UX_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'MANAGEMENT_UX_LIVE_WEB_CHANGED')
    web = served_web(web_read)
    files = {n: b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items() if not n.startswith('management-web/')}
    files.update({'management-web/' + n: b for n, b in web.items()})
    new_web = sha(web['management-web-manifest.json'])
    require(files[EDGE].count(OLD_WEB.encode()) == 1, 'MANAGEMENT_UX_EDGE_WEB_PIN')
    files[EDGE] = files[EDGE].replace(OLD_WEB.encode(), new_web.encode())

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'MANAGEMENT_UX_RELEASE_ROOT')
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
    require(len(nodes) == 1, 'MANAGEMENT_UX_MOUNTED_WEB_PINS')
    files[name] = literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()

    name = 'runtime/linux-runtime-template.json'
    original_raw = current[name]
    require(sha(original_raw) == OLD_TEMPLATE, 'MANAGEMENT_UX_TEMPLATE_CHANGED')
    original = json.loads(original_raw.replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    require(template == original and template['compose']['services']['api']['image'] == OLD_IMAGE, 'MANAGEMENT_UX_TEMPLATE_SCOPE')
    template['compose']['services']['api']['image'] = IMAGE
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[EDGE]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'MANAGEMENT_UX_EDGE_LAUNCHER')
            launcher.update(pin(files[EDGE]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'MANAGEMENT_UX_LAUNCHER_CHANGED')
    restored = copy.deepcopy(template); restored['compose']['services']['api']['image'] = OLD_IMAGE
    for launcher in restored['launchers']:
        if launcher['name'] == 'remote-edge.mjs': launcher.update(pin(current[EDGE]))
    require(restored == original, 'MANAGEMENT_UX_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'MANAGEMENT_UX_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['managementLink']['image'] == IMAGE, 'MANAGEMENT_UX_PARENT_IMAGE_CHANGED')
    manifest['managementUx'] = dict(overlayCommit=OVERLAY_COMMIT, image=IMAGE, imageChanged=False,
        builtWebManifestSha256=WEB, webSourceManifestSha256=WEB_SOURCE, servedWebManifestSha256=new_web,
        previousServedWebManifestSha256=OLD_WEB, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'MANAGEMENT_UX_STALE_RUNTIME_ROOT')
    return files
