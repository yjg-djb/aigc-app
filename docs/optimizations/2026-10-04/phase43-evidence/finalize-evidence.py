from pathlib import Path
import hashlib,json,subprocess
stage=Path(__file__).parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
baseline='e6fbeec0d37cb04c35f88b273ae7583357c10b4d'
checkpoint='checkpoint/uiux-42-phase43-20261005'
assert subprocess.check_output(['git','rev-parse',checkpoint],cwd=actual,text=True).strip()==baseline
files=['apps/mobile/src/features/commerce/DesignerCartPanel.tsx','apps/mobile/src/shared/commerce/designerCartClient.ts',
       'apps/mobile/src/features/commerce/designerCartRemovalController.ts','apps/mobile/tests/designer-cart-removal-recovery.test.tsx']
manifest=[]
for relative in files:
    source=stage/relative; data=source.read_bytes()
    record={'path':relative,'stagePath':str(source),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
    previous=stage/'original'/relative
    if previous.exists():
        original=previous.read_bytes(); assert (actual/relative).read_bytes()==original
        committed=subprocess.check_output(['git','show',f'{baseline}:{relative}'],cwd=actual)
        assert original.replace(b'\r\n',b'\n')==committed.replace(b'\r\n',b'\n')
        record.update({'baselineSha256':hashlib.sha256(original).hexdigest(),'actualOriginalByteMatch':True,'baselineGitNormalizedMatch':True})
    else: assert not (actual/relative).exists()
    manifest.append(record)
panel=files[0]; original=(stage/'original'/panel).read_bytes(); final=(stage/panel).read_bytes()
suffix=original[original.index(b'  return <ScrollView'):]; assert suffix==final[final.index(b'  return <ScrollView'):]
record={'status':'stage_only_frozen_not_synced','baseline':baseline,'checkpoint':checkpoint,
 'prerequisite':'Phase42 source7f2d3b919cec28433a194edd5a236db386ddaec0; frozen client74633854c31191483831da7bff8275d95ff44d8653516d9fdc2aac9d33a9d63c',
 'manifest':manifest,'baselineCases':{'total':6,'failed':5,'passed':1,'rawLog':'designer-cart-removal-baseline-first.log','metadata':'designer-cart-removal-baseline-first.json'},
 'finalCases':{'new':29,'oldDesignerCart':5,'oldDesignerPurchase':5,'oldDesignerOrder':9,'uniqueTotal':48,'passed':48,'rawLog':'designer-cart-removal-unit-final.log','repeatRunsCountedAgain':False},
 'validation':{'strictNoUncheckedDiagnostics':0,'mobileTypeDiagnostics':0,'lintErrors':0,'lintWarnings':0,
   'checks':['designer-cart-removal-unit-final.json','designer-cart-removal-types-final.json','designer-cart-removal-lint-final.json','designer-cart-removal-mobile-types-final.json']},
 'presentation':{'renderActionStyleSuffixByteIdentical':True,'sha256':hashlib.sha256(suffix).hexdigest(),'evidence':'presentation-comparison.json'},
 'protocol':['Existing explicit reload resumes the original pending removal even when its item is no longer displayed.',
   'No receipt: preserve immutable id/revision/key, including later403/409/503; explicit retry may resend original operation:remove.',
   'Valid200 removed:true receipt: cache original request identities; confirmRemove compares id/revision/key and reads one operation:list; never repeats operation:remove.',
   'Both list and remove use POST /api/ai/designer/purchase-cart. Read-only recovery does not mean HTTP GET.',
   'Only first current server409 AI_DESIGNER_CART_VERSION_CONFLICT without earlier uncertainty/receipt becomes definite refusal; server checks it before DELETE/receipt insertion. Failed refresh remains read-only recovery.',
   'New committed visible lease owns all display acceptance and callbacks. Old account/focus/Suspense callbacks and old finally cannot operate the new lease.',
   'Normal focus list never proves an unknown original write; original card need not remain visible to use explicit retry.'],
 'boundaries':['Local same-mounted-owner memory only. True unmount, changing account binding, process restart and persistence are not added.',
   'No order-following automatic cart cleanup changes; it remains separate Phase44 work.',
   'The remove receipt server body is removed:true, not an echoed request tuple. Typed client attaches synchronously captured original id/revision/key only after validating that response.',
   'No UI layout, JSX expressions, styles, dependencies, SDK configuration, schema, builds, deployment or real transactions changed.',
   'Component and network evidence uses synthetic Native/HTTP/credential boundaries and real typed client/controller; it does not prove real-device or production acceptance.'],
 'intermediateEvidence':[{'rawLog':'designer-cart-removal-staged-expanded.log','result':'31 passed /3 failed of34: new tests expected error code in localized message; corrected to exact protocol code assertion without source change.'},
   {'rawLog':'designer-cart-removal-types-expanded.log','result':'one Vitest generic mock inference diagnostic; direct receipt tests now use the actual typed API client, no casts or type relaxation.'},
   {'rawLog':'designer-cart-removal-lint-first.log','result':'one temporarily unused act import before async expansion; final0/0, not an existing production warning.'}],
 'independentReview':{'agent':'aftersales_contract_audit','status':'no_blocker_read_only_final_review','testsRerunByReviewer':False},'actualSourceUnmodified':True,'dockerUsed':False}
(stage/'designer-cart-removal-staged-verification.json').write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
(stage/'source-manifest.json').write_text(json.dumps({'baseline':baseline,'files':manifest},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'manifest':manifest,'verified':True},ensure_ascii=False))
