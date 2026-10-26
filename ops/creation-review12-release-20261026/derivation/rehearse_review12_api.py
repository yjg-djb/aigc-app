"""Live-like review-6 API /app copy plus the v3 archive's API payload, then the sealed in-image verifier."""
import json, shutil, subprocess, tarfile
from pathlib import Path
R = Path(r'C:\Users\pp\Documents\Codex\ido-claude-full-20261013')
out = R / '.claude-tmp/review12-v1-rehearsal'
assert not out.exists()
shutil.copytree(R / '.claude-tmp/review10-v1-rehearsal', out)
with tarfile.open(R / 'deliverables/creation-review12-release-20261026-images-v1/creation-review12-images-20261026-v1.tar.gz') as t:
    inputs = json.loads(t.extractfile('context/inputs.json').read())
    n = 0
    for m in t.getmembers():
        if m.isfile() and m.name.startswith('context/api/payload/'):
            target = out / m.name.removeprefix('context/api/payload/'); target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(t.extractfile(m).read()); n += 1
node = r'C:\Users\pp\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
r = subprocess.run([node, str(out / 'verify-review12-release-image.mjs'), inputs['api']['sourceSha256']], capture_output=True, cwd=out, timeout=300)
print('payload files', n, 'exit', r.returncode); print(r.stdout.decode()[-1500:], r.stderr.decode()[-1500:])
