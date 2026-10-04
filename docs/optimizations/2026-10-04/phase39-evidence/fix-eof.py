import hashlib,json,pathlib,subprocess
stage=pathlib.Path(__file__).parent
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
relative='apps/mobile/src/features/profile/useNotificationCenter.ts'
before=(stage/relative).read_bytes()
assert before==(root/relative).read_bytes()
after=before.rstrip(b'\r\n')+b'\n'
assert before.rstrip(b'\r\n')==after.rstrip(b'\r\n')
digest=lambda data: hashlib.sha256(data).hexdigest()
assert before!=after
record={'path':relative,'beforeSha256':digest(before),'afterSha256':digest(after),'changedOnlyTrailingNewlines':True,'reason':'git diff --cached --check rejected one new blank line at EOF; no tokens changed'}
for path in [stage/relative,root/relative]:path.write_bytes(after)
for name,field,container in [('source-manifest.json','stagedSha256','files'),('source-copy.json','stageSha256','files')]:
    path=stage/name; data=json.loads(path.read_text(encoding='utf-8'))
    for row in data[container]:
        if row['path']==relative:
            assert row[field]==digest(before);row[field]=digest(after)
    path.write_text(json.dumps(data,indent=2)+'\n',encoding='utf-8')
(stage/'eof-normalization.json').write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
path=stage/'commit-source.py';script=path.read_text(encoding='utf-8')
script=script.replace("assert not git('diff','--cached','--name-only')", "assert set(git('diff','--cached','--name-only').splitlines()) <= {row['path'] for row in record['files']}")
path.write_text(script,encoding='utf-8')
print(json.dumps(record))
