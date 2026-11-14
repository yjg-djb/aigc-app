"""Read the frozen stage17 evidence; write only this peer evidence directory."""
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
IMPL = HERE.parent / 'writer-control-20261114-v2'
INVENTORY = HERE.parent / 'writer-inventory-20261114-v1'
CORE = 'c2afdd9dd7a8e337006aeefcda63afe9bdfa47d723797beddfb7951960bec68e'
TEST = 'b5a05ce25282f06caae48ef565dd5b31d7161f9c57a5178c6bba654c25995a4b'


def meta(path):
    raw = path.read_bytes()
    return dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())


def write(name, value):
    (HERE / name).write_bytes((json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode())


manifest = json.loads((IMPL / 'copy-manifest.json').read_bytes())
for row in manifest['sourceFiles'] + manifest['publicEvidence']:
    assert meta(Path(row['source'])) == {key: row[key] for key in ('bytes', 'sha256')}
assert meta(IMPL / 'cooperative_unit_control.py')['sha256'] == CORE
assert meta(HERE / 'test_cooperative_authorization_independent.py')['sha256'] == TEST
assert all(b'\r' not in Path(row['source']).read_bytes() for row in manifest['sourceFiles'])
assert b'\r' not in (HERE / 'test_cooperative_authorization_independent.py').read_bytes()

run = IMPL / 'cooperative-unit-validation-ab12a836731c40debca5c3d9363bc15a'
proof = json.loads((run / 'proof.json').read_bytes())
assert meta(run / 'proof.json')['sha256'] == 'a17e522082cbbbd58a0a161458e44f81d42402ad00bf9d851ddd672f1ae5d721'
assert proof['status'] == 'passed' and proof['exitCode'] == 0 and proof['sourceUnchanged']
assert len(proof['cases']) == 7 and all(row['status'] == 'passed' and row['ownUnitsRemoved'] for row in proof['cases'])
assert sum(row['actualManagerCaseCompleted'] for row in proof['cases']) == 2
assert proof['actualManagerCasesCompleted'] == proof['actualManagerCasesPassed'] == 2
assert proof['actualUnitCreationAcknowledgements'] == 4
assert proof['cleanup']['directoryRemoved'] and not proof['cleanup']['unexpectedObjects']
assert proof['sourcePins']['cooperative_unit_control.py']['sha256'] == CORE
assert not any(proof[key] for key in ('productionAdmissionClosed', 'productionInventoryAuthenticated',
    'parentSuppressionConfirmed', 'globalQuiescence', 'deploymentReady', 'dockerOrDatabaseOperations'))
for row in proof['cases']:
    if 'parent' in row:
        assert row['parent']['lastAction'] == 'suppress-writers'
        assert row['parent']['lastPhase'] == 'attempted' and row['parent']['revision'] == 3
callback = next(row for row in proof['cases'] if row['case'] == 'parent-completion-callback-boundary')
assert callback['testAloneRecordedParentUnknown'] and not callback['parentConfirmed']

green = json.loads((HERE / 'authorization-final.capture.json').read_bytes())
red = json.loads((HERE / 'authorization-red-v2.stdout.txt').read_bytes())
assert green['testSha256'] == TEST and green['exitCode'] == 0
assert green['result']['sourceSha256'] == CORE and green['result']['tests'] == 7
assert green['result']['failures'] == green['result']['errors'] == green['result']['skipped'] == 0
assert red['tests'] == red['failures'] == 4 and not red['passed']
assert red['originalParentRunGuardCalls'] == 0
assert meta(HERE / 'test_cooperative_authorization_independent.red.py')['sha256'] == 'c9cd12a84ef37bfef975340ff3fa7d8b5c845fcad01a8d54f3a29a3ceca8b215'
assert meta(HERE / 'cooperative_unit_control.red.py')['sha256'] == red['sourceSha256']
assert meta(INVENTORY / 'writer-inventory.json')['sha256'] == '75e79b37478681a61ad42897d14fc9fc86d496111cda3576701a1746f3769d3a'

review = dict(
    format='ido-stage17-independent-final-review-v1',
    status='reviewed-no-remaining-blocker-within-bounded-local-library-scope',
    sourcePins={Path(row['source']).name: {key: row[key] for key in ('bytes', 'sha256')}
                for row in manifest['sourceFiles']},
    independentTest=meta(HERE / 'test_cooperative_authorization_independent.py'),
    originalRed=dict(testCount=4, failedAssertions=4, sourceSha256=red['sourceSha256'],
        authoritativeCapture='authorization-red-v2.capture.json',
        issues=['Inventory callback could complete or revoke the parent token during the final child authorization boundary.',
                'Child authorization did not recheck the original parent run guard.'],
        testsDoNotImplyFourDistinctProductionDefects=True),
    finalIndependent=dict(testCount=7, originalRegressionTests=4, additionalRegressionTests=3,
        passed=True, skipped=0, persistenceMocked=True, leaseMocked=True, systemdMocked=True,
        realParentAndChildControlMethods=True, externalActionsExecuted=0,
        additionalCases=['Child guard dynamically revokes parent guard.',
                         'Child success leaves the parent attempted and cannot advance stop-old-owner.',
                         'Stop took effect but its response is lost: unknown remains terminal without redispatch.']),
    implementationReview=[
        'Full parent inventory bytes remain bound to the immutable plan; the chosen subset equals its parent entries, without erasing excluded or unknown domains.',
        'Each child dispatch checks live parent token identity/state and the original parent run guard; the complete binding is checked after callbacks.',
        'Consumed but unauthorized tokens cannot confirm or record an unknown dispatched result. Existing or partially written child directories confer no replay right.',
        'Exclusive per-unit attempts, fsync and exact readback precede one-shot dispatch; command or persistence uncertainty seals the child and prevents later actions.',
        'No library call completes the parent action. Successful finite-domain suppression leaves suppress-writers attempted and does not authorize owner stop or handoff.',
        'During an actual parent completion callback, child evidence is read-only; child dispatch remains refused. The test alone records parent unknown.',
        'Stop-only fixed command shapes contain no mask, restart, daemon reload or recovery. Missing cgroup.events in an extant group is not treated as an empty group.',
        'Final unit observations occur after inventory and ledger callbacks; they are point-in-time observations, not continuous isolation.',
        'The local fixture records transient-unit creation pending before dispatch; unacknowledged creation retains a marker and blocks a false all-clean report. This exceptional creation branch received static review, not an additional fault-injection run.'
    ],
    reviewedLinuxEvidence=dict(proof=meta(run / 'proof.json'), actualLinuxCases=7,
        actualManagerCases=2, otherActualFilesystemCases=5,
        realOriginalRootLeaseAndParentChildJournalChain=True,
        syntheticBusinessWork=True, syntheticProgressHistory=True,
        productionAdmissionClosed=False, productionInventoryAuthenticated=False,
        actualCgroupKernelTestForMissingEvents=False, dockerOrDatabaseOperations=False,
        cleanup=dict(directoryRemoved=True, allOwnUnitsRemoved=True, verifiedFiles=56),
        stderr=meta(run / 'stderr.txt'), stderrNonempty=True,
        stderrDescription='Raw WSL localhost proxy warning retained; it is not an empty error stream.',
        formalOpsPathExecutedAtReviewTime=False),
    writerSourceInventory=dict(**meta(INVENTORY / 'writer-inventory.json'),
        reviewedLockTests=4, actualLinuxFlockAndFork=True,
        backupOnceExecuted=False, review33PruneExecuted=False,
        describesSourceContractsNotCurrentHostAuthentication=True),
    remainingBoundaries=dict(parentSuppressionConfirmed=False, globalQuiescence=False,
        writerQuiescenceVerified=False, activationMaskInstalled=False,
        isolationAfterLeaseRelease=False, productionInventoryAuthenticated=False,
        full0149ControllerIntegrated=False, deploymentReady=False,
        stage16DockerNamespaceBlockStillSeparate=True),
    formalTestEntry=dict(command='python -B ops/launch-release-20261112/test_cooperative_authorization_independent.py',
        defaultsToSameDirectoryCoreAndParent=True, workspaceFallbackNotUsedInFormalLocation=True),
    historicalReportingCorrection=dict(
        firstCapture='authorization-red.capture.json',
        correction='The first red run hardcoded originalParentAuthorizationMethodExecuted=true in its reporter. The four failing assertions were valid. red-v2 reports zero observed original parent guard invocations; the first raw capture is retained as historical, not the report entry point.'),
    serverActionsExecutedByPeer=0, actualRepositoryWritesByPeer=0)
write('independent-review.json', review)

evidence_names = [
    'independent-review.json', 'review-plan.json', 'finalize_review.py',
    'authorization-final.capture.json', 'authorization-final.stdout.txt', 'authorization-final.stderr.txt',
    'authorization-red-v2.capture.json', 'authorization-red-v2.stdout.txt', 'authorization-red-v2.stderr.txt',
    'cooperative_unit_control.red.py', 'test_cooperative_authorization_independent.red.py',
    'authorization-red.capture.json', 'authorization-red.stdout.txt', 'authorization-red.stderr.txt'
]
out = dict(format='ido-stage17-peer-copy-manifest-v1', sourceFiles=[dict(
    source=str(HERE / 'test_cooperative_authorization_independent.py'),
    destination='ops/launch-release-20261112/test_cooperative_authorization_independent.py',
    **meta(HERE / 'test_cooperative_authorization_independent.py'))],
    publicEvidence=[dict(source=str(HERE / name), destination='peer/' + name, **meta(HERE / name),
        role='historical-reporting-field-corrected' if name in (
            'authorization-red.capture.json','authorization-red.stdout.txt','authorization-red.stderr.txt') else 'review-or-test-evidence')
        for name in evidence_names],
    excludesFixturesCredentialsAndUnitPayloads=True,
    originalFourRedThenFinalSevenGreen=True,
    trueManagerAndMockCountsMustRemainSeparate=True,
    deploymentReady=False)
write('copy-manifest.json', out)
print(json.dumps(dict(review=meta(HERE / 'independent-review.json'),
                      manifest=meta(HERE / 'copy-manifest.json'), test=meta(HERE / 'test_cooperative_authorization_independent.py'))))
