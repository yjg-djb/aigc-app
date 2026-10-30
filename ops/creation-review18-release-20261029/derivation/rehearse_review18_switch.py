"""Wiring rehearsal of the exported creation-review-18 switch script: payload, receipt, and the image-proof checks.

No host, docker or network: the image inspector and the offline proof runner are simulated from the sealed inputs.
"""
import copy, gzip, hashlib, json, sys, types
from pathlib import Path

PACKAGE = Path(sys.argv[1])
handoff = json.loads((PACKAGE/'switch-handoff.json').read_bytes())
packed = (PACKAGE/'creation-review18-switch-20261029-v2.py.gz').read_bytes()
assert hashlib.sha256(packed).hexdigest() == handoff['archiveSha256']
raw = gzip.decompress(packed); assert hashlib.sha256(raw).hexdigest() == handoff['scriptSha256']
for name in ('01预检切换条件.txt', '03执行切换.txt'):
    text = (PACKAGE/name).read_text(encoding='utf-8')
    assert handoff['archiveSha256'] in text and handoff['scriptSha256'] in text and str(len(packed)) in text, name
run = types.ModuleType('run'); run.__file__ = 'run.py'
exec(compile(raw, 'run.py', 'exec'), run.__dict__)
value, files = run.payload()
print('payload files', len(files), 'receipt folder', run.RECEIPT_FOLDER, 'plugin', value['plugin'])
D = run.load('d', files['derive-runtime.py'], 'd.py')
D.PLUGIN, D.PLUGIN_SOURCE = value['plugin']['sha256'], value['plugin']['sourceCommit']
receipt = value['imageReceipt']
assert receipt['apiImage'] == D.IMAGE and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['sourceCommit'] == D.IMAGE_SOURCE
assert run.RECEIPT_FOLDER == 'ido-creation-review18-images-8568ee8ad65e'

captured = {}
real_load = run.load
def load(name, raw_, path):
    if name == 'mainline_switch':
        return types.SimpleNamespace(host_class=lambda *a: (lambda: captured.setdefault('check', a[6])))
    if name in ('mainline_backup', 'mainline_identity_backup'):  # Encrypted backup is not under test here (needs cryptography, present on the host).
        return types.SimpleNamespace(SOURCES={'identity': ('identity-db', 'keycloak', 'keycloak', 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94')})
    return real_load(name, raw_, path)
run.load = load
run.compose(types.SimpleNamespace(read=lambda p, **kw: raw), D, {}, {}, value, files)
image_check = captured['check']

B = real_load('b', files['build-images.py'], 'b.py')
def image(identifier, labels=None):
    base = dict(Id=identifier, Os='linux', Architecture='amd64', RootFS=dict(Layers=['l1']), Config=dict(User='1000:1000', Labels={'p': '1'}))
    if labels is not None:
        base['RootFS']['Layers'].append('l2'); base['Config']['Labels'] = {'p': '1', **labels}
    return base
images = {B.API_PARENT: image(B.API_PARENT), B.AGENT_PARENT: image(B.AGENT_PARENT),
          D.IMAGE: image(D.IMAGE, value['imageInputs']['api']['labels'])}
proofs = {(B.API_PARENT, '/app/verify-review17-release-image.mjs'): B.API_PARENT_PROOF,
          (D.IMAGE, '/app/verify-review18-release-image.mjs'): receipt['apiProof'],
          (B.AGENT_PARENT, '/app/verify-creation-review12-agent.py'): receipt['agentProof']}
ran = []
def transient(args, identifier, timeout, limit):
    script = next(a for a in args if a.startswith('/app/'))
    ran.append((identifier[7:19], script)); assert '--network=none' in args and '--read-only' in args
    return json.dumps(proofs[(identifier, script)]).encode()
common = types.SimpleNamespace(inspect=lambda kind, n: images[n], transient=transient)
image_check(common)
print('image proofs ran', ran)
bad = copy.deepcopy(images); bad[D.IMAGE]['RootFS']['Layers'] = ['x', 'l2']
try: image_check(types.SimpleNamespace(inspect=lambda kind, n: bad[n], transient=transient)); raise SystemExit('NOT REFUSED')
except ValueError as error: print('refused foreign api image:', error)
proofs[(B.AGENT_PARENT, '/app/verify-creation-review12-agent.py')] = {**receipt['agentProof'], 'typesetText': False}
try: image_check(common); raise SystemExit('NOT REFUSED')
except ValueError as error: print('refused changed agent proof:', error)
# The sealed in-app sign-in steps are exactly the committed ones, wired as the switch uses them.
here = Path(__file__).resolve().parents[1]
for name in ('native.py', 'nginx-real-ip.py', 'identity.py', 'mobile-auth-install.sql', 'mobile-auth-catalog.sql', 'mobile-auth-catalog.json'):
    assert files[name] == (here/name).read_bytes(), name
N = run.native(files)
assert N.INSTALL == (here/'mobile-auth-install.sql').read_bytes() and N.EXPECTED == json.loads((here/'mobile-auth-catalog.json').read_bytes())
assert callable(N.NGINX.plan) and callable(N.IDENTITY.backup) and N.SECRETS == Path('/etc/ido-mobile-native-auth/20261029-v1')
assert hashlib.sha256(files['plugin/ido-native-auth.jar']).hexdigest() == value['plugin']['sha256'] == D.PLUGIN
# The plugin and its setup are in the staged runtime exactly as derived.
expected = D.derive(lambda n: (Path(sys.argv[2])/n).read_bytes(), {'ido-native-auth.jar': files['plugin/ido-native-auth.jar']}.__getitem__)
assert hashlib.sha256(expected['ai-deployment-manifest.json']).hexdigest() == value['runtimeManifestSha256'] == handoff['runtimeManifestSha256']
print('native steps sealed; staged manifest', value['runtimeManifestSha256'][:12])
print('REHEARSAL_OK')
