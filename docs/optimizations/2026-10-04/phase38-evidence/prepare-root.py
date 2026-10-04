import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
baseline='9856a58abc7f4705191ca788de3eeb97d124b361'
assert git('rev-parse','HEAD')==git('rev-parse','checkpoint/uiux-42-phase38-20261005^{commit}')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
manifest=json.loads((stage/'notification-binding-staged-verification.json').read_text(encoding='utf-8'))
files=manifest['manifest']; assert len(files)==2
for row in files:
    assert sha(stage/row['path'])==row['stageSha256']
    if row['actualSha256'] is None: assert not (root/row['path']).exists()
    else: assert sha(root/row['path'])==row['actualSha256']
for row in files: shutil.copyfile(stage/row['path'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase38-20261005','files':files},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase36/run-root-check.py').read_text(encoding='utf-8')
start=runner.index("    'root-test-types':")
end=runner.index("    'mobile-types':",start)
runner=runner[:start]+"    'notification-hooks': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts', 'apps/mobile/tests/notification-credential-binding.test.tsx', 'apps/mobile/tests/screen-focus.test.tsx', '--reporter=verbose'],\n    'notification-units': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/mobile-notification-repository.test.ts', 'tests/unit/mobile-notification-mutation-authority.test.ts', 'tests/unit/mobile-notification-page-continuity.test.ts', '--reporter=verbose'],\n    'mobile-contracts': ['node', '--test', 'apps/mobile/scripts/mobile-contracts.test.mjs'],\n"+runner[end:]
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
commit=(stage.parent/'uiux42-phase37/commit-source.py').read_text(encoding='utf-8')
commit=commit.replace("'person-units'","'notification-hooks','notification-units','mobile-contracts'")
start=commit.index("pg=json.loads(");end=commit.index("subprocess.run(['git','add'",start)
commit=commit[:start]+commit[end:]
commit=commit.replace('fix(media): reconcile committed safety journal acknowledgements','fix(mobile): bind notification requests to original credentials')
(stage/'commit-source.py').write_text(commit,encoding='utf-8')
print(json.dumps({'copied':files,'baseline':baseline}))
