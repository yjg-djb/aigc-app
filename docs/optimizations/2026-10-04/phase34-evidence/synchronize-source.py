import hashlib
import json
import pathlib
import shutil
import subprocess
import sys

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
baseline=sys.argv[1]
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
assert git('rev-parse','HEAD')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase34-20261005^{commit}')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
record=json.loads((stage/'designer-draft-initialization-verification.json').read_text(encoding='utf-8'))
for row in record['files']:
    path=root/row['path']
    assert sha(stage/row['path'])==row['stagedSha256']
    if 'actualAndOriginalSha256' in row: assert sha(path)==row['actualAndOriginalSha256']
    else: assert not path.exists()
for row in record['files']:
    shutil.copyfile(stage/row['path'],root/row['path'])
    assert sha(root/row['path'])==row['stagedSha256']
result={'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase34-20261005','files':record['files'],'method':'Exact copy after verifying current HEAD, pristine tracked tree and original/staged bytes'}
(stage/'source-copy.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
