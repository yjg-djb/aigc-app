import hashlib
import json
import pathlib
import subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args):
    result=subprocess.run(['git',*args],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
    if result.returncode: raise RuntimeError(result.stdout.decode('utf-8',errors='replace'))
    return result.stdout.decode('utf-8',errors='replace').strip()
assert git('rev-parse','HEAD')=='dbe7b318369894035b4783a317ddf9698a9e3e58'
paths=json.loads((stage/'final-source-hashes.json').read_text(encoding='utf-8'))
assert len(paths)==13
assert all(hashlib.sha256((root/name).read_bytes()).hexdigest()==value for name,value in paths.items())
assert not git('diff','--cached','--name-only')
git('add','--',*paths)
assert set(git('diff','--cached','--name-only').splitlines())==set(paths)
git('diff','--cached','--check')
print(git('commit','-m','fix(content): preserve original consumer mutation receipts'))
print(git('rev-parse','HEAD'))
