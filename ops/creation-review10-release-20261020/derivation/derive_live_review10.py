"""Local copy of the live creation-review-10 runtime: the review-10 derivation applied to the verified review-9 copy (sensitive; never committed)."""
import hashlib, importlib.util, json
from pathlib import Path
R = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
spec = importlib.util.spec_from_file_location('d10', R/'ops/creation-review10-release-20261020/derive-runtime.py'); D = importlib.util.module_from_spec(spec); spec.loader.exec_module(D)
src, out = R/'.claude-tmp/live-runtime-review9', R/'.claude-tmp/live-runtime-review10'
assert not out.exists()
files = D.derive(lambda n: (src/n).read_bytes())
m = hashlib.sha256(files['ai-deployment-manifest.json']).hexdigest(); t = json.loads(files['ai-deployment-manifest.json'])['newTemplateSha256']
assert m == '134da01ef409aa50cb8a3861512f3b7a4c9b0996049d2c4b8cc2a050b70fa6b0' and t == 'bdef42c9662ff672a778abe4946ff25aa9f1a5fe4f30012e078b40da5d8be6e6', (m, t)
for n, b in files.items():
    p = out/n; p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(b)
print('live-runtime-review10 written', len(files), 'files; manifest and template match the observed live record')
