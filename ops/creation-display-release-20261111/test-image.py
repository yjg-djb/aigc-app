"""Verify the actual local sibling image and negative provenance cases, without a switch."""
import copy, json, subprocess
from pathlib import Path
import importlib.util

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/creation-display-release-20261111'
WORK = ROOT / '.tmp/creation-display-release-20261111-v1'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


P = load('creation_display_prepare', HERE / 'prepare.py')
B = load('creation_display_builder', WORK / 'local-build.py')
Q = load('previous_exact_image_guards', ROOT / 'ops/ai-quota-release-20261110/switch-quota.py')
raw = (WORK / 'local-image-receipt.json').read_bytes()
receipt = json.loads(raw)
base_raw = (P.OLD / 'local-image-receipt.json').read_bytes()
base = json.loads(base_raw)


def docker(*args, data=None, timeout=180):
    result = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=timeout)
    if result.returncode:
        raise AssertionError(result.stderr.decode('utf-8', errors='replace')[-2000:])
    return result.stdout


def rejected(fn, code):
    try:
        fn()
    except ValueError as error:
        assert str(error) == code, (str(error), code)
    else:
        raise AssertionError('negative case accepted: ' + code)


B.docker = docker
image, prior = B.image(receipt['apiImage']), B.image(base['apiImage'])
assert Q.verify_image_metadata(image, prior, receipt) is True
assert B.proof(receipt['apiImage'], receipt['sourceManifestSha256']) == receipt['apiProof']
assert B.verify_metadata(receipt['apiImage']) == B.verify_metadata(base['apiImage'])
assert B.verify_context(WORK / 'local-context') == len(B.CONTEXT)
assert receipt['failedApiImage'] == base['apiImage'] and receipt['parentImage'] == base['parentImage']
assert receipt['changedPaths'] == B.CHANGED_PATHS and receipt['layers'] == base['layers']
assert receipt['apiProof']['sourceCommit'] == P.FIX and receipt['ledger']['bootstrapSelectsProfileLedger'] is True
assert receipt['apiProof']['databaseWrites'] == receipt['databaseWrites'] == receipt['mobileBuilds'] == receipt['paidCalls'] == 0
for key in image['Config']['Labels']:
    for action in ('change', 'remove'):
        changed = copy.deepcopy(image)
        if action == 'change': changed['Config']['Labels'][key] += '-tampered'
        else: del changed['Config']['Labels'][key]
        rejected(lambda: Q.verify_image_metadata(changed, prior, receipt), 'QUOTA_IMAGE_LABELS_CHANGED')
changed = copy.deepcopy(image)
changed['Config']['Labels']['unexpected'] = 'value'
rejected(lambda: Q.verify_image_metadata(changed, prior, receipt), 'QUOTA_IMAGE_LABELS_CHANGED')
changed = copy.deepcopy(image)
changed['RootFS']['Layers'].append('unexpected')
rejected(lambda: Q.verify_image_metadata(changed, prior, receipt), 'QUOTA_IMAGE_LAYERS_CHANGED')
for key in ('sourceCommit', 'sourceManifestSha256', 'labels', 'apiImage', 'parentImage'):
    changed = copy.deepcopy(base)
    changed[key] = {} if key == 'labels' else 'wrong'
    code = 'CREATION_RELEASE_RECEIPT_SOURCE' if key in ('sourceCommit', 'sourceManifestSha256') else 'CREATION_RELEASE_RECEIPT_LABELS' if key == 'labels' else 'CREATION_RELEASE_RECEIPT_IMAGE'
    rejected(lambda: P.bind_builder((WORK / 'build-template.py').read_text(), changed), code)
for key in ('PARENT', 'FAILED', 'FAILED_UNIFIED_LABELS'):
    assert '\n' + key + ' = None' in (WORK / 'build-template.py').read_text()
# Exercise newly added imports and deterministic behavior in the actual built
# image. Real model providers, queues, database, credentials and network are absent.
program = r'''import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const preflight=await import('/app/server/context/designer-generation-preflight.ts');
const zones=await import('/app/server/context/design-zones.ts');
const source=await import('/app/server/orchestration/display-source-preflight.ts');
await import('/app/server/orchestration/agent-draft-submission.ts');
for(const file of ['agent-app-draft-service','wearable-draft-service','vehicle-product-draft-service']) await import('/app/server/orchestration/'+file+'.ts');
assert.equal(zones.COMPOSITION_FONTS['\u65e0\u886c\u7ebf'].cjkId,'smiley-sans');
assert.equal(preflight.MAX_GENERATION_GUIDANCE_RECORDS,256);
assert.equal(preflight.MAX_GENERATION_GUIDANCE_BYTES,262144);
assert.match(readFileSync('/app/server/candidates/designer-session-service.ts','utf8'),/designerError\("GUIDANCE_REQUIRED",409\)/);
for(const file of ['agent-app-task-repository','wearable-admission-repository','vehicle-product-admission-repository']) assert.match(readFileSync('/app/server/storage/postgres/'+file+'.ts','utf8'),/assertAdmissionDraft/);
assert.ok(Object.keys(source).length>0);
console.log(JSON.stringify({status:'creation-display-image-capabilities-verified',guidance:true,chineseSans:true,draftAdmissionGuards:3,displayPreflightModule:true,databaseWrites:0,paidCalls:0}));'''
features = json.loads(B.run_node(receipt['apiImage'], ['--input-type=module', '-e', program]))
report = dict(status='creation-display-local-image-verified', actualDocker=True, apiImage=receipt['apiImage'], baselineImage=base['apiImage'],
              sourceCommit=P.FIX, sourceManifestSha256=receipt['sourceManifestSha256'], rawLocalReceiptSha256=P.sha(raw),
              layers=receipt['layers'], changedPaths=receipt['changedPaths'], treePaths=receipt['treePaths'],
              exactLabels=True, fullLabelMutationsRejected=len(image['Config']['Labels']) * 2 + 1,
              invalidReceiptMutationsRejected=5, metadata=B.verify_metadata(receipt['apiImage']), features=features,
              serverReceipt=False, serverChanged=False, databaseWrites=0, paidCalls=0, mobileBuilds=0)
P.write(WORK / 'image-check-proof.json', json.dumps(report, indent=2).encode() + b'\n')
print(json.dumps(report))
