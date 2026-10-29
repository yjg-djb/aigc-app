"""Pure creation-review-18 runtime derivation from the live creation-review-17 runtime: the in-app sign-in.

Changes exactly:
- API: the image; TRUST_PROXY_HOPS=1 and MOBILE_NATIVE_AUTH_CONFIG_PATH; the server-only api.json mounted read-only.
- Login service: the reproducibly built plugin and the reviewed setup.json as release files mounted read-only,
  IDO_NATIVE_SETUP / IDO_NATIVE_SECRETS, and the server-only identity.json mounted read-only.
- Edge: for API requests only, X-Forwarded-For carries nginx's X-Real-IP (set from $remote_addr by the nginx step)
  instead of 127.0.0.1. Routes, limits and the served web are unchanged.
- Start validator: a branch that checks the two server-only mounts without ever copying or digesting them.
- Release root, template binding, launcher pins and relocation of runtime paths.
The management web, engine, migration ledger, credentials and every other service and setting are unchanged.
"""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/creation-review17-20261029-v1'
AFTER = '/srv/ido-mobile-candidate-v1/creation-review18-20261029-v1'
PARENT = '8b7a5bd8db43c96cc702d8940287b1524f742d0cd7d79df7a399d006d29abaed'
OLD_TEMPLATE = '69e0256034aee60bd7efd76906437ee405e70128f90ea476f6856cac52090c24'
OLD_IMAGE = 'sha256:c01444a95e1a3fe95fc3b23f73d5fbfa32282e997f85a1e034fb1be977763196'
IMAGE = 'sha256:40a802071a0d06eb5d541aa4d2cef1010d2cfe731f81a3ff616a67bb392016ad'  # observed creation-review-18 build receipt 2026-10-29
OLD_AGENT_IMAGE = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
AGENT_IMAGE = OLD_AGENT_IMAGE  # Unchanged by this release.
IMAGE_SOURCE = '8568ee8ad65ef2fda4f51d8d6c2af243a95950c4'
WEB = '0414f4c9ab9bc13204229fd9766bd470c6ad5c866398af41db028db8615af3ab'  # Live served web (creation-review-17); unchanged.
OLD_WEB = WEB  # The switch's plan names both sides; they are the same served web.
SOURCE = '8938ee47a214ea493184f4775f2b6c2cc88a9eca'  # Source commit of that served web (creation-review-17).
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'
EDGE = 'release/' + ID + '/remote-edge.mjs'
CARD_ROUTE = rb'system-models\/[a-f0-9-]{36}\/(?:content|card)|'
# The login-service plugin: byte-reproducible from PLUGIN_SOURCE (server/identity/keycloak-native, Maven, JDK 21).
PLUGIN_SOURCE = None  # Commit the jar is built from; set by prepare-switch from the sealed build record.
PLUGIN = None  # sha256 of that jar; set by prepare-switch from the sealed build record.
JAR, SETUP = 'release/' + ID + '/ido-native-auth.jar', 'release/' + ID + '/ido-native-setup.json'
SECRETS = '/etc/ido-mobile-native-auth/20261029-v1'
NATIVE_SETUP = dict(realm='ido-candidate-' + ID, mobileClient='ido-mobile', redirectUri='fcztcx://oauth/callback', gatewayClient='ido-native-gateway',
    accountsClient='ido-native-accounts', passwordPolicy='length(8) and maxLength(64) and regexPattern(^(?=.*[A-Za-z])(?=.*[0-9]).*$)', enabled=True)
