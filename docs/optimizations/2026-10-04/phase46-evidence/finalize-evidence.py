from pathlib import Path
from datetime import datetime, timezone
import hashlib, json

stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def write(name, value): (stage/name).write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
paths = [
    'apps/mobile/src/shared/account/accountSessionRepository.ts',
    'apps/mobile/src/shared/account/accountWriteScope.ts',
    'apps/mobile/tests/account-receipt-recovery.test.tsx',
    'apps/mobile/scripts/mobile-contracts.test.mjs',
]
files = []
for relative in paths:
    original = stage/'baseline'/relative
    if original.exists(): assert (actual/relative).read_bytes() == original.read_bytes(), relative
    else: assert not (actual/relative).exists(), relative
    files.append({'path': relative, 'stagePath': str(stage/relative), 'stagedSha256': digest(stage/relative),
                  'originalSha256': digest(original) if original.exists() else None, 'bytes': (stage/relative).stat().st_size})
manifest = {'phase':46, 'status':'staged_frozen_pending_root_sync', 'baselineSource':'d11087707cdda1c94f5b33ccce913865de7e3531',
            'prerequisite':'Phase45 credential binding; its frozen scope is the baseline, not a second Phase46 credential fix.', 'files':files}
write('source-manifest.json', manifest)

relative = 'apps/mobile/scripts/mobile-contracts.test.mjs'
old, new = (stage/'baseline'/relative).read_bytes(), (stage/relative).read_bytes()
prefix = b'test("connects real profile and preference writes while keeping sensitive account actions bounded", async () => {'
def outside(value):
    start = value.index(prefix); end = value.index(b'\n});', start)+len(b'\n});')
    return value[:start]+value[end:]
assert outside(old) == outside(new)
assert old.count(b'\ntest(') == new.count(b'\ntest(')
static = {'kind':'staged_static_contract_verification', 'file':relative, 'unchangedOutsideOriginalCase':True,
          'beforeSha256':hashlib.sha256(old).hexdigest(), 'afterSha256':hashlib.sha256(new).hexdigest(),
          'beforeTopLevelCases':old.count(b'\ntest('), 'afterTopLevelCases':new.count(b'\ntest('),
          'baseline':'account-receipt-recovery-static-baseline-first.json', 'final':'account-receipt-recovery-static-final-final.json',
          'scope':'One obsolete const-variable source-shape assertion replaced with strict receipt caching, GET, version, release and post-receipt read-failure assertions. The complete original test body ran with staged source reads.',
          'counting':'One existing static case, not a new behavior defect or additional case in the full Node total.'}
write('account-receipt-static-contract-verification.json', static)
executions = []
for path in sorted(stage.glob('account-receipt-recovery-*.json')):
    data = json.loads(path.read_text(encoding='utf-8'))
    if data.get('kind') != 'recorded_execution_metadata' or 'rawLog' not in data: continue
    raw = Path(data['rawLog']); assert raw.exists() and digest(raw) == data['sha256'], path
    executions.append({'metadata':path.name, **data})
