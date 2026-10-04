import hashlib,json,pathlib,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
record=json.loads((stage/'source-copy.json').read_text(encoding='utf-8'))
assert git('rev-parse','HEAD')==record['baseline']
assert not git('diff','--cached','--name-only')
files=[row['path'] for row in record['files']]
assert len(files)==2 and set(git('diff','--name-only').splitlines())==set(files)
for row in record['files']:assert sha(root/row['path'])==sha(pathlib.Path(row['stagePath']))==row['stageSha256']
for name in ['root-types','mobile-types','recovery-fixtures','full-lint']:
    meta=json.loads((stage/(name+'.json')).read_text(encoding='utf-8'))
    assert meta['exitCode']==0 and sha(stage/meta['rawLog'])==meta['sha256'],name
subprocess.run(['git','add','--',*files],cwd=root,check=True)
subprocess.run(['git','diff','--cached','--check'],cwd=root,check=True)
assert set(git('diff','--cached','--name-only').splitlines())==set(files)
subprocess.run(['git','commit','-m','test(mobile): align recovery fixtures with verified content receipts'],cwd=root,check=True)
result={'sourceCommit':git('rev-parse','HEAD'),'baseline':record['baseline'],'files':record['files'],'productionChanges':[]}
(stage/'source-commit.json').write_text(json.dumps(result,indent=2)+'\n',encoding='utf-8')
print(json.dumps(result))
