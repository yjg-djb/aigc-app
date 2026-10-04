import hashlib
import json
from pathlib import Path
import subprocess

stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
base='9e01a6ecace376b103511983b9486d6bd46878df'
files=['apps/mobile/src/shared/commerce/designerCartClient.ts','apps/mobile/src/features/commerce/useDesignerProduct.ts','apps/mobile/src/features/commerce/designerCartAddRecovery.ts','apps/mobile/tests/designer-cart-recovery.test.tsx']
manifest=[]
for file in files:
    entry={'path':file,'stagePath':str(stage/file),'sha256':hashlib.sha256((stage/file).read_bytes()).hexdigest()}
    original=stage/'original'/file
    if original.exists():
        assert original.read_bytes()==(actual/file).read_bytes()
        git=['git','-c','safe.directory='+str(actual),'-C',str(actual)]
        blob=subprocess.check_output(git+['show',base+':'+file])
        assert blob.replace(b'\r\n',b'\n')==original.read_bytes().replace(b'\r\n',b'\n')
        entry.update({'baselineSourceSha256':hashlib.sha256(original.read_bytes()).hexdigest(),'baselineGitBlob':subprocess.check_output(git+['rev-parse',base+':'+file],text=True).strip(),'baselineNormalizedBytesMatch':True})
    manifest.append(entry)
checks=['designer-cart-recovery-staged-final.json','designer-cart-recovery-types-final.json','designer-cart-recovery-lint-final.json','designer-cart-recovery-mobile-types-final.json']
for file in checks: assert json.loads((stage/file).read_text(encoding='utf-8'))['exitCode']==0
result={'status':'stage_only_frozen_not_synced','rawLogDirectory':str(stage),'baselineHead':base,'manifest':manifest,
 'baseline':{'rawLog':'designer-cart-recovery-baseline-isolated.log','metadata':'designer-cart-recovery-baseline-isolated.json','passed':1,'failed':7,'cases':8,'expandedCasesClaimedRed':False},
 'validation':{'newRecoveryCases':31,'existingDesignerPurchase':5,'existingDesignerCart':5,'existingDesignerOrder':9,'uniquePassed':50,'newIncluded':31,'rawLog':'designer-cart-recovery-staged-final.log','checks':checks,'strictNoUncheckedDiagnostics':0,'mobileTypeDiagnostics':0,'lintErrors':0,'lintWarnings':0,'repeatRunsCountedAgain':False},
 'protocol':{'mutatingAdd':'POST /api/ai/designer/purchase-cart operation:add','authorityRead':'POST /api/ai/designer/purchase-cart operation:list','afterVerifiedReceipt':'Only operation:list; never repeat operation:add','beforeVerifiedReceipt':'Explicit retry uses original immutable quote values and original idempotencyKey','unknown':'Sticky across later server rejections, focus and same mounted owner Suspense','firstRejection':'Only exact first-attempt server code/status whitelist on current committed lease may release original command; subsequent new selection needs explicit user action'},
 'preserved':['Existing client add combines addReceipt and confirmAdd with identical external result','Existing remove unchanged','Typed expectedSessionBinding injection, screen transport, and server authority decoders retained','No mutation during render or automatic POST add recovery'],
 'boundaries':['ConfirmedProductScreen clears source when focus changes and really unmounts DesignerPurchaseScreen; still-mounted hook focus/Suspense recovery does not prove parent-page or process recovery.','A new account or confirmation owns a fresh local controller; no cross-account replay or global pending store.','No persistence across real unmount, app restart, or terminated process is added.','DesignerCartPanel removal and order-following cart cleanup remain separate work.','No JSX, layout, style, SDK, dependency, schema, real external service, build or deployment change.'],
 'nonBusinessIntermediateRecords':['designer-cart-recovery-baseline.log: initial React 18 Context-as-component fixture error','designer-cart-recovery-baseline-valid.log: duplicate React runner boundary error','Initial stdout GBK encoding error retained in original runner evidence','designer-cart-recovery-types-first.log: test findLast beyond ES2022 and derivative inference; corrected with filter().at(-1), no config relaxation'],
 'actualProductionUnmodified':True,'dockerUsed':False,'independentReview':{'agent':'creation_display_audit','initialResult':'no blocker; waiting final manifest confirmation'}}
(stage/'designer-cart-recovery-staged-verification.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'manifest':manifest,'uniquePassed':50,'new':31},ensure_ascii=False))
