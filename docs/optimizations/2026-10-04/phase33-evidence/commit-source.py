import hashlib
import json
import pathlib
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
baseline='73236d10b6e958b16b37097bc24e7aecd063801d'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
assert git('rev-parse','HEAD')==baseline
assert not git('diff','--cached','--name-only')
metadata=json.loads((stage/'source-copy.json').read_text(encoding='utf-8'))
files=[row['file'] for row in metadata['files']]+['apps/mobile/scripts/mobile-contracts.test.mjs']
assert len(files)==6
assert set(git('diff','--name-only').splitlines())==set(files)-{'apps/mobile/tests/public-content-mutation-recovery.test.tsx'}
for row in metadata['files']: assert sha(root/row['file'])==row['sha256']
for file in files: assert sha(root/file)==sha(stage/file)
for name in ['root-types','mobile-types','mobile-lifecycle','content-units','mobile-contracts-final','full-lint','mobile-guardrails','staging-binding','architecture']:
    record=json.loads((stage/(name+'.json')).read_text(encoding='utf-8'))
    assert record['exitCode']==0 and sha(stage/record['rawLog'])==record['sha256'],name
subprocess.run(['git','add','--',*files],cwd=root,check=True)
subprocess.run(['git','diff','--cached','--check'],cwd=root,check=True)
assert set(git('diff','--cached','--name-only').splitlines())==set(files)
subprocess.run(['git','commit','-m','fix(mobile): retain original public interaction recovery'],cwd=root,check=True)
result={'sourceCommit':git('rev-parse','HEAD'),'baseline':baseline,'files':[{'path':file,'sha256':sha(root/file)} for file in files]}
(stage/'source-commit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
