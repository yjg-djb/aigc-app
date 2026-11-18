"""Construct a local timing variant from the checked v29 public fixture."""
import ast,hashlib,json,re,sys
from pathlib import Path
p=Path(__file__).resolve().parent
base=p/'full-entry-public-bound-v29'; out=p/'duration-window-4h-v1'; bundle=base/'bundle'
sys.path.insert(0,str(bundle))
import execution_bundle as E
base_digest=E.sha((bundle/'manifest.json').read_bytes())
assert base_digest=='bc8b47af409af827334e167ac9ec6106284847cbeb6ab6b07c70c11d3ab43b22'
manifest,sources=E.verify_bundle(bundle,base_digest)
changes={
'maintenance_journal.py':[('time.time() + 1800','time.time() + 14400')],
'production_release_context.py':[('int(time.time()) + 1800','int(time.time()) + 14400')],
'production_runtime_guardian.py':[('handoffTimeoutSeconds=1800','handoffTimeoutSeconds=14400')],
'root_runtime_control.py':[("MAINTENANCE_RUNTIME='30min'","MAINTENANCE_RUNTIME='4h'")],
'runtime_guardian_entry.py':[("config['handoffTimeoutSeconds']<=1800","config['handoffTimeoutSeconds']<=14400")],
'staged-owner.py':[('window_seconds=1800','window_seconds=14400'),('window_seconds <= 1800','window_seconds <= 14400')],
'staged-runtime-derive.py':[('maintenanceWindowSeconds=1800','maintenanceWindowSeconds=14400'),('RuntimeMaxSec=1800','RuntimeMaxSec=14400')],
'staged-runner.py':[("plan['maintenanceWindowSeconds'] == 1800","plan['maintenanceWindowSeconds'] == 14400")]}
edited=dict(sources);pins={}
for name,rules in changes.items():
 raw=sources[name].decode();new=raw
 for a,b in rules:
  assert new.count(a)==1,(name,a)
  new=new.replace(a,b)
 ast.parse(new);edited[name]=new.encode();pins[E.sha(sources[name])]=E.sha(edited[name])
# Propagate only source hashes, leaving historical inputs, DB code and public host bindings intact.
for _ in range(12):
 old=dict(pins)
 for name,raw in list(edited.items()):
  if not name.endswith('.py'):continue
  updated=re.sub(rb'(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])',lambda m:pins.get(m[0].decode(),m[0].decode()).encode(),raw)
  if updated!=raw:
   edited[name]=updated;pins[E.sha(raw)]=E.sha(updated);pins[E.sha(sources[name])]=E.sha(updated)
 if old==pins:break
else:raise ValueError('HASH_PROPAGATION')
assert {n for n in edited if edited[n]!=sources[n]}==set(changes)|{'host_release_prepare.py'}
assert all(edited[k]==sources[k] for k in sources if k.startswith('control-source-inputs/'))
boot=next(n for n in ast.parse(edited['host_release_prepare.py']).body if isinstance(n,ast.Assign) and n.targets[0].id=='CODE_PINS')
assert all(E.sha(edited[name])==digest for name,digest in ast.literal_eval(boot.value).items())
newmanifest=E.canonical(dict(manifest,files={n:E.pin(b) for n,b in edited.items()})); digest=E.sha(newmanifest)
out.mkdir();d=out/'bundle';d.mkdir()
for name,raw in list(edited.items())+[('manifest.json',newmanifest)]:
 target=d/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(raw)
E.verify_bundle(d,digest)
# Reuse only already-verified host bindings; the installer validates their individual pins.
(out/'public-rebinding.json').write_bytes((base/'public-rebinding.json').read_bytes())
note=dict(scope='local-duration-measurement-only',formalManifest='4b9a73f9c0a3249b74f1c0da859dd5c8ec749e62138058c0cfb8ed23ac94990c',oldFixtureManifest=base_digest,measurementManifest=digest,seconds=14400,previousSeconds=1800,
  changedFiles=sorted(n for n in edited if edited[n]!=sources[n]),deadlineReplacements=changes,formalWindowSelected=False,normalRehearsalPassed=False,serverActions=0)
(out/'duration-scope.json').write_bytes(E.canonical(note));print(json.dumps(note))

