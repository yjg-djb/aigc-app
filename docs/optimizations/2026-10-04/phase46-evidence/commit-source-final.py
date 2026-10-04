import hashlib
import json
import pathlib
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
record=json.loads((stage/'source-copy-final-v2.json').read_text(encoding='utf-8'))
assert git('rev-parse','HEAD')==record['baseline']
assert not git('diff','--cached','--name-only')
files=[row['path'] for row in record['files']]
assert set(git('diff','--name-only').splitlines())==set(row['path'] for row in record['files'] if row['actualSha256'] is not None)
for row in record['files']: assert sha(root/row['path'])==sha(stage/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','account-recovery','mobile-contracts-final','full-lint-final','mobile-guardrails','staging-binding','architecture']:
    meta=json.loads((stage/(name+'.json')).read_text(encoding='utf-8'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
subprocess.run(['git','add','--',*files],cwd=root,check=True)
subprocess.run(['git','diff','--cached','--check'],cwd=root,check=True)
assert set(git('diff','--cached','--name-only').splitlines())==set(files)
subprocess.run(['git','commit','-m','fix(mobile): resume acknowledged account updates with authority reads'],cwd=root,check=True)
result={'sourceCommit':git('rev-parse','HEAD'),'baseline':record['baseline'],'files':record['files']}
(stage/'source-commit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
