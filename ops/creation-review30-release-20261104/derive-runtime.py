"""Review30: the management web only (its Tailwind scan scoped to the files the back office reaches: first-screen CSS
184,174 -> 60,889 bytes, every rule the back office uses kept in order; pages and behaviour unchanged).

Changes exactly: the management web bundle (served contract, built from one committed source), the edge's pinned web
manifest and the template's edge launcher pin, the start validator's mounted web pins, the release root, the template
binding and the relocation of runtime paths. The API image (review28's), its environment (CROWDFUNDING_ENABLED kept),
the engine, the edge's routes, the native sign-in plugin and setup, the migration ledger and every other service are
unchanged.
"""
import ast, copy, hashlib, json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review29-20261104-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review30-20261104-v1'
PARENT = '8a44aa0f4875a710ef00694275503eb5677cda7495480818ea9f7c286efb65e0'
OLD_TEMPLATE = '7d6dae9a8b2e6e03d68cf9175b90570e15ac46692709d1d3a4f3de180d2b4454'
OLD_IMAGE = 'sha256:a1109e6fbf3d5221858767b4af0b21955148b264837e1a05c289a9d87128d717'  # Live API image (creation-review-28, kept by 29).
IMAGE = OLD_IMAGE  # Unchanged by this release: the web talks to the live review28 API.
OLD_AGENT_IMAGE = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.
FLAG = 'CROWDFUNDING_ENABLED'  # Set by review28 and kept.
IMAGE_SOURCE = 'd01921cbe34776ab22710714dea3a5c6a25d6183'  # Source of the live review28 API image.
OLD_WEB = '3b1c5319cab72383e5000056d7c129970f7c3b9987bdace8ae25e28add142343'  # Live served web (creation-review-29).
SOURCE = None  # Web source commit; set by prepare-switch from the built web manifest.
WEB = None  # Built web manifest (ido-purchase-management-web-v1); set by prepare-switch.
WEB_SOURCE = None  # Purchase source manifest the web was built from; set by prepare-switch.
WEB_FILES = None  # File count of the built web; set by prepare-switch.
ID = '34bcd68236c945dcaa6c181b1d505867'
ACCOUNTS_URL = 'http://identity:8080/mobile-candidate/auth'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
JAR, SETUP = 'release/' + ID + '/ido-native-auth.jar', 'release/' + ID + '/ido-native-setup.json'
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
    """Built bundle -> the management serving contract the live edge consumes; asset bytes unchanged (as creation-review-17)."""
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
    require(IMAGE == OLD_IMAGE and IMAGE_SOURCE is not None, 'REVIEW_IMAGE_CHANGED')
    require(WEB_FILES is not None and SOURCE is not None, 'REVIEW_WEB_SCOPE')
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'REVIEW_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 107, 'REVIEW_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == OLD_WEB, 'REVIEW_LIVE_WEB_CHANGED')
    prior = parent['creationReview29Release']
    require(prior['crowdfundingBackOffice'] is True and prior['webChanged'] is True, 'REVIEW_PARENT_IMAGE_CHANGED')
    require(prior['image'] == OLD_IMAGE and prior['agentImage'] == OLD_AGENT_IMAGE and prior['imageSourceCommit'] == IMAGE_SOURCE
            and prior['servedWebManifestSha256'] == OLD_WEB and prior['crowdfundingEnabled'] is True
            and sha(current[JAR]) == parent['creationReview18Release']['pluginSha256']
            and sha(current[SETUP]) == parent['creationReview18Release']['setupSha256'], 'REVIEW_PARENT_IMAGE_CHANGED')
    require(current[EDGE].count(CARD_ROUTE) == 1, 'REVIEW_EDGE_ROUTES_CHANGED')
    web = served_web(web_read)
    # The old web is replaced whole; every other runtime file moves to the new root (the plugin jar stays byte-equal).
    files = {n: (b if n == JAR else b.replace(BEFORE.encode(), AFTER.encode())) for n, b in current.items() if not n.startswith('management-web/')}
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
    template = copy.deepcopy(original)
    services = template['compose']['services']
    require(services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE
            and services['api']['environment'].get(FLAG) == 'true', 'REVIEW_TEMPLATE_SCOPE')
    # Set by review27 and kept: the account clients reach the identity admin API on the backend network.
    require(services['api']['environment'].get('MOBILE_NATIVE_ACCOUNTS_URL') == ACCOUNTS_URL, 'REVIEW_ACCOUNTS_URL_CHANGED')
    # No service changes: only the launcher pins follow their relocated (and, for the edge, re-pinned) files.
    for launcher in template['launchers']:
        path = 'release/' + ID + '/' + launcher['name']
        require(pin(current[path]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
        launcher.update(pin(files[path]))
    restored = copy.deepcopy(template)
    for launcher in restored['launchers']:
        launcher.update(pin(current['release/' + ID + '/' + launcher['name']]))
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['creationReview30Release'] = dict(imageSourceCommit=IMAGE_SOURCE, webSourceCommit=SOURCE, image=IMAGE, previousImage=OLD_IMAGE,
        agentImage=AGENT_IMAGE, previousAgentImage=OLD_AGENT_IMAGE, builtWebManifestSha256=WEB, webSourceManifestSha256=WEB_SOURCE,
        servedWebManifestSha256=new_web, previousServedWebManifestSha256=OLD_WEB, imageChanged=False, webChanged=True, agentChanged=False,
        edgeRoutesChanged=False, nativeAuthConfigurationChanged=False, pluginChanged=False, internalAccountsUrl=ACCOUNTS_URL,
        crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True, scopedManagementCss=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name not in ('ai-deployment-manifest.json', JAR):
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
