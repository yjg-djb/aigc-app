"""Pure API-image-only derivation from the observed materials runtime."""
import ast
import copy
import hashlib
import json
from pathlib import PurePosixPath

BEFORE = '/srv/ido-mobile-candidate-v1/studio-personal-photo-20261008-v1'
AFTER = '/srv/ido-mobile-candidate-v1/feed-recommendations-20261008-v1'
PARENT = '35ee426ca4f02ebe3632b81fe3a461662eb6258f85976b9701bd3cb7f38377c1'
OLD_TEMPLATE = 'f72c79451db714cc067eba45c672d1cd2deef823bfd5e4c3204ff8b3ac21e77d'
IMAGE = 'sha256:c01276afb3746e7433bf5c0a54e3ea858c036734c5f85d97fd1fb4d866078e97'
OLD_IMAGE = 'sha256:b6d7467e266a422397a23c32d677cac2c14c99b35df47547d015938ce62ea4f9'
SOURCE = '18f3e40077fff96230ba8103205dc2609b50b50b'
ID = '34bcd68236c945dcaa6c181b1d505867'
AUTHORITY = '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
OLD_AUTHORITY = '9ac393983c8bda36a3e720023d17d8b5209fd29f71a2306d7e60435dc3ef51b6'

def require(ok, code='FEED_RECOMMENDATIONS_DERIVATION_REFUSED'):
    if ok is not True: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))

def derive(read):
    raw = read('ai-deployment-manifest.json')
    require(sha(raw) == PARENT, 'FEED_RECOMMENDATIONS_PARENT_MANIFEST_CHANGED')
    parent = json.loads(raw)
    require(parent['destination'] == BEFORE and parent['executionId'] == ID
            and parent['newTemplateSha256'] == OLD_TEMPLATE and len(parent['files']) == 89)
    files = {}
    for name, expected in parent['files'].items():
        path = PurePosixPath(name)
        require(not path.is_absolute() and path.as_posix() == name and '..' not in path.parts
                and '\\' not in name and ':' not in name, 'FEED_RECOMMENDATIONS_RUNTIME_PATH')
        content = read(name)
        require(pin(content) == expected, 'FEED_RECOMMENDATIONS_PARENT_FILE_CHANGED')
        files[name] = content if name.startswith('management-web/') else content.replace(BEFORE.encode(), AFTER.encode())
    text = files['runtime/linux-release.py'].decode()
    nodes = [n for n in ast.walk(ast.parse(text)) if isinstance(n, ast.Assign)
             and any(isinstance(t, ast.Name) and t.id == 'ROOT_PARTS' for t in n.targets)]
    require(len(nodes) == 1 and ast.literal_eval(nodes[0].value) ==
            ('srv', 'ido-mobile-candidate-v1', PurePosixPath(BEFORE).name, 'release'))
    literal = ast.get_source_segment(text, nodes[0].value)
    require(text.count(literal) == 1)
    files['runtime/linux-release.py'] = text.replace(literal,
        repr(('srv', 'ido-mobile-candidate-v1', PurePosixPath(AFTER).name, 'release'))).encode()
    # Relocate mounted public paths; all other template values stay unchanged.
    original_raw = read('runtime/linux-runtime-template.json')
    require(sha(original_raw) == OLD_TEMPLATE)
    original = json.loads(original_raw.replace(BEFORE.encode(), AFTER.encode()))
    template = json.loads(files['runtime/linux-runtime-template.json'])
    require(template == original and template['compose']['services']['api']['image'] == OLD_IMAGE)
    template['compose']['services']['api']['image'] = IMAGE
    require('CONTENT_RECOMMENDATIONS_ENABLED' not in template['compose']['services']['api']['environment'])
    template['compose']['services']['api']['environment']['CONTENT_RECOMMENDATIONS_ENABLED'] = 'true'
    restored = copy.deepcopy(template)
    restored['compose']['services']['api']['image'] = OLD_IMAGE
    del restored['compose']['services']['api']['environment']['CONTENT_RECOMMENDATIONS_ENABLED']
    require(restored == original, 'FEED_RECOMMENDATIONS_UNEXPECTED_TEMPLATE_CHANGE')
    for item in template['launchers']:
        require(pin(files['release/' + ID + '/' + item['name']]) ==
                {key: item[key] for key in ('bytes', 'sha256')}, 'FEED_RECOMMENDATIONS_LAUNCHER_CHANGED')
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_template = sha(files['runtime/linux-runtime-template.json'])
    require(files['runtime/linux-runtime.py'].count(OLD_TEMPLATE.encode()) == 1)
    files['runtime/linux-runtime.py'] = files['runtime/linux-runtime.py'].replace(OLD_TEMPLATE.encode(), new_template.encode())
    manifest = copy.deepcopy(parent)
    manifest.update(destination=AFTER, parentManifestSha256=PARENT,
                    oldTemplateSha256=OLD_TEMPLATE, newTemplateSha256=new_template)
    manifest['feedRecommendations'] = dict(sourceCommit=SOURCE, image=IMAGE, previousImage=OLD_IMAGE,
        schemaTables=3, recommendationsEnabled=True, retentionDays=30, paidCalls=0, mobileBuilds=0)
    manifest['files'] = {name: pin(content) for name, content in sorted(files.items())}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    for name, content in files.items():
        if name.endswith('.py'): compile(content, name, 'exec')
        if not name.startswith('management-web/') and name != 'ai-deployment-manifest.json':
            require(BEFORE.encode() not in content, 'FEED_RECOMMENDATIONS_STALE_RUNTIME_ROOT')
    return files
