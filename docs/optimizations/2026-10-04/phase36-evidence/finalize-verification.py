"""Index existing execution evidence; this script does not execute checks or modify source."""
from datetime import datetime, timezone
from pathlib import Path
import hashlib
import json

stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
files = []
for item in sorted((stage / 'apps').rglob('*')):
    if not item.is_file() or item.suffix not in {'.ts', '.tsx', '.mjs'}:
        continue
    relative = item.relative_to(stage).as_posix()
    previous = actual / relative
    original = stage / 'original' / relative
    if original.exists() and previous.exists() and original.read_text(encoding='utf-8') != previous.read_text(encoding='utf-8'):
        raise RuntimeError(f'Actual source changed before authorized copy: {relative}')
    files.append({'path': relative, 'stagedSha256': digest(item),
                  'originalSha256': digest(previous) if previous.exists() else None})
if len(files) != 10:
    raise RuntimeError(f'Expected six production and four test files, found {len(files)}')
manifest = {'kind': 'staged_source_manifest', 'actualRoot': actual.as_posix(), 'stageRoot': stage.as_posix(),
            'actualSynchronization': 'not performed by this agent', 'files': files}
(stage / 'source-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')

executions = []
for item in sorted(stage.glob('commerce-*.json')):
    value = json.loads(item.read_text(encoding='utf-8'))
    if value.get('kind') != 'recorded_execution_metadata' or 'rawLog' not in value:
        continue
    raw = Path(value['rawLog'])
    if not raw.is_absolute(): raw = stage / raw
    if not raw.is_file() or digest(raw) != value['sha256']:
        raise RuntimeError(f'Missing or changed original raw log: {raw}')
    executions.append({'metadata': item.name, 'rawLog': raw.name, 'exitCode': value['exitCode'],
                       'rawBytes': raw.stat().st_size, 'rawSha256': digest(raw), 'argv': value['argv']})
