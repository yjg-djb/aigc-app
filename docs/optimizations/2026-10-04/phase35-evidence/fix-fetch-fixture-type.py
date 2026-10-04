import hashlib
import json
import pathlib
import shutil

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
name='tests/unit/mobile-commerce-credential-binding.test.ts'
before=(stage/name).read_text(encoding='utf-8')
assert before==(root/name).read_text(encoding='utf-8')
assert before.count('vi.fn<typeof fetch>()')==1
after=before.replace('vi.fn<typeof fetch>()','vi.fn<typeof success>()')
old=hashlib.sha256((root/name).read_bytes()).hexdigest()
(stage/name).write_text(after,encoding='utf-8')
shutil.copyfile(stage/name,root/name)
new=hashlib.sha256((root/name).read_bytes()).hexdigest()
path=stage/'source-copy.json'
shutil.copyfile(path,stage/'source-copy-before-root-types.json')
copy=json.loads(path.read_text(encoding='utf-8'))
for row in copy['files']:
    if row['path']==name: row['sha256']=new
copy['postCopyFixtureTypeFix']={'path':name,'beforeSha256':old,'afterSha256':new,'reason':'Mock<typeof fetch> collapses merged root fetch overloads to a narrower final signature. Use the actual explicitly typed synthetic success function; runtime behavior unchanged, no cast or any.'}
path.write_text(json.dumps(copy,indent=2)+'\n',encoding='utf-8')
for script in ['commit-source.py','archive-phase35.py']:
    path=stage/script
    value=path.read_text(encoding='utf-8').replace("['root-types','mobile-types','credential-units'","['root-types-final','mobile-types','credential-units-final'")
    value=value.replace("[('credential-units',18)","[('credential-units-final',18)")
    path.write_text(value,encoding='utf-8')
print(json.dumps(copy['postCopyFixtureTypeFix']))
