import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
baseline='9e01a6ecace376b103511983b9486d6bd46878df'
assert git('rev-parse','HEAD')==git('rev-parse','checkpoint/uiux-42-phase39-20261005^{commit}')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
manifest=json.loads((stage/'source-manifest.json').read_text(encoding='utf-8'))
files=[{'path':r['path'],'stageSha256':r['stagedSha256'],'actualSha256':r['originalSha256']} for r in manifest['files']]
assert len(files)==5
for row in files:
    assert sha(stage/row['path'])==row['stageSha256']
    if row['actualSha256'] is None: assert not (root/row['path']).exists()
    else: assert sha(root/row['path'])==row['actualSha256']
for row in files: shutil.copyfile(stage/row['path'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase39-20261005','files':files},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase38/run-root-check.py').read_text(encoding='utf-8')
runner=runner.replace("'apps/mobile/tests/notification-credential-binding.test.tsx',", "'apps/mobile/tests/notification-recovery-lifecycle.test.tsx', 'apps/mobile/tests/notification-credential-binding.test.tsx',")
runner=runner.replace("'tests/unit/mobile-notification-page-continuity.test.ts',", "'tests/unit/mobile-notification-page-continuity.test.ts', 'tests/unit/notification-authority.test.ts', 'tests/unit/notification-api.test.ts',")
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
commit=(stage.parent/'uiux42-phase38/commit-source.py').read_text(encoding='utf-8')
commit=commit.replace('fix(mobile): bind notification requests to original credentials','fix(mobile): retain notification intent and recover acknowledged writes')
(stage/'commit-source.py').write_text(commit,encoding='utf-8')
print(json.dumps({'copied':files,'baseline':baseline}))
