"""Wiring rehearsal of the exported creation-review switch script: payload, receipt, and the image-proof checks.

No host, docker or network: the image inspector and the offline proof runner are simulated from the sealed inputs.
"""
import copy, gzip, hashlib, json, sys, types
from pathlib import Path

PACKAGE = Path(sys.argv[1])
handoff = json.loads((PACKAGE/'switch-handoff.json').read_bytes())
packed = (PACKAGE/'creation-review10-switch-20261020-v1.py.gz').read_bytes()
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
assert receipt['apiImage'] == D.IMAGE and receipt['agentImage'] == D.AGENT_IMAGE and receipt['sourceCommit'] == D.IMAGE_SOURCE
assert run.RECEIPT_FOLDER == 'ido-creation-review10-images-185e140a586d'
assert D.AGENT_IMAGE == D.OLD_AGENT_IMAGE and receipt['agentUnchanged'] is True

captured = {}
real_load = run.load
def load(name, raw_, path):
    if name == 'mainline_switch':
        return types.SimpleNamespace(host_class=lambda *a: (lambda: captured.setdefault('check', a[6])))
    if name == 'mainline_backup':  # Encrypted backup is not under test here (needs cryptography, present on the host).
        return types.SimpleNamespace()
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
images = {B.API_PARENT: image(B.API_PARENT), B.AGENT_PARENT: image(B.AGENT_PARENT), D.IMAGE: image(D.IMAGE, value['imageInputs']['api']['labels'])}
proofs = {(B.API_PARENT, '/app/verify-review9-release-image.mjs'): B.API_PARENT_PROOF,
          (D.IMAGE, '/app/verify-review10-release-image.mjs'): receipt['apiProof'],
          (B.AGENT_PARENT, '/app/verify-creation-review9-agent.py'): B.AGENT_PARENT_PROOF}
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
except ValueError as error: print('refused foreign API image:', error)
proofs[(B.AGENT_PARENT, '/app/verify-creation-review9-agent.py')] = {**receipt['agentProof'], 'typesetText': False}
try: image_check(common); raise SystemExit('NOT REFUSED')
except ValueError as error: print('refused changed agent proof:', error)
print('REHEARSAL_OK')
# The viewing-history inputs reach the database module exactly as committed.
import importlib
cap = {}
def load2(name, raw_, path):
    if name == 'mainline_switch':
        return types.SimpleNamespace(host_class=lambda *a: (lambda: cap.setdefault('ok', True)))
    if name == 'mainline_backup': return types.SimpleNamespace()
    module = real_load(name, raw_, path)
    if name == 'mainline_database': cap['db'] = module
    return module
run.load = load2
run.compose(types.SimpleNamespace(read=lambda p, **kw: raw), D, {}, {}, value, files)
db = cap['db']; here = Path('/src/ops/creation-review10-release-20261020')
assert db.VH_INSTALL == (here/'viewing-history-install.sql').read_bytes().replace(b'\r\n', b'\n')
assert db.VH_EXPECTED == json.loads((here/'viewing-history-catalog.json').read_text(encoding='utf-8'))
assert 'viewing_history' in db.VH_CATALOG and callable(db.install) and callable(db.rehearse_upgrade)
tmpl = json.loads(run.D.derive if False else '{}') if False else None
print('viewing-history inputs wired; install sql sha', hashlib.sha256(db.VH_INSTALL).hexdigest()[:12])
print('VH_REHEARSAL_OK')
