"""Pure composition runtime derivation from the live mainline-ai runtime.

Changes exactly: the API image and the engine (agent) image in the template, the management web bundle
(served contract, built from one committed source), the edge's pinned web manifest, the start validator's
mounted web pins, the release root, the template's edge launcher pin and the template binding. Schema,
credentials, release launchers other than the edge, the API environment and every other service are unchanged.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/mainline-ai-20261017-v1'
AFTER = '/srv/ido-mobile-candidate-v1/composition-20261018-v1'
PARENT = '645b42082864fbae73ded5fa16f42358b54bcfb1663c002df2cb13bc42c76c2e'
OLD_TEMPLATE = '4ad4431d413e3a6e2b824447b1cc756c9d662afa9ea5de50d6cb3c59c8e60a96'
OLD_IMAGE = 'sha256:29140edc215c535f2a15320700c4fe6f29196d223c8a4166bafd0ed48a3bdb0b'
IMAGE = 'sha256:b8aec4ae4e5cf7b74c5d0e369e6936c7cdadbdaee1b989beb94df1336ce0aed4'  # observed build receipt 2026-10-18
OLD_AGENT_IMAGE = 'sha256:ba9864869e301d3b1cc14641df792b4792f806ede6f7f6846564b3712e632b71'
AGENT_IMAGE = 'sha256:08656fe13077471d475fbb31a518987682ed40c052b856173cc18c86b7ef3109'  # observed build receipt 2026-10-18
IMAGE_SOURCE = 'be287b5ebc3cb6f32a39d543696b9330679c9f4c'
OLD_WEB = '82b5bf4cc6a6b8bf645ea950f884437a8a4413a62fb23906e1ecdad000df1cb9'
SOURCE = None  # Web source commit; set by prepare-switch from the built web manifest.
WEB = None  # Built web manifest (ido-purchase-management-web-v1); set by prepare-switch.
WEB_SOURCE = None  # Patched purchase source manifest; set by prepare-switch.
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
WEB_FILES = None  # File count of the built web; set by prepare-switch from the built web manifest.


def require(ok, code='MAINLINE_AI_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'MAINLINE_AI_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'MAINLINE_AI_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def served_web(web_read):
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged."""
    raw = web_read('management-web-manifest.json')
    require(WEB is not None and sha(raw) == WEB, 'MAINLINE_AI_WEB_MANIFEST_CHANGED')
    built = json.loads(raw)
    require(built['format'] == 'ido-purchase-management-web-v1' and built['sourceManifestSha256'] == WEB_SOURCE
            and built['sourceCommits'] == dict(baseline=SOURCE, pricing=SOURCE)
            and built['basePath'] == '/manage/' and built['environment']['VITE_APP_RUNTIME_MODE'] == 'staging'
            and len(built['files']) == WEB_FILES, 'MAINLINE_AI_WEB_SCOPE')
    web = {}
    for row in built['files']:
        safe(row['path']); require(row['path'] not in web, 'MAINLINE_AI_WEB_DUPLICATE')
        content = web_read(row['path'])
        require(pin(content) == {k: row[k] for k in ('bytes', 'sha256')}, 'MAINLINE_AI_WEB_CHANGED')
        web[row['path']] = content
    served = copy.deepcopy(built); served.update(format='ido-management-web-v1', origin='https://staging.fcztcx.com')
    web['management-web-manifest.json'] = canonical(served)
    return web


def derive(read, web_read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'MAINLINE_AI_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 100, 'MAINLINE_AI_PARENT_SCOPE')
    require(WEB_FILES is not None, 'MAINLINE_AI_WEB_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'MAINLINE_AI_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'MAINLINE_AI_LIVE_WEB_CHANGED')
    web = served_web(web_read)
    files = {n: b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items() if not n.startswith('management-web/')}
    files.update({'management-web/' + n: b for n, b in web.items()})
    new_web = sha(web['management-web-manifest.json'])
    require(new_web != OLD_WEB and files[EDGE].count(OLD_WEB.encode()) == 1, 'MAINLINE_AI_EDGE_WEB_PIN')
    files[EDGE] = files[EDGE].replace(OLD_WEB.encode(), new_web.encode())

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'MAINLINE_AI_RELEASE_ROOT')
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
    require(len(nodes) == 1, 'MAINLINE_AI_MOUNTED_WEB_PINS')
    files[name] = literal(text, nodes[0], {n: pin(b) for n, b in sorted(web.items())}).encode()

    name = 'runtime/linux-runtime-template.json'
    original_raw = current[name]
    require(sha(original_raw) == OLD_TEMPLATE, 'MAINLINE_AI_TEMPLATE_CHANGED')
    original = json.loads(original_raw.replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    services = template['compose']['services']
    require(template == original and services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE, 'MAINLINE_AI_TEMPLATE_SCOPE')
    # The only service changes: the two image identities. Environment, mounts and limits stay byte-equal.
    services['api']['image'], services['agent']['image'] = IMAGE, AGENT_IMAGE
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[EDGE]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'MAINLINE_AI_EDGE_LAUNCHER')
            launcher.update(pin(files[EDGE]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'MAINLINE_AI_LAUNCHER_CHANGED')
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'], restored['compose']['services']['agent']['image'] = OLD_IMAGE, OLD_AGENT_IMAGE
    for launcher in restored['launchers']:
        if launcher['name'] == 'remote-edge.mjs': launcher.update(pin(current[EDGE]))
    require(restored == original, 'MAINLINE_AI_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'MAINLINE_AI_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['mainlineAi']['image'] == OLD_IMAGE and parent['mainlineAi']['agentImage'] == OLD_AGENT_IMAGE
            and parent['mainlineAi']['servedWebManifestSha256'] == OLD_WEB and SOURCE is not None, 'MAINLINE_AI_PARENT_IMAGE_CHANGED')
    manifest['compositionRelease'] = dict(imageSourceCommit=IMAGE_SOURCE, webSourceCommit=SOURCE, image=IMAGE, previousImage=OLD_IMAGE,
        agentImage=AGENT_IMAGE, previousAgentImage=OLD_AGENT_IMAGE, builtWebManifestSha256=WEB, webSourceManifestSha256=WEB_SOURCE,
        servedWebManifestSha256=new_web, previousServedWebManifestSha256=OLD_WEB, manufacturingBoundary=True, designZones=True,
        storeZoneEditor=True, smsAlertsEnabled=False, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'MAINLINE_AI_STALE_RUNTIME_ROOT')
    return files
