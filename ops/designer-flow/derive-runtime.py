"""Derive only from the runtime hashes observed on the staging host, 2026-09-24."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/display-stability-20260923-v1'
AFTER = '/srv/ido-mobile-candidate-v1/designer-flow-20260924-v1'
PARENT = '073911a4499a1eff7c58d39978cbad90ffabc119f2bcf1dd6cae8900fdc29ce6'
OLD_TEMPLATE = 'afcfeabc8468c48de0519e0555f6a3cc6f2b29f8dc6a56facec8261be6408b12'
OLD_EDGE = '8229dc368e44fdf67ca5b2b5f5abd74fb83bd3ea9c01296a25e57c63bba7da19'
SOURCE = 'd4b3d7894265847908ea3d6ac66152987d7fbc51'
ID = '34bcd68236c945dcaa6c181b1d505867'
BASES = {'api': 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d',
            'agent': 'sha256:d2f60407a1b786122a247ca1a86f9ec1d9c72812de7c11bb584aa48a1c4e2c0c'}
# These are the actual server build IDs, not the independently built local IDs.
IMAGES = {'api': 'sha256:bbdcad0974d08394ff90d8e4d7f3b2074746314818a0792bdf2d4a934965cd99',
              'agent': 'sha256:0eaa6f7e149bac07fb7a669f1002cfa7273bb595a8da6f105a70e00cb1213426'}
SCHEMA = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
RELEASE = 'release/' + ID + '/'


def require(ok, code='DESIGNER_RUNTIME_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def patch_edge(raw, old_source, new_source):
    require(sha(raw) == OLD_EDGE, 'EDGE_PARENT_MISMATCH')
    def regex(source):
        text = source.decode()
        start = text.index('&& /^') + len('&& ')
        end = text.index('.test(path)', start)
        return text[start:end].encode()
    old, new = regex(old_source), regex(new_source)
    require(old != new and raw.count(old) == 1 and raw.count(new) == 0, 'EDGE_PATCH_NOT_EXACT')
    return raw.replace(old, new)


def derive(read, old_edge_source, new_edge_source):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT)
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['newTemplateSha256'] == OLD_TEMPLATE)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name)
        content = read(name)
        require(pin(content) == expected, 'PARENT_FILE_CHANGED')
        files[name] = content if name.startswith('management-web/') else content.replace(BEFORE.encode(), AFTER.encode())
    edge = patch_edge(read(RELEASE + 'remote-edge.mjs'), old_edge_source, new_edge_source)
    files[RELEASE + 'remote-edge.mjs'] = edge.replace(BEFORE.encode(), AFTER.encode())
    release = files['runtime/linux-release.py'].decode()
    nodes = [n for n in ast.walk(ast.parse(release)) if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
            ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    literal = ast.get_source_segment(release, nodes[0].value)
    require(release.count(literal) == 1)
    files['runtime/linux-release.py'] = release.replace(literal,
        repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    template = json.loads(files['runtime/linux-runtime-template.json'])
    original = copy.deepcopy(template)
    for role, image in IMAGES.items():
        require(template['compose']['services'][role]['image'] == BASES[role])
        template['compose']['services'][role]['image'] = image
    env = template['compose']['services']['api']['environment']
    require('AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED' not in env)
    env['AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED'] = 'true'
    launchers = [row for row in template['launchers'] if row['name'] == 'remote-edge.mjs']
    require(len(launchers) == 1 and launchers[0]['sha256'] == OLD_EDGE)
    launchers[0].update(pin(files[RELEASE + 'remote-edge.mjs']))
    # No other environment, resource, SDK, gateway limit or service changes.
    restored = copy.deepcopy(template)
    for role, image in BASES.items():
        restored['compose']['services'][role]['image'] = image
    del restored['compose']['services']['api']['environment']['AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED']
    restored['launchers'] = original['launchers']
    require(restored == original)
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_template = sha(files['runtime/linux-runtime-template.json'])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT,
                    oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    for name in ('api-image.tar', 'agent-image.tar'):
        manifest['images'].pop(name, None)
    manifest['designerFlowRepair'] = {'sourceCommit': SOURCE, 'images': IMAGES, 'baseImages': BASES,
        'schemaChecksum': SCHEMA, 'gatewayParentSha256': OLD_EDGE,
        'gatewaySha256': sha(files[RELEASE + 'remote-edge.mjs']), 'paidCalls': 0, 'mobileBuilds': 0}
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'):
            compile(content, name, 'exec')
    return files
