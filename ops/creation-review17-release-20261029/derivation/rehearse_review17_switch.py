"""Wiring rehearsal of the exported creation-review-17 switch script: payload, receipt, and the image-proof checks.

No host, docker or network: the image inspector and the offline proof runner are simulated from the sealed inputs.
"""
import copy, gzip, hashlib, json, sys, types
from pathlib import Path

PACKAGE = Path(sys.argv[1])
handoff = json.loads((PACKAGE/'switch-handoff.json').read_bytes())
packed = (PACKAGE/'creation-review17-switch-20261029-v1.py.gz').read_bytes()
assert hashlib.sha256(packed).hexdigest() == handoff['archiveSha256']
raw = gzip.decompress(packed); assert hashlib.sha256(raw).hexdigest() == handoff['scriptSha256']
for name in ('01预检切换条件.txt', '03执行切换.txt'):
    text = (PACKAGE/name).read_text(encoding='utf-8')
    assert handoff['archiveSha256'] in text and handoff['scriptSha256'] in text and str(len(packed)) in text, name
run = types.ModuleType('run'); run.__file__ = 'run.py'
exec(compile(raw, 'run.py', 'exec'), run.__dict__)
value, files = run.payload()
print('payload files', len(files), 'receipt folder', run.RECEIPT_FOLDER, 'web files', sum(n.startswith('web/') for n in files))
D = run.load('d', files['derive-runtime.py'], 'd.py')
receipt = value['imageReceipt']
assert receipt['apiImage'] == D.IMAGE and receipt['agentImage'] == D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['sourceCommit'] == D.IMAGE_SOURCE
assert run.RECEIPT_FOLDER == 'ido-creation-review17-images-a43d184f3657'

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
proofs = {(B.API_PARENT, '/app/verify-review16-release-image.mjs'): B.API_PARENT_PROOF,
          (D.IMAGE, '/app/verify-review17-release-image.mjs'): receipt['apiProof'],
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
# The sealed login-service change is exactly the committed one, and the read-only preflight reads it with the sealed SQL.
here = Path(__file__).resolve().parents[1]
assert files['identity.py'] == (here/'identity.py').read_bytes() and files['store-sign-in.sql'] == (here/'store-sign-in.sql').read_bytes()
I = real_load('i', files['identity.py'], 'i.py')
state = json.dumps(dict(minimumAcr='2', defaultAcr='2', totpDefault=True, pendingTotp=3, platformMinimumAcr='2'))
def docker(args, data=None, **kw):
    if args[:2] == ['container', 'inspect']:
        return json.dumps([{'Id': 'cid', 'Name': '/'+I.CONTAINER, 'Image': 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94',
                            'State': {'Running': True}, 'Config': {'Labels': {'io.ido.mobile-candidate-deployment': I.ID}}}]).encode()
    assert data == I.STATE.encode(), 'preflight must only read'
    return state.encode()
print('store sign-in preflight', run.store_sign_in(types.SimpleNamespace(docker=docker), files))
print('REHEARSAL_OK')