API_ENVIRONMENT = dict(TRUST_PROXY_HOPS='1', MOBILE_NATIVE_AUTH_CONFIG_PATH='/run/mobile-native-auth/api.json')
IDENTITY_ENVIRONMENT = dict(IDO_NATIVE_SETUP='/opt/keycloak/conf/ido-native/setup.json', IDO_NATIVE_SECRETS='/opt/keycloak/conf/ido-native/secrets.json')
EDGE_HEADERS = b'let p=e.headers(t.headers,r.origin),g='
EDGE_CLIENT = (b'let p=e.headers(t.headers,r.origin);if(l.service==="api"){let a=t.headers["x-real-ip"];'
               b'if(typeof a==="string"&&/^[0-9a-fA-F:.]{2,45}$/u.test(a))p["x-forwarded-for"]=a}let g=')
START_GENERIC = '        spec = expected.get(PurePosixPath(mount["source"]).name)\n'
START_NATIVE = '''        if mount["source"] in ("''' + SECRETS + '''/api.json", "''' + SECRETS + '''/identity.json"):
            role, target = (("api", "/run/mobile-native-auth/api.json") if mount["source"].endswith("/api.json")
                            else ("identity", "/opt/keycloak/conf/ido-native/secrets.json"))
            require(service.get("labels", {}).get("io.ido.mobile-candidate-role") == role
                    and mount == {"type": "bind", "source": mount["source"], "target": target, "read_only": True,
                                  "bind": {"create_host_path": False}}, "START_NATIVE_AUTH_MOUNT_INVALID")
            matches = [item for item in container.get("Mounts", []) if item.get("Destination") == target]
            require(len(matches) == 1 and matches[0].get("Type") == "bind" and matches[0].get("Source") == mount["source"]
                    and matches[0].get("RW") is False, "START_NATIVE_AUTH_MOUNT_INSPECT_MISMATCH")
            # Server-only secrets: never copied out of the container or digested here; the switch checks owner and mode.
            continue
'''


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


