import hashlib,json,pathlib,shutil,subprocess
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');stage=pathlib.Path(__file__).parent
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()
old=json.loads((stage/'source-copy.json').read_text(encoding='utf-8'))
manifest=json.loads((stage/'source-manifest-final-v2.json').read_text(encoding='utf-8'))
assert subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()==old['baseline']
assert manifest['incrementalPaths']==['apps/mobile/scripts/mobile-contracts.test.mjs']
for row in manifest['files']:
    assert sha(root/row['path'])==row['actualBeforeV2Sha256']
    assert sha(stage/row['path'])==row['stagedSha256']
for relative in manifest['incrementalPaths']:shutil.copyfile(stage/relative,root/relative)
final={'baseline':old['baseline'],'checkpoint':old['checkpoint'],'files':[{'path':r['path'],'stageSha256':r['stagedSha256'],'actualSha256':r['originalSha256']} for r in manifest['files']]}
(stage/'source-copy-final-v2.json').write_text(json.dumps(final,indent=2)+'\n',encoding='utf-8')
commit=(stage/'commit-source.py').read_text(encoding='utf-8')
commit=commit.replace("stage/'source-copy.json'","stage/'source-copy-final-v2.json'")
commit=commit.replace("'mobile-contracts','full-lint'","'mobile-contracts-final','full-lint-final'")
(stage/'commit-source-final.py').write_text(commit,encoding='utf-8')
print('Copied only mobile-contracts.test.mjs v2; preserved v1 evidence and production hashes.')
