import collections, hashlib, json, pathlib, subprocess
stage=pathlib.Path(__file__).parent
actual=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
provenance=json.loads((stage/'source-provenance.json').read_text())
files=['apps/mobile/src/features/commerce/DesignerOrderPanel.tsx','apps/mobile/src/features/commerce/designerOrderCartCleanup.ts','apps/mobile/tests/designer-order-cart-cleanup.test.tsx']
manifest=[]
for filename in files:
    data=(stage/filename).read_bytes()
    item={'path':filename,'stagePath':str(stage/filename),'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
    original=stage/'original'/filename
    if original.exists():
        baseline=subprocess.check_output(['git','-c',f'safe.directory={actual}','show',f"{provenance['baseHead']}:{filename}"],cwd=actual)
        item.update({'baselineSha256':hashlib.sha256(original.read_bytes()).hexdigest(),'actualOriginalByteMatch':original.read_bytes()==(actual/filename).read_bytes(),'baselineGitNormalizedMatch':baseline.replace(b'\r\n',b'\n')==original.read_bytes().replace(b'\r\n',b'\n')})
        assert item['actualOriginalByteMatch'] and item['baselineGitNormalizedMatch']
    manifest.append(item)
dependency=stage.parent/'uiux42-phase43/apps/mobile/src/shared/commerce/designerCartClient.ts'
dependency_hash=hashlib.sha256(dependency.read_bytes()).hexdigest()
assert dependency_hash=='58c541139180460e3eaa41e439299904ea96ee5e8ebe2199756deb079f253fa5'
counts=collections.Counter()
for line in (stage/'designer-order-cleanup-staged-expanded.log').read_text(encoding='utf-8').splitlines():
    if line.startswith(' ✓ '): counts[line.split(' > ',1)[0].rsplit('/',1)[-1]]+=1
assert sum(counts.values())==93 and counts['designer-order-cart-cleanup.test.tsx']==24
metadata={
 'phase':44,'status':'staged_frozen_pending_root_checkpoint_and_sync','scope':'Same-mounted order panel cart cleanup only; no main prepare/commit contract changes',
 'base':provenance,'integrationCheckpoint':'2d7f2a8ec16b9d0a723e2dd32396969fae0d9256','sourceFiles':manifest,
 'dependency':{'phase':43,'path':'apps/mobile/src/shared/commerce/designerCartClient.ts','sha256':dependency_hash,'countedAsPhase44Delivery':False},
 'baseline':{'total':10,'failed':6,'passed':4,'raw':'designer-order-cleanup-baseline.log','metadata':'designer-order-cleanup-baseline.json','fixtureFailures':0},
 'finalTests':{'total':93,'new':24,'existing':69,'files':dict(counts),'raw':'designer-order-cleanup-staged-expanded.log','metadata':'designer-order-cleanup-staged-expanded.json','repeatedIntermediateRunsNotAdded':True},
 'checks':{kind:json.loads((stage/f'designer-order-cleanup-{kind}.json').read_text()) for kind in ['types','mobile-types','lint']},
 'presentation':json.loads((stage/'presentation-comparison.json').read_text()),
 'independentReview':{'reviewer':'aftersales_lifecycle_review','status':'confirmed_no_blockers','scope':'Both production files, final 24 tests, exact manifest hashes and parent-unmount limitations; read-only, no repeated tests'},
 'boundaries':[
  'Only cleanup for a cart id/revision whose selection matched the quote at the original local prepare is admitted, after exact-key typed resolved order authority.',
  'A retained server removed:true receipt is tied to the original request identities, not a server echo. Its recovery only uses POST operation:list; unknown receipt recovery repeats the same remove key and body.',
  'Same-page explicit Inspect must return the same resolved order id; missing, malformed, crossed-key/order authority does not recover cleanup.',
  'No background automatic remove replay. Account owner replacement discards this local cleanup owner, and expired view callbacks cannot adopt its new committed lease.',
  'ConfirmedProductScreen clears source and unmounts the purchase child on focus/revision change. Same-mounted focus/Suspense tests are panel lifecycle evidence only, not full parent route or process-restoration evidence.',
  'No new server or durable storage protocol; true unmount/process restart has no persisted original cleanup command. Existing cart verification warning remains the boundary.',
  'Synthetic typed HTTP only. No real orders, payment, database, media, remote calls, SDK change, app build, install or UI layout/style/text change.',
 ],
}
(stage/'source-manifest.json').write_text(json.dumps({'baseline':provenance['baseHead'],'files':manifest},ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
(stage/'designer-order-cleanup-staged-verification.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'tests':dict(counts),'files':manifest},ensure_ascii=False,indent=2))
