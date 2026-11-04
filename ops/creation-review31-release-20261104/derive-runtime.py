"""Review31: the API image only, to the flattened image of the live one (proven file-for-file equal by the flatten job,
fc8f9dade); the API environment (CROWDFUNDING_ENABLED kept), the management web (creation-review-30's), the engine, the
edge, the native sign-in plugin and setup, the migration ledger and every other service are unchanged. Only the API
image, the release root, the template binding and the relocation of runtime paths change.
"""
import ast, copy, hashlib, json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review30-20261104-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review31-20261104-v1'
PARENT = '842821480726cc290d617271d5c3271caa3ede22f9b8a8b8aff94a64482489f4'
OLD_TEMPLATE = '7dc3ea8546ce6f24bc74311d5a36caed7ff9a6ceef97ea715ff9df56a6b46fcd'
OLD_IMAGE = 'sha256:a1109e6fbf3d5221858767b4af0b21955148b264837e1a05c289a9d87128d717'  # Live API image (creation-review-28, kept to 30).
IMAGE = 'sha256:447b1357990a2bcc63c86f461fda55bc09a9ee214d9a4cd8093a778198894d14'  # Its flattened image (observed flatten receipt 2026-11-04).
OLD_AGENT_IMAGE = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.
FLAG = 'CROWDFUNDING_ENABLED'  # Set by review28 and kept.
IMAGE_SOURCE = 'd01921cbe34776ab22710714dea3a5c6a25d6183'  # Source of the live API image; the flat image has the same files.
WEB = '348fd267fca772e0eba41a34d0c7af13e4e5f938483c527c1c2edd806db29367'  # Live served web (creation-review-30); unchanged.
OLD_WEB = WEB  # The switch's plan names both sides; they are the same served web.
SOURCE = 'a13efee62'  # Source of that served web (creation-review-30), recorded only.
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
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 107, 'REVIEW_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == WEB, 'REVIEW_LIVE_WEB_CHANGED')
    prior = parent['creationReview30Release']
    require(prior['image'] == OLD_IMAGE and prior['agentImage'] == OLD_AGENT_IMAGE and prior['imageSourceCommit'] == IMAGE_SOURCE
            and prior['servedWebManifestSha256'] == WEB and prior['crowdfundingEnabled'] is True and prior['scopedManagementCss'] is True
            and sha(current[JAR]) == parent['creationReview18Release']['pluginSha256']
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
    require(services['api']['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE
            and services['api']['environment'].get(FLAG) == 'true', 'REVIEW_TEMPLATE_SCOPE')
    require(services['api']['environment'].get('MOBILE_NATIVE_ACCOUNTS_URL') == ACCOUNTS_URL, 'REVIEW_ACCOUNTS_URL_CHANGED')
    # The only service change: the API image. Environment, mounts, limits and the engine stay equal.
    services['api']['image'] = IMAGE
    for launcher in template['launchers']:
        path = 'release/' + ID + '/' + launcher['name']
        require(pin(current[path]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
        launcher.update(pin(files[path]))
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    for launcher in restored['launchers']:
        launcher.update(pin(current['release/' + ID + '/' + launcher['name']]))
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['creationReview31Release'] = dict(imageSourceCommit=IMAGE_SOURCE, image=IMAGE, previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE,
        previousAgentImage=OLD_AGENT_IMAGE, servedWebManifestSha256=WEB, imageChanged=True, flattenedImage=True, flattenedFrom=OLD_IMAGE,
        webChanged=False, agentChanged=False, edgeRoutesChanged=False, nativeAuthConfigurationChanged=False, pluginChanged=False,
        internalAccountsUrl=ACCOUNTS_URL, crowdfunding=True, crowdfundingEnabled=True, crowdfundingBackOffice=True, scopedManagementCss=True,
        schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name not in ('ai-deployment-manifest.json', JAR):
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
