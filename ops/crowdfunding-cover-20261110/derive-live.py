"""Reproduce the last observed live v7 runtime from the sealed plan-B controller, offline."""
import base64
import gzip
import importlib.util
from pathlib import Path
import types

ROOT = Path(__file__).resolve().parents[2]
archive = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/plan-b-20261109-v4/review33-plan-b-20261109-v4.py.gz')
raw = gzip.decompress(archive.read_bytes())
X = types.ModuleType('sealed_plan_b'); X.__file__ = '/offline/plan-b.py'
exec(compile(raw, X.__file__, 'exec'), X.__dict__)
recovery = gzip.decompress(base64.b85decode(X.RECOVERY_ENTRY))
spec = importlib.util.spec_from_file_location('prepare_plan_b', ROOT / 'ops/plan-b-ark-policy-v6-20261108/prepare-switch.py')
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
_, _, _, _, _, _, _, _, e7, pins, _, _ = P.local_derivation(raw, recovery, ROOT / '.tmp/live-runtime/live-review32')
assert pins == X.V7
out = ROOT / '.tmp/crowdfunding-release-20261110/live-v7'
for name, data in e7.items():
    path = out / name
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists(): assert path.read_bytes() == data
    else: path.write_bytes(data)
print({'files': len(e7), 'pins': pins, 'runtime': str(out)})
