from pathlib import Path
from datetime import datetime, timezone
import hashlib, json
stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
digest=lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
paths=['apps/mobile/src/shared/account/accountWriteScope.ts','apps/mobile/tests/account-write-credential-binding.test.tsx','apps/mobile/scripts/account-write-scope.test.mjs']
files=[]
for relative in paths:
    original=actual/relative
    files.append({'path':relative,'stagedSha256':digest(stage/relative),'originalSha256':digest(original) if original.is_file() else None})
    baseline=stage/'baseline'/relative
    if baseline.is_file(): assert digest(original)==digest(baseline), f'Owned source changed: {relative}'
executions=[]
for path in sorted(stage.glob('account-write-binding-*.json')):
    item=json.loads(path.read_text(encoding='utf-8'))
    if item.get('kind')!='recorded_execution_metadata' or 'rawLog' not in item: continue
    raw=Path(item['rawLog']); assert raw.is_file() and digest(raw)==item['sha256']
    executions.append({'metadata':path.name,'rawLog':raw.name,'exitCode':item['exitCode'],'rawSha256':item['sha256'],'argv':item['argv'],'cwd':item['cwd']})
(stage/'source-manifest.json').write_text(json.dumps({'kind':'staged_source_manifest','actualSourceModified':False,'files':files},indent=2)+'\n',encoding='utf-8')
metadata={
    'kind':'recorded_execution_metadata','phase':45,'recordedAt':datetime.now(timezone.utc).isoformat(),'status':'staged_only',
    'sourceManifest':'source-manifest.json','checkpoint':'Root creates the checkpoint before actual application; unchanged original owned-file hashes identify the baseline.',
    'realCallPath':'AccountCenterScreen -> AccountWriteSections/useAccountWriteController -> MobileSessionProvider.runAccountMutation -> createAccountWriteScope -> account repository -> typed MobileApiClient',
    'baseline':{'tests':15,'failed':8,'passed':7,'rawLog':'account-write-binding-baseline-first.log','implementation':'Exact baseline scope plus actual repository/API client. Synthetic HTTP observed real dispatch; no real credentials, services, or native SDK calls.'},
    'finalNewTests':{'tests':15,'passed':15,'rawLog':'account-write-binding-staged-final.log'},
    'finalExistingRegression':{'tests':33,'passed':33,'breakdown':{'accountWriteScope':12,'accountEditSession':14,'accountEditingPolicy':7},'rawLog':'account-write-binding-scripts-urlfixed.log'},
    'preservedRunnerFailure':{'rawLog':'account-write-binding-scripts-final.log','exitCode':1,'executedBusinessCases':0,'cause':'Temporary Node --import argument used a Windows absolute path instead of a file URI. Corrected only the runner; no production/test assertion was weakened.'},
    'finalStrict':{'metadata':'account-write-binding-strict-final.json','exitCode':0,'options':'strict and noUncheckedIndexedAccess with staged compiler-host overlay'},
    'finalMobileTypes':{'metadata':'account-write-binding-mobiletypes-final.json','exitCode':0},
    'finalTargetLint':{'metadata':'account-write-binding-lint-final.json','exitCode':0},
    'executionIndex':executions,
    'productionChange':'Exactly one line in scoped(request): expectedSessionBinding: options.sessionBinding is written after ...request. Both request and requestWithMetadata wrappers use this same function; callers cannot override the owner binding.',
    'existingFixtureChange':'The existing send-time disposal test now explicitly gives syntheticSessionProvider the same binding as its account scope. Every original assertion remains unchanged.',
    'covered':[
        'Matching profile/preferences PATCH plus GET and direct verification GET.',
        'A secure summary with B actual initial credentials, including a delayed initial credential read, cannot dispatch.',
        'After valid A PATCH, a B credential snapshot cannot dispatch its following authority GET.',
        'A response arriving after an actual credential binding change remains rejected by the unchanged client fence.',
        'A renewed token with the same binding remains usable and the next GET uses that current token.',
    ],
    'alreadyClosedNotReimplemented':[
        'a9645893d originally bound account save/reconciliation to lifecycle, including summary checks and cancellation.',
        '96337d958 froze account editor commands and retained sticky unknown results through later rejection.',
        '5aa1d064f enforced account lifecycle editing eligibility.',
    ],
    'limits':[
        'The 15 new tests include seven baseline controls; not a claim of 15 distinct bugs.',
        'This only closes the gap between summary verification and typed-client credential capture. It does not introduce receipt caching or change ambiguous retry behavior.',
        'Repository acknowledged-PATCH then failed-GET recovery is a separate candidate and remains unchanged.',
        'No JSX/layout/style/control/i18n/native SDK/dependency changes, build, deployment, or real account writes.',
    ],
}
(stage/'account-write-credential-verification.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'files':len(files),'rawExecutionsVerified':len(executions)},indent=2))
