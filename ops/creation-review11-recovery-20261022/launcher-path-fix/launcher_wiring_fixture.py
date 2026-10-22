"""Public Git source and real toolkit manifest; never a copied private runtime.

Only deployment ID/root placeholders are rendered. The small parent manifest
below is test-generated, not the production parent's manifest or release proof.
"""
import ast
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SOURCE = HERE / 'public-source'
ID = '34bcd68236c945dcaa6c181b1d505867'
BEFORE = '/srv/ido-mobile-candidate-v1/creation-review10-20261020-v1'
KEY = 'release/' + ID + '/service-start.sh'
PINS = {
    'linux-runtime-template.json': (17208, 'f25a5f6902e23013604f2015724daee5c8257c46334550fce766917c74b94669'),
    'service-start.sh': (765, '14cad8a0ea5ba50f78375c30b69d7537b226c49a40a0995438231a6ff3ed76f2'),
    'runtime-kit-v2.py': (13977, '47b55c14588e69722efaa6c54c18ec62b63ae75507356f674524b97a50f78af8'),
}


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def public_files():
    raw = {name: (SOURCE / name).read_bytes() for name in PINS}
    for name, value in raw.items():
        assert (len(value), hashlib.sha256(value).hexdigest()) == PINS[name]
    nodes = [n for n in ast.parse(raw['runtime-kit-v2.py']).body
             if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'PINS' for t in n.targets)]
    assert len(nodes) == 1
    release_manifest = ast.literal_eval(nodes[0].value)
    for name in ('linux-runtime-template.json', 'service-start.sh'):
        assert {k: release_manifest[name][k] for k in ('bytes', 'sha256')} == pin(raw[name])
    assert release_manifest['service-start.sh']['sourcePath'] == 'ops/mobile-candidate/runtime-public/service-start.sh'
    # The repository source location above is distinct from both actual DB
    # bind-mount locations in the real published template below.
    template = raw['linux-runtime-template.json'].replace(b'@EXECUTION_ID@', ID.encode())
    template = template.replace(b'/srv/ido/mobile-candidate-v1', BEFORE.encode())
    template = canonical(json.loads(template))
    value = json.loads(template)
    for role in ('app-db', 'identity-db'):
        launcher = next(m for m in value['compose']['services'][role]['volumes']
                        if m['target'] == '/candidate-start.sh')
        assert launcher['source'] == BEFORE + '/' + KEY
    files = {'runtime/linux-runtime-template.json': template, KEY: raw['service-start.sh']}
    manifest = {'executionId': ID, 'destination': BEFORE, 'newTemplateSha256': pin(template)['sha256'],
                'files': {key: pin(content) for key, content in files.items()}}
    files['ai-deployment-manifest.json'] = canonical(manifest)
    pins = {'templateSha256': pin(template)['sha256'], 'manifestSha256': pin(files['ai-deployment-manifest.json'])['sha256']}
    return files, pins
