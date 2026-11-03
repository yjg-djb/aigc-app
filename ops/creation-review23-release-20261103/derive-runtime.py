"""Review23: only the API image and runtime root/bindings change; preserve the live review22 login integration."""
import ast, copy, hashlib, json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review22-20261103-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review23-20261103-v1'
PARENT = '44e5a1df6fbce7205ce8711ee296aed428d0af0eb96b4b72df3014bceb1071ec'
OLD_TEMPLATE = '648b58d370d07934e780d36aaad58ca8a580514c31e879cea9b3e3586059cb14'
OLD_IMAGE = 'sha256:9cc701f2ca6ecadd2c38881adcd22af1a56e09c6d91143fdd50f9064b707a93a'
IMAGE = 'sha256:b2852441611ab981444dfbb73e0dc3d82760399676845e2363f6b07653d41ec0'  # observed creation-review-23 build receipt 2026-11-03
OLD_AGENT_IMAGE = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.
IMAGE_SOURCE = '8873c4c589f4048a5f497fd6b117ed109eba9b4c'
WEB = '0414f4c9ab9bc13204229fd9766bd470c6ad5c866398af41db028db8615af3ab'  # Live served web (creation-review-17); unchanged.
OLD_WEB = WEB  # The switch's plan names both sides; they are the same served web.
SOURCE = '8938ee47a214ea493184f4775f2b6c2cc88a9eca'  # Source commit of that served web (creation-review-17).
ID = '34bcd68236c945dcaa6c181b1d505867'
ACCOUNTS_URL = 'http://identity:8080/mobile-candidate/auth'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
JAR, SETUP = 'release/' + ID + '/ido-native-auth.jar', 'release/' + ID + '/ido-native-setup.json'

def require(ok, code='REVIEW_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))
def bind(source, target): return {'bind': {'create_host_path': False}, 'read_only': True, 'source': source, 'target': target, 'type': 'bind'}


def safe(name):
    path = PurePosixPath(name)
    require(bool(name) and not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
            and '\\' not in name and ':' not in name, 'REVIEW_RUNTIME_PATH')


def literal(text, node, replacement):
    segment = ast.get_source_segment(text, node)
    require(segment is not None and text.count(segment) == 1, 'REVIEW_LITERAL_AMBIGUOUS')
    return text.replace(segment, repr(replacement))


def derive(read, unused=None):
    require(IMAGE is not None and IMAGE != OLD_IMAGE and IMAGE_SOURCE is not None, 'REVIEW_IMAGE_UNSET')
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'REVIEW_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 104, 'REVIEW_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == WEB, 'REVIEW_LIVE_WEB_CHANGED')
    prior = parent['creationReview22Release']
    require(prior['image'] == OLD_IMAGE and prior['agentImage'] == OLD_AGENT_IMAGE
            and prior['servedWebManifestSha256'] == WEB and sha(current[JAR]) == parent['creationReview18Release']['pluginSha256']
            and sha(current[SETUP]) == parent['creationReview18Release']['setupSha256'], 'REVIEW_PARENT_IMAGE_CHANGED')
    files = {n: (b if n == JAR else b.replace(BEFORE.encode(), AFTER.encode())) for n, b in current.items()}
    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'REVIEW_RELEASE_ROOT')
    files[name] = literal(text, nodes[0].value, ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()
    name = 'runtime/linux-runtime-template.json'
    require(sha(current[name]) == OLD_TEMPLATE, 'REVIEW_TEMPLATE_CHANGED')
    original = json.loads(current[name].replace(BEFORE.encode(), AFTER.encode()))
    template = copy.deepcopy(original)
    services = template['compose']['services']
    require(services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE, 'REVIEW_TEMPLATE_SCOPE')
    services['api']['image'] = IMAGE
    # The account clients reach the identity admin API on the backend network (the public edge never routes /admin).
    require('MOBILE_NATIVE_ACCOUNTS_URL' not in services['api']['environment'], 'REVIEW_ACCOUNTS_URL_PRESENT')
    services['api']['environment']['MOBILE_NATIVE_ACCOUNTS_URL'] = ACCOUNTS_URL
    for launcher in template['launchers']:
        path = 'release/' + ID + '/' + launcher['name']
        require(pin(current[path]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
        launcher.update(pin(files[path]))
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    del restored['compose']['services']['api']['environment']['MOBILE_NATIVE_ACCOUNTS_URL']
    for launcher in restored['launchers']:
        launcher.update(pin(current['release/' + ID + '/' + launcher['name']]))
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['creationReview23Release'] = dict(imageSourceCommit=IMAGE_SOURCE, image=IMAGE, previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE,
        previousAgentImage=OLD_AGENT_IMAGE, servedWebManifestSha256=WEB, webChanged=False, agentChanged=False, edgeRoutesChanged=False,
        phoneDisplayProtected=True, authRetentionLifecycle=True, nativeAuthConfigurationChanged=False, pluginChanged=False, internalAccountsUrl=ACCOUNTS_URL,
        schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name not in ('ai-deployment-manifest.json', JAR):
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
