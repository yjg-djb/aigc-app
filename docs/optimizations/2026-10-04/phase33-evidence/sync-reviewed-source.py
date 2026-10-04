import hashlib
import json
import pathlib
import subprocess

actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
record = json.loads((stage / 'verification.json').read_text(encoding='utf-8'))
head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=actual, text=True).strip()
if head != record['baseline']:
    raise RuntimeError('Actual HEAD is not the reviewed checkpoint')
for entry in record['sources']:
    relative = entry['file']
    data = (stage / relative).read_bytes()
    if hashlib.sha256(data).hexdigest() != entry['sha256']:
        raise RuntimeError('Stage changed after review: ' + relative)
    destination = actual / relative
    expected = entry['baselineSha256']
    if expected is None:
        if destination.exists():
            raise RuntimeError('New target already exists: ' + relative)
    elif not destination.exists() or hashlib.sha256(destination.read_bytes()).hexdigest() != expected:
        raise RuntimeError('Actual source changed since stage snapshot: ' + relative)
for entry in record['sources']:
    relative = entry['file']
    destination = actual / relative
    destination.write_bytes((stage / relative).read_bytes())
    if hashlib.sha256(destination.read_bytes()).hexdigest() != entry['sha256']:
        raise RuntimeError('Post-copy hash mismatch: ' + relative)
(stage / 'source-copy.json').write_text(json.dumps({
    'kind': 'verified_exact_copy', 'baseline': head, 'sourceRoot': str(stage), 'destinationRoot': str(actual),
    'files': record['sources'],
}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('Exactly copied and verified five reviewed phase33 files.')