assert len(executions) == 17, len(executions)
write('account-receipt-recovery-verification.json', {
    'kind':'recorded_execution_metadata', 'phase':46, 'recordedAt':datetime.now(timezone.utc).isoformat(),
    'status':'staged_frozen_pending_root_sync', 'actualSourceModifiedByThisAgent':False, 'sourceManifest':'source-manifest.json',
    'files':files,
    'problem':'Within one surviving account write scope, a fully validated PATCH receipt followed by failed authoritative GET was forgotten; the existing retry resubmitted PATCH. Caching alone also required preserving the editor command when the first post-receipt GET returns 403/409.',
    'actualCallChain':['AccountCenterScreen','AccountWriteSections/useAccountWriteController','MobileSessionProvider.runAccountMutation','createAccountWriteScope','createAccountSessionRepository','typed MobileApiClient'],
    'implementation':[
        'One repository-local acknowledged receipt only, bound to method kind, normalized body and original idempotency key. Complete decoded receipt plus status/key/replayed/Request ID validation precedes caching.',
        'The same operation retries GET only; conflicting payload/key/kind cannot replace it. Successful authoritative version >= mutation version releases the one receipt.',
        'The optional repository lifetime signal comes from the existing write scope; disposal clears the receipt, aborts transport and blocks late use. No global state or persistent cache.',
        'Only an acknowledged operation authority GET server error other than 401 is wrapped as ACCOUNT_MUTATION_AUTHORITY_UNCONFIRMED. Outer status is null for the existing classifier; cause/trace/request/details retain the original read failure. Network/protocol retry semantics, original write rejections and authentication remain unchanged.',
    ],
    'baseline':{'metadata':'account-receipt-recovery-baseline-first.json','cases':9,'failed':9,'passed':0,'type':'Actual baseline behavior; real scope/repository/client with synthetic HTTP'},
    'additionalBehaviorRed':{'metadata':'account-receipt-recovery-staged-classifier-red-fixed-runner.json','cases':36,'failed':2,'passed':34,'type':'Intermediate cache implementation still caused real profile/preferences hooks to discard the command on first acknowledged GET403'},
    'finalBehavior':{'metadata':'account-receipt-recovery-regression-actual-prerequisite.json','passed':51,'newCases':36,'existingPhase45CredentialControls':15,
                     'hookCases':'Two real-hook cases each execute 403,409,malformed and stale-version authority paths. Looped scenarios are not counted as separate test cases.'},
    'existingNodeRegression':{'metadata':'account-receipt-recovery-scripts-first.json','passed':66,'includedInRootFullNodeSuite':True,'doNotAddAgainToRootNodeTotal':True},
    'staticContract':static,
    'checks':{
        'strictNoUncheckedIndexedAccess':{'metadata':'account-receipt-recovery-strict-first.json','exitCode':0,
          'entry':'node .tmp/uiux42-phase46/check-staged-types.cjs strict',
          'options':{'noEmit':True,'strict':True,'noUncheckedIndexedAccess':True,'target':'ES2022','module':'ESNext','moduleResolution':'Bundler','jsx':'react-jsx','lib':['ES2022','DOM','DOM.Iterable'],'allowImportingTsExtensions':True,'resolveJsonModule':True,'skipLibCheck':True,'esModuleInterop':True,'types':['node','vite/client','vitest/globals']},
          'scope':'Virtual TypeScript host overlays only the two staged production files and new test onto the actual repository dependency graph. The main tsconfig is not changed.'},
        'mobileTypes':{'metadata':'account-receipt-recovery-mobiletypes-final.json','exitCode':0},
        'productionAndNewTestLint':{'metadata':'account-receipt-recovery-lint-final.json','exitCode':0,'errors':0,'warnings':0},
        'staticScriptLint':{'metadata':'account-receipt-recovery-static-lint-final.json','exitCode':0,'errors':0,'warnings':0},
        'staticScriptSyntax':{'metadata':'account-receipt-recovery-static-syntax-final.json','exitCode':0},
    },
    'preservedIntermediateFailures':[
        {'metadata':'account-receipt-recovery-staged-expanded.json','passed':30,'failed':1,'classification':'Test expectation expected authentication for disposed in-flight GET; actual typed transport correctly returns REQUEST_CANCELLED. Corrected that exact expectation; no production change for it.'},
        {'metadata':'account-receipt-recovery-staged-classifier-red.json','passed':34,'failed':2,'classification':'Runner resolved nominal React18 renderer and actual React19 hook. Explicit existing actual dependency aliases corrected the runner; this is not business-red evidence.'},
        {'metadata':'account-receipt-recovery-regression-final.json','passed':36,'failedSuites':1,'classification':'External Phase45 stage entry could not be loaded through Vite /@fs; no Phase45 case executed.'},
        {'metadata':'account-receipt-recovery-regression-normalized-path.json','passed':36,'failedSuites':1,'classification':'Normalizing the external stage path did not resolve Vite loading. After root committed Phase45, the actual prerequisite entry ran and all 51 passed. No production/test source changed to fix this runner issue.'},
    ],
    'independentReview':{'reviewer':'creation_display_audit','productionAnd36Cases':'No remaining blocker; reviewed strict receipt, lifetime, wrapper classification and real editor red/green.',
                         'finalFourFiles':'Final four hashes confirmed, one static shape assertion replaced with five guarantees; original case/title count retained. Reviewer read 51/51 and static1/1 raw and found no remaining blocker. No repeated execution by reviewer.'},
    'boundaries':[
        'This recovery survives only the same repository/write-scope lifetime. Provider re-verification, refresh, account replacement, unmount/disposal or process restart do not retain this private receipt.',
        'If repository GET succeeds and later Provider final secure-summary verification fails, Provider disposes/recreates its scope. This separate boundary is not claimed recovered by Phase46.',
        'Current GET version equal to or greater than mutation remains the pre-existing accepted authority semantics. This change does not assert that current fields still equal the original input after later changes.',
        'No available UI JSX, styles, controls, text resources, native dependency, shared classifier or Provider architecture changed. No build, install, deploy, live API or real account mutation.',
        'All original failures and raw outputs are retained; intermediate repeated runs are not added to test totals. A zero-byte compiler/lint log is indexed with the actual recorded exit code, not fabricated evidence.',
    ],
    'executions':executions,
})
print(json.dumps({'files':len(files),'verifiedRawLogs':len(executions),'staticOutsideCaseByteEqual':True,'manifest':str(stage/'source-manifest.json')},indent=2))
