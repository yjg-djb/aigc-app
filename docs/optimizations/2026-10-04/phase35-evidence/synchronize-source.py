import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
baseline='43a8b3b9077bf6b3030a02276915b402c5d41643'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
assert git('rev-parse','HEAD')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase35-20261005^{commit}')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
record=json.loads((stage/'credential-independent-verification.json').read_text(encoding='utf-8'))
assert len(record['manifest'])==5
copied=[]
for row in record['manifest']:
    path=root/row['path']
    assert sha(stage/row['path'])==row['sha256']
    if row['kind']=='new-unit': assert not path.exists()
    else: assert git('rev-parse',baseline+':'+row['path'])==git('rev-parse',record['headAtReview']+':'+row['path'])
    copied.append({**row,'baselineSha256':sha(path) if path.exists() else None})
for row in copied:
    shutil.copyfile(stage/row['path'],root/row['path'])
    assert sha(root/row['path'])==row['sha256']
result={'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase35-20261005','files':copied,'method':'Exact copy with original Git blob continuity and final stage/actual byte hashes'}
(stage/'source-copy.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