runner_raw = stage / 'commerce-staged-first.log'
metadata = {
    'kind': 'recorded_execution_metadata', 'recordedAt': datetime.now(timezone.utc).isoformat(),
    'scope': 'Phase36 stage-only commerce mutation recovery; no actual source copy, build, deployment, network service or native changes.',
    'initialAuditHead': '73236d10b6e958b16b37097bc24e7aecd063801d',
    'parentReportedCheckpoint36': 'cedd37a3f8db2047cb0f57545fe25c0d17cf67da',
    'filesManifest': 'source-manifest.json', 'productionFiles': 6, 'testFiles': 4,
    'sourceArchiveNote': 'Some archived original test files normalize CRLF while being read for fixture adaptation. Manifest originalSha256 is the exact unchanged actual-file byte hash, not the normalized archive hash. Original/source comparison also verified text identity.',
    'prerequisite': {'phase': 35, 'sourceCommit': 'dd238c63daa694ed39b460ae6b398aed7ce40806',
      'overlay': '../uiux42-phase35/apps/mobile/src/shared/commerce/commerceSessionRepository.ts',
      'overlaySha256': digest(stage.parent / 'uiux42-phase35/apps/mobile/src/shared/commerce/commerceSessionRepository.ts'),
      'note': 'Baseline and staged runs both use the already-fixed credential fence. Four credential controls in the broad harness belong to Phase35 and are not Phase36 defects.'},
    'behaviorEvidence': [
      {'raw': 'commerce-baseline-first.log', 'passed': 6, 'failed': 13, 'total': 19, 'note': 'Actual baseline commerce hooks with Phase35 credential overlay.'},
      {'raw': 'commerce-baseline-expanded.log', 'passed': 8, 'failed': 18, 'total': 26, 'note': 'Expanded genuine behavior baseline; not an import/API failure.'},
      {'raw': 'commerce-staged-expanded.log', 'passed': 25, 'failed': 1, 'total': 26, 'note': 'Definite409 optional refresh interrupted after pending cleared stranded submitting; fixed by publishing refusal before the optional read.'},
      {'raw': 'commerce-staged-second.log', 'passed': 26, 'failed': 0, 'total': 26},
      {'raw': 'commerce-regression-first.log', 'passed': 66, 'failed': 0, 'total': 66, 'note': 'Preserved before same-account authorization expansion.'},
      {'raw': 'commerce-staged-authred.log', 'passed': 1, 'failed': 3, 'skipped': 34, 'total': 38, 'note': 'Real verify/profile transitions lost unknown or acknowledged intent. Matching stage/test source archived in auth-before-apps.'},
      {'raw': 'commerce-regression-auth.log', 'passed': 75, 'failed': 1, 'total': 76, 'note': 'New Suspense fixture let mutable mock provider candidate leak into a later committed render; corrected by cancelling candidate before using old committed callback. Production unchanged by this fixture correction.'},
      {'raw': 'commerce-regression-final.log', 'passed': 76, 'failed': 0, 'total': 76},
      {'raw': 'commerce-staged-fixturefinal.log', 'passed': 45, 'failed': 0, 'total': 45, 'note': 'After test-only layout observation lint fix; other31 and all production unchanged from final76.'}
    ],
    'finalCounts': {'uniqueReactTests': 76, 'newAuthorityReceiver': 25, 'newBroadRecovery': 12,
      'existingController': 8, 'existingReadLifecycle': 22, 'existingPublicProductCart': 9,
      'newCases': 37, 'phase35CredentialControlsWithinNewCases': 4, 'note': 'Case count is not defect count.'},
    'finalChecks': {'strictNoUnchecked': {'metadata': 'commerce-strict-fixturefinal.json', 'exitCode': 0},
      'mobileTypes': {'metadata': 'commerce-mobiletypes-final.json', 'exitCode': 0},
      'targetLint': {'metadata': 'commerce-lint-fixturefinal.json', 'exitCode': 0},
      'twoExistingStaticContractCases': {'metadata': 'commerce-static-contracts-verification.json', 'passed': 2, 'note': 'Stage source overlay only. Root will run the entire actual Node suite after authorized synchronization.'},
      'jsxAndStyleIdentity': {'metadata': 'commerce-presentation-final.json', 'exitCode': 0}},
    'strictConfiguration': {'runner': 'check-staged-types.cjs', 'configuration': 'strict + noUncheckedIndexedAccess, ES2022, Bundler, react-jsx; compiler host maps stage onto actual paths; no actual file output',
      'exactCommand': ['node', (stage / 'check-staged-types.cjs').as_posix(), 'strict'], 'cwd': actual.as_posix()},
    'earlierCheckFailures': [
      {'raw': 'commerce-lint-first.log', 'exitCode': 1, 'reason': 'One broad test render assignment violated react-hooks/globals.'},
      {'raw': 'commerce-lint-final.log', 'exitCode': 1, 'reason': 'Replacing assignment with a holder still violated react-hooks/immutability; fixed with committed useLayoutEffect observation, no disabled checks.'},
      {'raw': 'commerce-static-contracts-staged.log', 'exitCode': 1, 'reason': 'Static-case extraction harness did not normalize CRLF and failed before executing either case; corrected harness passed2. This is not a production behavior failure.'},
      {'raw': runner_raw.name, 'rawSha256': digest(runner_raw), 'observedVitestSummary': '19 passed',
       'wrapperExitCode': 1, 'childExitCodeMetadata': None, 'reason': 'Initial runner attempted to hash an archived fixture as an actual source and failed after capturing output. Raw retained; no invented child exit metadata.'}
    ],
    'semantics': [
      'Acknowledged means typed key/status/shape, not input field proof. verifyAuthority still runs on every fresh authority response.',
      'After acknowledged write, explicit retry reads only. Unknown retries retain the original command and idempotency key, including later403/409.',
      'Each authority GET captures the current committed typed receiver; only the same still-current receiver may accept it and report success.',
      'Raw session identity owns the in-memory pending intent. Authorized receiver plus foreground/focus lease gates requests. Temporary verification/offline closes and aborts the old request lease without discarding the intent.',
      'Logout/raw identity change disposes the old owner. Same-account verified return uses a new lease; old callbacks do not revive.',
      'COMMERCE_AUTHORITY_MISMATCH never broadly releases acknowledged/unknown intent. No advanced-state inference was added.',
      'Recovery is local to the still-mounted hook, including Suspense reconnection; no durable process/unmount recovery is claimed.',
      'Both modified TSX JSX subtrees and StyleSheet calls are text-identical after line-ending normalization; no controls, layout, styles or native configuration changed.'
    ],
    'executions': executions,
    'emptyLogs': 'Successful type/lint commands emit no output. Zero-byte raw files are captured real execution outputs with exit metadata; none were manufactured.',
    'review': {'agent': '/root/creation_display_audit', 'result': 'Final76 source/tests independently read; no new business blocker. Static mobile-contract test adaptation is separately owned and indexed in its metadata.'}
}
(stage / 'commerce-mutation-recovery-verification.json').write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'files': len(files), 'recordedExecutions': len(executions), 'manifest': str(stage / 'source-manifest.json')}, indent=2))
