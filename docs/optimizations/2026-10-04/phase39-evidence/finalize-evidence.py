from pathlib import Path
from datetime import datetime, timezone
import hashlib, json

stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
paths = [
    'apps/mobile/src/features/profile/useNotificationCenter.ts',
    'apps/mobile/tests/notification-recovery-lifecycle.test.tsx',
    'apps/mobile/tests/notification-credential-binding.test.tsx',
    'apps/mobile/tests/screen-focus.test.tsx',
    'apps/mobile/scripts/mobile-contracts.test.mjs',
]
digest = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
files = []
for relative in paths:
    staged = stage / relative
    original = actual / relative
    assert staged.is_file(), relative
    files.append({'path': relative, 'stagedSha256': digest(staged), 'originalSha256': digest(original) if original.is_file() else None})
    baseline = stage / 'baseline' / relative
    if baseline.is_file(): assert digest(baseline) == digest(original), f'Original changed: {relative}'
executions = []
for path in sorted(stage.glob('notification-recovery-*.json')):
    if path.name == 'notification-recovery-verification.json': continue
    item = json.loads(path.read_text(encoding='utf-8'))
    if item.get('kind') != 'recorded_execution_metadata' or 'rawLog' not in item: continue
    raw = Path(item['rawLog'])
    assert raw.is_file() and digest(raw) == item['sha256'], path.name
    executions.append({'metadata': path.name, 'rawLog': raw.name, 'exitCode': item['exitCode'], 'rawSha256': item['sha256'], 'argv': item['argv'], 'cwd': item['cwd']})
manifest = {'kind': 'staged_source_manifest', 'checkpoint': '9e01a6ecace376b103511983b9486d6bd46878df', 'actualSourceModified': False, 'files': files}
(stage/'source-manifest.json').write_text(json.dumps(manifest, indent=2)+'\n', encoding='utf-8')
metadata = {
    'kind': 'recorded_execution_metadata', 'recordedAt': datetime.now(timezone.utc).isoformat(),
    'phase': 39, 'status': 'staged_only', 'prerequisite': 'Phase38 credential binding source 49422b06d47d35cf39e067983fc183f3b369173a',
    'checkpoint': manifest['checkpoint'], 'sourceManifest': 'source-manifest.json',
    'baseline': {'tests': 10, 'failed': 9, 'passed': 1, 'rawLog': 'notification-recovery-baseline-first.log',
        'implementation': 'Exact Phase38 hook copy; real typed notification repository, API client, screen gate, React hook. These are behavior failures, not missing modules or new-interface compilation failures.'},
    'additionalAuthorityRed': {'tests': 43, 'failed': 1, 'passed': 42, 'rawLog': 'notification-recovery-staged-authorityred.log',
        'cause': 'A mutation authority GET could regress a higher preference version already accepted by a current read in the same lease.'},
    'finalRegression': {'tests': 77, 'passed': 77, 'files': 8, 'rawLog': 'notification-recovery-regression-fixturefinal.log',
        'breakdown': {'newRecovery': 35, 'phase38CredentialRegression': 10, 'existingScreenFocus': 12, 'existingNotificationUnits': 20}},
    'fixtureFailuresRetained': [
        {'rawLog': 'notification-recovery-regression-final.log', 'passed': 75, 'failed': 2, 'cause': 'Existing screen-focus fixture omitted accountRead and profile required by the real authorization model; restored complete ready session fixture without weakening production or assertions.'},
        {'rawLog': 'notification-recovery-strict-fixturefinal.log', 'diagnostics': 1, 'cause': 'Existing screen-focus renderHook(useRead) inferred one heterogeneous hook return type. Explicit () => useRead() preserves execution and allows its union return to be inferred.'},
    ],
    'finalStrict': {'metadata': 'notification-recovery-strict-fixturetyped.json', 'exitCode': 0, 'options': 'strict + noUncheckedIndexedAccess; virtual compiler host overlays staged source/tests on unchanged actual dependencies'},
    'finalMobileTypes': {'metadata': 'notification-recovery-mobiletypes-final.json', 'exitCode': 0, 'note': 'Production frozen at this run; only existing test fixtures and static assertions changed afterward.'},
    'finalTargetLint': {'metadata': 'notification-recovery-lint-fixturetyped.json', 'exitCode': 0},
    'executionIndex': executions,
    'behavior': [
        'Only exact verified receipts are cached; after acknowledgment retry uses authority GET without another PATCH.',
        'Unknown results retain the original key and immutable payload even after a later refusal; no 409 is treated as mutation success.',
        'A first exact version-conflict refusal enters a read-only refresh phase; failures retain an existing visible retry path and never resend the refused write.',
        'Raw account owner and authorized visible lease are distinct. Temporary verification/offline/deleted state closes and aborts requests while retaining in-memory intent for the same raw owner.',
        'Current callbacks capture the committed lease. Old callbacks, late reads, pagination finalizers, and stale same-lease preference authorities cannot overwrite the current accepted result.',
    ],
    'limits': [
        '35 new cases are test cases, not a claim of 35 distinct bugs; Phase38 credential cases are prerequisite regressions.',
        'Intent retention is local to the mounted hook store. No cross-process or durable offline recovery was added.',
        'Preference monotonicity compares the current lease snapshot; observation reconnect clears private display state, so no global historical monotonicity is claimed.',
        'Actual account-keyed navigation often remounts on account change; hook ABA tests additionally verify defensive isolation.',
        'No new history service, notification UI, JSX, styles, controls, layout, i18n, native SDK, dependencies, build, deployment or real request was added.',
        'The final test-only union-return wrapper was checked by strict TypeScript and ESLint after the 77-case runtime pass; it invokes the identical useRead function and changes no assertion.',
    ],
    'staticContracts': 'notification-static-contracts-verification.json',
}
(stage/'notification-recovery-verification.json').write_text(json.dumps(metadata, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'files': len(files), 'rawExecutionsVerified': len(executions)}, indent=2))
