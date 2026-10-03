"""Derive the fixed two-image switch and explicit output-review runtime opt-in."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/saved-work-20261002-v1'
AFTER = '/srv/ido-mobile-candidate-v1/restriction-20261003-v1'
PARENT = '0d0bf7067bbddd5f0e5bc25aeecdcf2d3f09e2221bcc3931afa7b28baf769d39'
OLD_TEMPLATE = 'df88d5b5b658180cb475ba868d020676df0b15bfd0ba45ab7ffbd98aadc18f65'
SOURCE = '5ca861241885e376ac192a7c23bd1f51d44963b3'
OPERATION = 'restriction-switch-20261003-v1'
IMAGE_SOURCES = {'api': SOURCE, 'agent': SOURCE}
ID = '34bcd68236c945dcaa6c181b1d505867'
SCHEMA = '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3'
GENERATION_SCHEMA = 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd'
OLD_IMAGES = {
    'api': 'sha256:85bb7786d2f0ceef91a26af85efee1a121f097099a88a7f584ac9976b35beb12',
    'agent': 'sha256:c6217b934d09149eead18b3f8e35fc668a27888db07fcb4ca4e7fce667097d2c',
}
BASES = OLD_IMAGES.copy()
IMAGES = {
    'api': 'sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085',
    'agent': 'sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304',
}
SAVED_WORK_SCHEMA = '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57'
OUTPUT_REVIEW_SCHEMA = 'ee446770b123dda08f7d7b470d7913ef17260ca417e24882dee847f43dc80d32'
FLAG = 'AGENT_APP_OUTPUT_REVIEW_RESOLUTION_ENABLED'


def require(ok, code='WORKSPACE_DERIVATION_REFUSED'):
    if ok is not True:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def pin(raw):
    return {'bytes': len(raw), 'sha256': sha(raw)}


def derive(read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['newTemplateSha256'] == OLD_TEMPLATE)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and '..' not in path.parts and '\\' not in name)
        content = read(name)
        require(pin(content) == expected, 'PARENT_FILE_CHANGED')
        # Keep web assets byte-identical; only relocate runtime-bound paths.
        files[name] = content if name.startswith('management-web/') else content.replace(BEFORE.encode(), AFTER.encode())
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
        require(template['compose']['services'][role]['image'] == OLD_IMAGES[role])
        template['compose']['services'][role]['image'] = image
    require(template['compose']['services']['api']['environment']['AGENT_APP_DESIGNER_GENERATION_FLOW_ENABLED'] == 'true')
    env = template['compose']['services']['api']['environment']
    require(FLAG not in env, 'OUTPUT_REVIEW_PREVIOUS_FLAG_CHANGED')
    policies = json.loads(env['AGENT_APP_POLICIES'])
    require(set(policies) == {'creative', 'display'} and all(
        row['undeliveredPolicy'] == 'release_undelivered_v1' for row in policies.values()),
        'UNDELIVERED_POLICY_CHANGED')
    env[FLAG] = 'true'
    restored = copy.deepcopy(template)
    del restored['compose']['services']['api']['environment'][FLAG]
    for item in template['launchers']:
        require(pin(files['release/' + ID + '/' + item['name']]) ==
                {key: item[key] for key in ('bytes', 'sha256')}, 'LAUNCHER_BYTES_CHANGED')
    for role, image in OLD_IMAGES.items():
        restored['compose']['services'][role]['image'] = image
    require(restored == original, 'UNEXPECTED_RUNTIME_CHANGE')
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_template = sha(files['runtime/linux-runtime-template.json'])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT,
                    oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['workspaceDelivery'] = {
        'sourceCommit': SOURCE, 'images': IMAGES, 'imageSources': IMAGE_SOURCES,
        'policyVersion': '2026-10-03-v7', 'buildBaseImages': BASES,
        'previousImages': OLD_IMAGES, 'schemaChecksum': OUTPUT_REVIEW_SCHEMA,
        'workspaceSchemaChecksum': SCHEMA, 'savedWorkSchemaChecksum': SAVED_WORK_SCHEMA,
        'generationSchemaChecksum': GENERATION_SCHEMA, 'additiveSchema': 'output_review',
        'schemaChanged': True, 'schemaActivation': 'before-runtime-switch',
        'outputReviewEnabled': True, 'updatedRoles': ['api', 'agent'],
        'retainSchemaOnRollback': True, 'automaticDatabaseRestore': False,
        'historicalBackfill': False, 'paidCalls': 0, 'mobileBuilds': 0}
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'):
            compile(content, name, 'exec')
    return files