def derive(read, plugin_read):
    require(IMAGE is not None and IMAGE != OLD_IMAGE and IMAGE_SOURCE is not None and PLUGIN is not None and PLUGIN_SOURCE is not None, 'REVIEW_IMAGE_UNSET')
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'REVIEW_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 102, 'REVIEW_PARENT_SCOPE')
    current = {}
    for name, expected in parent['files'].items():
        safe(name); content = read(name)
        require(pin(content) == expected, 'REVIEW_PARENT_FILE_CHANGED')
        current[name] = content
    require(sha(current['management-web/management-web-manifest.json']) == WEB, 'REVIEW_LIVE_WEB_CHANGED')
    require(current[EDGE].count(CARD_ROUTE) == 1 and current[EDGE].count(EDGE_HEADERS) == 1 and b'x-real-ip"]' not in current[EDGE], 'REVIEW_EDGE_ROUTES_CHANGED')
    plugin = plugin_read('ido-native-auth.jar')
    require(sha(plugin) == PLUGIN and plugin[:4] == b'PK\x03\x04', 'REVIEW_PLUGIN_CHANGED')
    require(JAR not in current and SETUP not in current, 'REVIEW_PLUGIN_ALREADY_PRESENT')

    # Every runtime file moves to the new root; the web bytes are unchanged.
    files = {n: b.replace(BEFORE.encode(), AFTER.encode()) for n, b in current.items()}
    files[EDGE] = files[EDGE].replace(EDGE_HEADERS, EDGE_CLIENT)
    files[JAR], files[SETUP] = plugin, canonical(NATIVE_SETUP)

    name = 'runtime/linux-release.py'; text = files[name].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) == ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'), 'REVIEW_RELEASE_ROOT')
    files[name] = literal(text, nodes[0].value, ('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release')).encode()

    name = 'runtime/linux-start.py'; text = files[name].decode()
    require(text.count(START_GENERIC) == 1 and SECRETS not in text, 'REVIEW_START_VALIDATOR_CHANGED')
    files[name] = text.replace(START_GENERIC, START_NATIVE + START_GENERIC).encode()

    name = 'runtime/linux-runtime-template.json'
    require(sha(current[name]) == OLD_TEMPLATE, 'REVIEW_TEMPLATE_CHANGED')
    original = json.loads(current[name].replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files[name])
    services = template['compose']['services']
    api, identity = services['api'], services['identity']
    require(template == original and api['image'] == OLD_IMAGE and services['agent']['image'] == OLD_AGENT_IMAGE
            and api['environment'].get('VIEWING_HISTORY_ENABLED') == 'true' and api['user'] == '1000:1000'
            and not set(API_ENVIRONMENT) & set(api['environment']) and not set(IDENTITY_ENVIRONMENT) & set(identity['environment']), 'REVIEW_TEMPLATE_SCOPE')
    release = AFTER + '/release/' + ID
    api['image'] = IMAGE
    api['environment'].update(API_ENVIRONMENT)
    api['volumes'].append(bind(SECRETS + '/api.json', '/run/mobile-native-auth/api.json'))
    identity['environment'].update(IDENTITY_ENVIRONMENT)
    identity['volumes'] += [bind(release + '/ido-native-auth.jar', '/opt/keycloak/providers/ido-native-auth.jar'),
                            bind(release + '/ido-native-setup.json', '/opt/keycloak/conf/ido-native/setup.json'),
                            bind(SECRETS + '/identity.json', '/opt/keycloak/conf/ido-native/secrets.json')]
    for launcher in template['launchers']:
        if launcher['name'] == 'remote-edge.mjs':
            require(pin(current[EDGE]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_EDGE_LAUNCHER')
            launcher.update(pin(files[EDGE]))
        require(pin(files['release/' + ID + '/' + launcher['name']]) == {k: launcher[k] for k in ('bytes', 'sha256')}, 'REVIEW_LAUNCHER_CHANGED')
    template['launchers'] += [dict(name='ido-native-auth.jar', **pin(files[JAR])), dict(name='ido-native-setup.json', **pin(files[SETUP]))]
    # Undo exactly the listed changes: everything else must be byte-equal to the live template.
    restored = copy.deepcopy(template)
    r_api, r_identity = restored['compose']['services']['api'], restored['compose']['services']['identity']
    r_api['image'] = OLD_IMAGE
    for key in API_ENVIRONMENT: del r_api['environment'][key]
    for key in IDENTITY_ENVIRONMENT: del r_identity['environment'][key]
    r_api['volumes'] = r_api['volumes'][:-1]; r_identity['volumes'] = r_identity['volumes'][:-3]
    restored['launchers'] = restored['launchers'][:-2]
    for launcher in restored['launchers']:
        if launcher['name'] == 'remote-edge.mjs': launcher.update(pin(current[EDGE]))
    require(restored == original, 'REVIEW_UNEXPECTED_TEMPLATE_CHANGE')
    files[name] = canonical(template)
    new_template = sha(files[name])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1, 'REVIEW_TEMPLATE_BINDING')
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())

    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT, oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    require(parent['creationReview17Release']['image'] == OLD_IMAGE and parent['creationReview17Release']['agentImage'] == OLD_AGENT_IMAGE
            and parent['creationReview17Release']['servedWebManifestSha256'] == WEB, 'REVIEW_PARENT_IMAGE_CHANGED')
    manifest['creationReview18Release'] = dict(imageSourceCommit=IMAGE_SOURCE, image=IMAGE, previousImage=OLD_IMAGE, agentImage=AGENT_IMAGE,
        previousAgentImage=OLD_AGENT_IMAGE, servedWebManifestSha256=WEB, webChanged=False, agentChanged=False, edgeRoutesChanged=False,
        edgeClientAddress=True, pluginSourceCommit=PLUGIN_SOURCE, pluginSha256=PLUGIN, setupSha256=sha(files[SETUP]), nativeAuthSecrets=SECRETS,
        mobileNativeAuth=True, schemaChanges=0, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {n: pin(b) for n, b in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name not in ('ai-deployment-manifest.json', JAR):
            require(BEFORE.encode() not in content, 'REVIEW_STALE_RUNTIME_ROOT')
    return files
