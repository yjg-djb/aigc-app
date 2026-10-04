import hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
baseline=git('rev-parse','checkpoint/uiux-42-phase46-20261005^{commit}')
assert git('rev-parse','HEAD')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
manifest=json.loads((stage/'source-manifest.json').read_text(encoding='utf-8'))
files=[{'path':r['path'],'stageSha256':r['stagedSha256'],'actualSha256':r['originalSha256']} for r in manifest['files']]
assert len(files)==4
for row in files:
    assert sha(stage/row['path'])==row['stageSha256']
    if row['actualSha256'] is None:assert not (root/row['path']).exists()
    else:assert sha(root/row['path'])==row['actualSha256']
for row in files:shutil.copyfile(stage/row['path'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase46-20261005','files':files},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase41/run-root-check.py').read_text(encoding='utf-8')
start=runner.index("    'favorite-hooks':");end=runner.index("    'mobile-contracts':",start)
runner=runner[:start]+"    'account-recovery': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', 'apps/mobile/tests/navigation-lifecycle.config.ts', 'apps/mobile/tests/account-receipt-recovery.test.tsx', 'apps/mobile/tests/account-write-credential-binding.test.tsx', '--reporter=verbose'],\n"+runner[end:]
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
commit=(stage.parent/'uiux42-phase41/commit-source.py').read_text(encoding='utf-8')
commit=commit.replace("'favorite-hooks'","'account-recovery'")
commit=commit.replace('fix(mobile): preserve product favorite intent across uncertain results','fix(mobile): resume acknowledged account updates with authority reads')
(stage/'commit-source.py').write_text(commit,encoding='utf-8')
print(json.dumps({'copied':files,'baseline':baseline}))
