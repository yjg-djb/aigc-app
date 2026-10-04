import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
baseline='cedd37a3f8db2047cb0f57545fe25c0d17cf67da'
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
assert git('rev-parse','HEAD')==baseline
assert git('rev-parse','checkpoint/uiux-42-phase36-20261005^{commit}')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
record=json.loads((stage/'source-manifest.json').read_text(encoding='utf-8'))
assert len(record['files'])==10
for row in record['files']:
    path=root/row['path']
    assert sha(stage/row['path'])==row['stagedSha256']
    if row['originalSha256'] is None: assert not path.exists()
    else: assert sha(path)==row['originalSha256']
for row in record['files']:
    shutil.copyfile(stage/row['path'],root/row['path'])
    assert sha(root/row['path'])==row['stagedSha256']
result={'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase36-20261005','files':record['files'],'method':'Exact copy of independently reviewed stage files after checkpoint and original/staged byte verification'}
(stage/'source-copy.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
