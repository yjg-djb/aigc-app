from pathlib import Path
from datetime import datetime, timezone
import hashlib, json
stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
digest=lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
paths=['apps/mobile/src/features/market/productFavoriteController.ts','apps/mobile/src/features/market/useProductFavorite.ts','apps/mobile/tests/product-favorite-recovery.test.tsx']
files=[]
for relative in paths:
    original=actual/relative
    files.append({'path':relative,'stagedSha256':digest(stage/relative),'originalSha256':digest(original) if original.is_file() else None})
    baseline=stage/'baseline'/relative
    if baseline.is_file(): assert digest(original)==digest(baseline), f'Owned source changed: {relative}'
executions=[]
for path in sorted(stage.glob('product-favorite-*.json')):
    if path.name=='product-favorite-recovery-verification.json': continue
    item=json.loads(path.read_text(encoding='utf-8'))
    if item.get('kind')!='recorded_execution_metadata' or 'rawLog' not in item: continue
    raw=Path(item['rawLog']); assert raw.is_file() and digest(raw)==item['sha256']
    executions.append({'metadata':path.name,'rawLog':raw.name,'exitCode':item['exitCode'],'rawSha256':item['sha256'],'argv':item['argv'],'cwd':item['cwd']})
(stage/'source-manifest.json').write_text(json.dumps({'kind':'staged_source_manifest','actualSourceModified':False,'files':files},indent=2)+'\n',encoding='utf-8')
metadata={
    'kind':'recorded_execution_metadata','phase':41,'recordedAt':datetime.now(timezone.utc).isoformat(),'status':'staged_only',
    'sourceManifest':'source-manifest.json','checkpoint':'Root will checkpoint the actual repository before applying these staged files; baseline owned-file SHA256 identities are recorded separately.',
    'realCallPath':'PublicProductDetailScreen -> ProductDetailContent -> useProductFavorite -> createProductFavoriteController -> createProductFavorites -> single typed MobileApiClient',
    'baseline':{'tests':10,'failed':8,'passed':2,'rawLog':'product-favorite-baseline-first.log','implementation':'Exact two baseline production files overlaid, real typed client and React hook with synthetic fetch. No module or new-interface failures counted.'},
    'finalRegression':{'tests':30,'passed':30,'newRecoveryCases':25,'existingRegressions':5,'files':2,'rawLog':'product-favorite-regression-final.log'},
    'earlierRegressions':[{'rawLog':'product-favorite-regression-first.log','passed':15},{'rawLog':'product-favorite-regression-expanded.log','passed':27,'failed':1,'cause':'New uncommitted Suspense fixture initially read an external mutable product variable; a synchronous store render could therefore change the committed target. Corrected Probe to receive productId as a React prop, preserving the real committed-render boundary. Production did not change.'},{'rawLog':'product-favorite-regression-suspendedprops.log','passed':28}],
    'finalStrict':{'metadata':'product-favorite-strict-final.json','exitCode':0,'options':'strict and noUncheckedIndexedAccess, virtual compiler host overlays all staged source/tests on actual dependencies'},
    'finalMobileTypes':{'metadata':'product-favorite-mobiletypes-final.json','exitCode':0},
    'finalTargetLint':{'metadata':'product-favorite-lint-final.json','exitCode':0},
    'executionIndex':executions,
    'behavior':[
        'Cache the complete typed and verified favorite result only after the set call accepts original key/replay/status/product/active. An acknowledged retry only performs GET.',
        'Keep the original immutable key/active intent after unknown results, including later 403/409 and reconnect-read failures. A first definite write refusal can still release an unsent-or-refused intent without claiming success.',
        'Keep owner identity on raw account binding plus product. Temporarily unavailable authorization closes and aborts the request lease while preserving local pending state, and reconnect never automatically writes.',
        'Publish a toggle callback bound to the exact committed observation lease. Old hook callbacks and old promise finalizers cannot act on or release a new lease.',
        'Continue to use the existing unversioned current-GET active value. Another device may have changed the favorite, so no version advancement or proof of the original final value is fabricated.',
    ],
    'scopeAndLimits':[
        'Only two nonvisual production TypeScript files and one new React regression file; no screen/JSX/style/control/layout/i18n changes.',
        '25 new cases are coverage counts, not a claim of 25 distinct bugs. All five existing product-favorites assertions remain unchanged.',
        'Pending recovery is in-memory while this account/product controller remains mounted. No durable recovery across process restart or real unmount was added.',
        'Actual account-keyed navigation may remount on account changes. ABA tests additionally establish defensive hook isolation.',
        'No API protocol, SDK, native configuration, dependency, build, deployment, external request, real payment or storage operation changed.',
    ],
}
(stage/'product-favorite-recovery-verification.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'files':len(files),'rawExecutionsVerified':len(executions)},indent=2))
