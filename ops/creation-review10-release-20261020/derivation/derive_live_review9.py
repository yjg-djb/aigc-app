"""Local copy of the live creation-review-9 runtime: the review-9 derivation applied to the verified review-8 copy (sensitive; never committed)."""
import hashlib, importlib.util, json
from pathlib import Path
R = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
spec = importlib.util.spec_from_file_location('d9', R/'ops/creation-review9-release-20261020/derive-runtime.py'); D = importlib.util.module_from_spec(spec); spec.loader.exec_module(D)
src, out = R/'.claude-tmp/live-runtime-review8', R/'.claude-tmp/live-runtime-review9'
assert not out.exists()
files = D.derive(lambda n: (src/n).read_bytes())
m = hashlib.sha256(files['ai-deployment-manifest.json']).hexdigest(); t = json.loads(files['ai-deployment-manifest.json'])['newTemplateSha256']
assert m == '9ac885fff98106d703a1af671b3998e3335a816622f9cf75e87de4e4da56f065' and t == '0a9288deb1461e64f12a1cfd4c455bfaab7ef7c93a4f9faa20e8f4a2376685db', (m, t)
for n, b in files.items():
    p = out/n; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(b)
print('live-runtime-review9 written', len(files), 'files; manifest and template match the observed live record')
