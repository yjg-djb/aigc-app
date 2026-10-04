import hashlib
import json
import pathlib

actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
previous = stage / 'source-copy.json'
backup = stage / 'source-copy-before-i18n.json'
if backup.exists():
    raise RuntimeError('Refusing to replace the first exact-copy evidence')
record = json.loads(previous.read_text(encoding='utf-8'))
for item in record['files']:
    if hashlib.sha256((actual / item['file']).read_bytes()).hexdigest() != item['sha256']:
        raise RuntimeError('Actual reviewed source has changed: ' + item['file'])
backup.write_bytes(previous.read_bytes())
relative = 'apps/mobile/src/features/content/useContentMutationController.ts'
(actual / relative).write_bytes((stage / relative).read_bytes())
for item in record['files']:
    data = (stage / item['file']).read_bytes()
    item['sha256'] = hashlib.sha256(data).hexdigest()
    item['bytes'] = len(data)
    if hashlib.sha256((actual / item['file']).read_bytes()).hexdigest() != item['sha256']:
        raise RuntimeError('Post-copy mismatch: ' + item['file'])
record['previousCopyEvidence'] = backup.name
record['followup'] = 'Two controller messages reuse existing zhCN.screenFocus.unconfirmed/inactive; no resource, component or style changes.'
previous.write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('Copied and verified the controller i18n reuse; original copy metadata retained.')
