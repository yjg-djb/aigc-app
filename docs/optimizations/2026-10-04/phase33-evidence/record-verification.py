import hashlib
import json
import pathlib

stage = pathlib.Path(__file__).parent
entries = ['apps/mobile/src/features/content/useContentMutationController.ts',
           'apps/mobile/src/features/content/usePublicContentActions.ts',
           'apps/mobile/src/features/content/usePublicContentComments.ts',
           'apps/mobile/tests/public-content-mutation-recovery.test.tsx',
           'apps/mobile/tests/content-mutation-lifecycle.test.tsx',
           'apps/mobile/scripts/mobile-contracts.test.mjs']
checks = ['public-mutation-baseline', 'public-mutation-baseline-expanded', 'public-mutation-staged-first',
          'public-mutation-relative-origin-regression', 'public-mutation-captured-payload-regression',
          'public-mutation-staged-expanded', 'public-mutation-legacy-signature-check',
          'public-mutation-staged-types', 'public-mutation-staged-types-final',
          'public-mutation-staged-mobile-types', 'public-mutation-staged-lint', 'public-mutation-staged-final',
          'public-mutation-login-boundary-tests', 'public-mutation-login-boundary-types', 'public-mutation-login-boundary-lint',
          'public-mutation-i18n-tests', 'public-mutation-i18n-types', 'public-mutation-i18n-lint',
          'public-mutation-static-contracts-target', 'public-mutation-six-files-lint']
sources = []
for relative in entries:
    file = stage / relative
    original = stage / 'original' / relative
    sources.append({'file': relative, 'sha256': hashlib.sha256(file.read_bytes()).hexdigest(),
                    'bytes': file.stat().st_size,
                    'baselineSha256': hashlib.sha256(original.read_bytes()).hexdigest() if original.exists() else None})
record = {
    'kind': 'recorded_execution_summary',
    'scope': 'phase33-public-interaction-recovery',
    'baseline': '73236d10b6e958b16b37097bc24e7aecd063801d',
    'checkpoint': 'checkpoint/uiux-42-phase33-20261005-verified',
    'sources': sources,
    'checks': [json.loads((stage / (name + '.json')).read_text(encoding='utf-8')) for name in checks],
    'testCounts': {'baselineInitial': {'passed': 6, 'failed': 12}, 'baselineExpanded': {'passed': 6, 'failed': 17},
                   'finalNew': 39, 'finalExisting': 7, 'finalIndependentTotal': 46},
    'evidenceNotes': [
        'Baseline ran staged tests against unchanged actual production hooks, with real typed network client and repository plus synthetic fetch transport.',
        'Baseline red count denotes failing assertions, not 17 distinct defects. The one-GET authority mismatch expectation is the approved refinement of an existing conflict outcome.',
        'The relative-origin regression was introduced by the first staged implementation, independently reviewed, reproduced as 1 failed/23 passed, then corrected to preserve the existing central API origin.',
        'The mutable-content target/value defect was present in the baseline callsite and survived the first staged controller fix; its separate 1 failed/24 passed log proves the necessary primitive capture.',
        'The legacy complete mutate-argument-array equality failed solely because the new second argument is the current bound repository. The exact same key, original command repeat count, repository contract and accept count remain asserted.',
        'Standalone strict discovered two existing synthetic error kinds named http outside MobileApiErrorKind. Both fixtures now use server with the same status409; no production error type was weakened.',
        'Final staged mobile compilation uses the real mobile tsconfig through a read-only compiler host, not root tsc -b. Test strict separately enables noUncheckedIndexedAccess.',
        'Vite overlays the three staged production hooks at their actual module paths and runs two stage test files; the compiler host maps all five eventual paths. Initial stage validation preceded actual synchronization; the final i18n target checks used the same now-synchronized contents.',
        'Two final green controls cover the actual login-action close/reopen visibility boundary and a new successful-sign-in binding. They are not new defect counts or full login UI/device acceptance.',
        'Root final review required reuse of existing zhCN.screenFocus.unconfirmed and inactive messages; no resources or components changed. source-copy-before-i18n.json preserves the first exact-copy inventory; source-copy.json records the final hash.',
        'Root full Node run identified three existing static source-shape failures in mobile-contracts.test.mjs. Only those cases were aligned to the injected bound repository and captured authority-evidence flow, with session, lease, receipt and current-flight guards added. No test case or existing real-request assertion was removed. Targeted rerun passed all three; the complete suite is owned by root.',
        'source-static-copy.json separately records the sixth-file copy. The original five-file source-copy.json execution inventory remains unchanged. The final six-file lint command passed with empty output and exit zero.',
    ],
    'authenticationReachability': {
        'sameBindingVerify': 'MobileSessionProvider.tsx:186-191 retains prior state during verify; :227-228 reads the existing summary; verifiedState :87 retains its binding. mobileOidcAdapter.ts:320-324/:422 also retains binding on token recovery.',
        'actualCommentLoginAction': 'PublicContentCommentsSheet.tsx:74 closes the sheet before authenticate; phase33 usePublicContentComments supplies visible to controller, whose visibility cleanup changes unresolved feedback to same-key.',
        'actualRootLoginAction': 'App.tsx:167-171 pushes login and :473 provides the redirect. The main-screen provider at :482 becomes unfocused; the public detail branch at :447-448 is replaced/unmounted.',
        'successfulNewSignIn': 'mobileOidcAdapter.ts:369-371 writes oidc-session:<new request.state>; App.tsx:74/:94 keys the account subtree by sessionBinding. Old in-memory pending state is not carried into the new binding.',
        'boundedConclusion': 'Existing login actions therefore do not prove a persistent same-binding sign-in-feedback trap. A same-screen token recovery without explicit authentication/navigation can leave the sign-in prompt visible; no automatic authentication observer or write was introduced.',
    },
    'limitations': [
        'Pending commands, receipts and keys remain hook-local in memory; real unmount/process death does not provide durable recovery.',
        'Only the existing initial comment read receives a mutation-authority revision guard. General list pagination and its lifecycle are outside scope.',
        'A current toggle mismatch is conflict-refreshed, not desired success or proven version advancement. It requires the original verified receipt and a successful same-target authority read.',
        'No new binary, native SDK, UI presentation, remote transaction, deployment or real-device acceptance evidence is provided.',
    ],
}
(stage / 'verification.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(sources, ensure_ascii=False, indent=2))
