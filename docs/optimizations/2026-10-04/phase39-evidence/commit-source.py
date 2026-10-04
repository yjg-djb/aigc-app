import hashlib
import json
import pathlib
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
record=json.loads((stage/'source-copy.json').read_text(encoding='utf-8'))
assert git('rev-parse','HEAD')==record['baseline']
assert set(git('diff','--cached','--name-only').splitlines()) <= {row['path'] for row in record['files']}
files=[row['path'] for row in record['files']]
assert set(git('diff','HEAD','--name-only').splitlines())==set(files)
for row in record['files']: assert sha(root/row['path'])==sha(stage/row['path'])==row['stageSha256']
for name in ['root-types','mobile-types','notification-hooks','notification-units','mobile-contracts','full-lint','mobile-guardrails','staging-binding','architecture']:
    meta=json.loads((stage/(name+'.json')).read_text(encoding='utf-8'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
subprocess.run(['git','add','--',*files],cwd=root,check=True)
subprocess.run(['git','diff','--cached','--check'],cwd=root,check=True)
assert set(git('diff','--cached','--name-only').splitlines())==set(files)
subprocess.run(['git','commit','-m','fix(mobile): retain notification intent and recover acknowledged writes'],cwd=root,check=True)
result={'sourceCommit':git('rev-parse','HEAD'),'baseline':record['baseline'],'files':record['files']}
(stage/'source-commit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
