import hashlib
import json
import pathlib
import subprocess

actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
relative = 'apps/mobile/scripts/mobile-contracts.test.mjs'
baseline = '73236d10b6e958b16b37097bc24e7aecd063801d'
head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=actual, text=True).strip()
if head != baseline:
    raise RuntimeError('Unexpected actual HEAD: ' + head)
target = actual / relative
original = (stage / 'original' / relative).read_bytes()
if target.read_bytes() != original:
    raise RuntimeError('Actual static contract source changed after review')
blob = subprocess.check_output(['git', 'show', baseline + ':' + relative], cwd=actual)
if blob.replace(b'\r\n', b'\n') != original.replace(b'\r\n', b'\n'):
    raise RuntimeError('Original static contract differs from baseline')
manifest = stage / 'source-static-copy.json'
if manifest.exists():
    raise RuntimeError('Refusing to overwrite copy evidence')
data = (stage / relative).read_bytes()
target.write_bytes(data)
if target.read_bytes() != data:
    raise RuntimeError('Static contract exact-copy mismatch')
record = {'kind': 'verified_exact_copy', 'baseline': baseline,
          'sourceRoot': str(stage), 'destinationRoot': str(actual),
          'files': [{'file': relative, 'sha256': hashlib.sha256(data).hexdigest(),
                     'bytes': len(data), 'baselineSha256': hashlib.sha256(original).hexdigest()}],
          'scope': 'Only three existing static contract cases are aligned with the reviewed bound-repository/evidence flow. Existing real-request assertions and all cases remain.'}
manifest.write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(record, ensure_ascii=False, indent=2))
