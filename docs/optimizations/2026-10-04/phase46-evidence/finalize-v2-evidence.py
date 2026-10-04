from pathlib import Path
from datetime import datetime, timezone
import copy, hashlib, json

stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name, value): (stage/name).write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
previous = json.loads((stage/'source-manifest.json').read_text(encoding='utf-8'))
manifest = copy.deepcopy(previous)
for entry in manifest['files']:
    relative = entry['path']; frozen = stage/'frozen-v1'/relative
    assert digest(frozen) == entry['stagedSha256'], relative
    assert digest(actual/relative) == entry['stagedSha256'], relative
    if relative != 'apps/mobile/scripts/mobile-contracts.test.mjs': assert digest(stage/relative) == entry['stagedSha256'], relative
    entry['previousStagedSha256'] = entry['stagedSha256']
    entry['actualBeforeV2Sha256'] = digest(actual/relative)
    entry['stagedSha256'] = digest(stage/relative)
    entry['bytes'] = (stage/relative).stat().st_size
manifest.update({'version':2,'recordedAt':datetime.now(timezone.utc).isoformat(),
                 'status':'staged_v2_frozen_only_static_script_changed',
                 'previousManifest':'source-manifest.json', 'frozenV1Directory':'frozen-v1',
                 'incrementalPaths':['apps/mobile/scripts/mobile-contracts.test.mjs']})
write('source-manifest-final-v2.json', manifest)

old = (stage/'frozen-v1/apps/mobile/scripts/mobile-contracts.test.mjs').read_bytes()
new = (stage/'apps/mobile/scripts/mobile-contracts.test.mjs').read_bytes()
titles = [b'writes account profile with version and idempotency before an authoritative re-read',
          b'routes approved OIDC and SecureStore only through the platform adapter and formal provider']
def outside(value):
    for title in titles:
        start=value.index(b'test("'+title+b'", async () => {'); end=value.index(b'\n});',start)+len(b'\n});')
        value=value[:start]+b'<UNCHANGED-TEST-POSITION>'+value[end:]
    return value
assert outside(old)==outside(new)
assert old.count(b'\ntest(')==new.count(b'\ntest(')==137

meta = json.loads((stage/'account-receipt-recovery-verification.json').read_text(encoding='utf-8'))
meta.update({'version':2,'recordedAt':datetime.now(timezone.utc).isoformat(),'sourceManifest':'source-manifest-final-v2.json',
             'previousVerification':'account-receipt-recovery-verification.json','files':manifest['files'],
             'status':'staged_v2_frozen_only_static_script_changed'})
root_failure=json.loads((stage/'mobile-contracts.json').read_text(encoding='utf-8'))
assert digest(stage/root_failure['rawLog'])==root_failure['sha256']
assert root_failure['exitCode']==1
meta['v2Changes']={
    'cause':'Root full Node regression exposed two existing assertions which did not admit the new optional lifecycle signal. Production and all 36 new tests remain byte-identical to the reviewed v1.',
    'rootFullBaseline':{'cases':940,'passed':938,'failed':2,'metadata':root_failure},
    'changes':[
        'The original profile write contract now supplies one explicit AbortController.signal. Its complete deepEqual retains path/method/auth/key/body and adds the exact same signal; the following GET must retain required auth and the identical signal.',
        'The OIDC source contract now exactly requires auth:required and signal:options.signal for the account GET. All other assertions remain unchanged.',
    ],
    'unchangedOutsideTwoOriginalCasesBytes':True,'original137CaseTitlesPreserved':True,
    'frozenV1Directory':'frozen-v1','actualSourceEditedByThisAgent':False,
}
new_exec=[]
for name in ['account-receipt-recovery-static-v2-baseline-first.json','account-receipt-recovery-static-v2-final-final.json',
             'account-receipt-recovery-contracts-v2-final.json','account-receipt-recovery-static-lint-final-v2.json','account-receipt-recovery-static-syntax-final-v2.json']:
    data=json.loads((stage/name).read_text(encoding='utf-8')); assert digest(Path(data['rawLog']))==data['sha256']
    new_exec.append({'metadata':name,**data})
for data in meta['executions']:
    assert digest(Path(data['rawLog']))==data['sha256']
meta['executions']+=new_exec
meta['v2Changes']['targetedCases']={'baseline':{'passed':1,'failed':2,'metadata':new_exec[0]['metadata']},'final':{'passed':3,'failed':0,'metadata':new_exec[1]['metadata']}}
meta['fullNodeContracts']={'passed':940,'failed':0,'metadata':new_exec[2]['metadata'],'existing66AlreadyIncluded':True,'targeted3AlreadyIncluded':True,
                         'rootShouldNotAddRepeatedIntermediateOrSubsetCounts':True}
meta['checks']['staticScriptLint']={'metadata':new_exec[3]['metadata'],'exitCode':0,'errors':0,'warnings':0}
meta['checks']['staticScriptSyntax']={'metadata':new_exec[4]['metadata'],'exitCode':0}
meta['staticContract']['v2Update']='Two additional original cases only; see v2Changes. V1 single-case evidence and its source snapshot remain retained.'
meta['independentReview']['v2']='Final two-case adaptation has been requested for read-only review; no production change.'
write('account-receipt-recovery-verification-final-v2.json',meta)
print(json.dumps({'manifest':'source-manifest-final-v2.json','metadata':'account-receipt-recovery-verification-final-v2.json',
                  'files':4,'incremental':manifest['files'][-1],'preservedV1':True,'verifiedExecutionRawLogs':len(meta['executions'])},indent=2))
