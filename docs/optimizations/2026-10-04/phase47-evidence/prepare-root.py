import hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
baseline=git('rev-parse','checkpoint/uiux-42-phase47-20261005^{commit}')
assert git('rev-parse','HEAD')==baseline=='684b4d3da7898dbab4a9384915f9178ad26cb9db'
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
sources=[('reaction','reaction-fixture-verification.json','3845bd56f8fc7d477ddb541c20c51bf492daf09696c922bed0eef752db5f630e'),('comments','source-manifest.json','870401fb14ee7ec3a7934dd5b6bbeb261dc475cca8e77d07a6dba6f99b5b004b')]
rows=[]
for lane,metadata,expected in sources:
    manifest=json.loads((stage/lane/metadata).read_text(encoding='utf-8'))
    assert len(manifest['files'])==1
    row=manifest['files'][0];relative=row['path']
    assert relative.startswith('apps/mobile/tests/') and relative.endswith('.test.tsx')
    assert sha(stage/lane/relative)==row['stagedSha256']==expected
    assert sha(root/relative)==row['originalSha256']
    rows.append({'path':relative,'stagePath':str(stage/lane/relative),'stageSha256':expected,'actualSha256':row['originalSha256']})
for row in rows:shutil.copyfile(row['stagePath'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase47-20261005','files':rows},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase45/run-root-check.py').read_text(encoding='utf-8')
runner=runner.replace("'account-binding'","'recovery-fixtures'").replace("'--environment', 'node', 'apps/mobile/tests/account-write-credential-binding.test.tsx'","'apps/mobile/tests/home-reaction-recovery.test.tsx', 'apps/mobile/tests/home-comments-recovery.test.tsx'")
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
print(json.dumps({'copiedTestsOnly':rows,'baseline':baseline}))
