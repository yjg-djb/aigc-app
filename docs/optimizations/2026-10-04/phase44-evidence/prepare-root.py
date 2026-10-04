import hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
baseline=git('rev-parse','checkpoint/uiux-42-phase44-20261005^{commit}')
assert git('rev-parse','HEAD')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
manifest=json.loads((stage/'source-manifest.json').read_text(encoding='utf-8'))
metadata=json.loads((stage/'designer-order-cleanup-staged-verification.json').read_text(encoding='utf-8'))
dependency=metadata['dependency'];assert sha(root/dependency['path'])==dependency['sha256']
files=[{'path':r['path'],'stageSha256':r['sha256'],'actualSha256':r.get('baselineSha256')} for r in manifest['files']]
assert len(files)==3
for row in files:
    assert sha(stage/row['path'])==row['stageSha256']
    if row['actualSha256'] is None:assert not (root/row['path']).exists()
    else:assert sha(root/row['path'])==row['actualSha256']
panel='apps/mobile/src/features/commerce/DesignerOrderPanel.tsx'
suffix=lambda path:path.read_bytes().replace(b'\r\n',b'\n').split(b'  return <View style={styles.card}>',1)[1]
assert suffix(stage/panel)==suffix(root/panel)
for row in files:shutil.copyfile(stage/row['path'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase44-20261005','files':files,'stageBaseline':manifest['baseline'],'dependency':dependency},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase43/run-root-check.py').read_text(encoding='utf-8')
runner=runner.replace("'apps/mobile/tests/designer-cart-removal-recovery.test.tsx',", "'apps/mobile/tests/designer-order-cart-cleanup.test.tsx', 'apps/mobile/tests/designer-order-recovery.test.tsx', 'apps/mobile/tests/designer-order-invalidation.test.tsx', 'apps/mobile/tests/designer-cart-removal-recovery.test.tsx',")
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
commit=(stage.parent/'uiux42-phase43/commit-source.py').read_text(encoding='utf-8')
commit=commit.replace('fix(mobile): resume designer cart removals from existing retry action','fix(mobile): recover cart cleanup for the original resolved designer order')
(stage/'commit-source.py').write_text(commit,encoding='utf-8')
print(json.dumps({'copied':files,'baseline':baseline,'presentationSuffixEqual':True}))
