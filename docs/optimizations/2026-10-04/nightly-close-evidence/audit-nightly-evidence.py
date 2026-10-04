import hashlib,json,pathlib,subprocess,sys
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
docs=root/'docs/optimizations/2026-10-04'
last=int(sys.argv[1]);label=sys.argv[2]
assert label.replace('-','').isalnum()
output=stage/(label+'.json');assert not output.exists()
def git(*args):return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(data):return hashlib.sha256(data).hexdigest()
head=git('rev-parse','HEAD')
phases=[]
for number in range(28,last+1):
    folder=docs/f'phase{number}-evidence'
    scope=json.loads((folder/'change-scope.json').read_text(encoding='utf-8-sig'))
    source=scope['sourceCommit'];baseline=scope['baselineCommit']
    assert subprocess.run(['git','merge-base','--is-ancestor',source,head],cwd=root).returncode==0
    assert subprocess.run(['git','merge-base','--is-ancestor',baseline,source],cwd=root).returncode==0
    checkpoint=scope.get('checkpoint')
    if checkpoint:assert git('rev-parse',checkpoint+'^{commit}')==baseline
    for row in scope['files']:
        if 'gitBlob' in row:assert git('rev-parse',source+':'+row['path'])==row['gitBlob']
    verified=0
    for line in (folder/'SHA256SUMS.txt').read_text(encoding='utf-8').splitlines():
        expected,name=line.split('  ',1)
        path=folder/name
        assert path.resolve().is_relative_to(folder.resolve())
        assert sha(path.read_bytes())==expected,(number,name)
        verified+=1
    phases.append({'phase':number,'sourceCommit':source,'baselineCommit':baseline,'checkpoint':checkpoint,'sourceFiles':len(scope['files']),'verifiedArchivedDigests':verified})
tracked=git('status','--porcelain','--untracked-files=no')
assert not tracked,tracked
result={'kind':'read_only_nightly_evidence_audit','head':head,'phaseRange':[28,last],'phases':phases,'sourceCommitsAreAncestors':True,'checkpointBindingsVerified':True,'phaseSourceGitBlobsVerified':True,'archivedDigestsVerified':sum(row['verifiedArchivedDigests'] for row in phases),'trackedWorkingTreeClean':True,'untrackedSummary':git('status','--short'),'limits':['Read-only source/checkpoint/hash verification, not new business test cases','Phase test suites overlap; this audit never sums test totals','Per-phase raw working-tree SHA can differ from Git blob line endings; Git blob IDs and archived evidence SHA are verified separately','No proof of deployed source, phone version, real business state or native SDK admission']}
output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'head':head,'phases':len(phases),'archivedDigestsVerified':result['archivedDigestsVerified'],'trackedWorkingTreeClean':True}))
