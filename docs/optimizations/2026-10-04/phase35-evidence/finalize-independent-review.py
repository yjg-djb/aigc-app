import hashlib
import json
import pathlib
import subprocess

actual = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
files = [
    ('apps/mobile/src/shared/commerce/commerceSessionRepository.ts', 'production', None),
    ('tests/unit/mobile-commerce-credential-binding.test.ts', 'new-unit', 18),
    ('apps/mobile/scripts/commerce-read-session.test.mjs', 'existing-node', 32),
    ('apps/mobile/scripts/commerce-mutation-session.test.mjs', 'existing-node', 17),
    ('apps/mobile/scripts/checkout-session.test.mjs', 'existing-node', 22),
]
manifest = []
for relative, kind, tests in files:
    entry = {'path': relative, 'kind': kind, 'sha256': hashlib.sha256((stage / relative).read_bytes()).hexdigest()}
    if tests is not None:
        entry['tests'] = tests
    manifest.append(entry)
logs = ['credential-baseline', 'credential-staged', 'credential-existing-fixture-before',
        'credential-existing-fixture-valid-before', 'credential-existing-fixture-green',
        'credential-staged-strict-review', 'credential-staged-lint-review']
record = {
    'scope': 'phase35 credential binding only, stage not synchronized to actual',
    'review': 'No new blocking finding. One production line pins expectedSessionBinding after caller options. Existing callback fences remain.',
    'headAtReview': subprocess.check_output(['git', '-c', 'safe.directory=' + str(actual), 'rev-parse', 'HEAD'], cwd=actual, text=True).strip(),
    'actualSourceModifiedByReviewer': False,
    'manifest': manifest,
    'counts': {'new': 18, 'existingNode': 71, 'distinctPassingCases': 89,
               'newUnitBaselineFailed': 6, 'newUnitBaselinePassed': 12,
               'existingFixtureBeforeFailed': 4, 'existingFixtureBeforePassed': 67,
               'strictDiagnostics': 0, 'lintFiles': 5, 'lintErrors': 0, 'lintWarnings': 0},
    'newUnitEvidence': 'The existing root-authored credential-staged.log records 18 passing cases. It was inspected, not redundantly rerun by this reviewer.',
    'fixtureChanges': [
        'commerce-read-session and commerce-mutation-session: explicit synthetic provider () => binding; retain all original scope-change error and send/recovery count assertions.',
        'All three existing scripts add expectedSessionBinding === binding to their existing option fence case. No new test cases were added to these scripts.',
    ],
    'evidenceNotes': [
        'credential-existing-fixture-before.log is an initial runner Windows --import path/URL failure before test cases ran; its 3 failed file wrappers are not behavioral failures.',
        'credential-existing-fixture-valid-before.log uses the staged one-line production fix with unmodified actual scripts. Four failures are mismatched synthetic provider defaults masking response/recovery fence scenarios, not production regressions.',
        'credential-existing-fixture-green.log runs actual script module URLs through a stage-only loader, overlaying the production helper and the three aligned existing fixtures. All imports otherwise use the actual source/dependency graph.',
        'The 18 new tests use real MobileApiClient and commerce repositories with synthetic credential/fetch boundaries. Three same-binding token cases accept an already renewed token; they are not a claim that a 401 recovery handshake was newly covered.',
        'The 12-case broad commerce controller baseline belongs to phase36 and is excluded from phase35 passing/new counts.',
    ],
    'logs': [{'name': label + '.log', 'sha256': hashlib.sha256((stage / (label + '.log')).read_bytes()).hexdigest(),
              'metadata': label + '.json'} for label in logs],
    'strictBoundary': 'Strict TypeScript with noUncheckedIndexedAccess on staged production helper and new unit test plus their real imported closure; MJS fixtures use Node execution and ESLint, not a claim of checkJs strict typing.',
    'deferred': 'Original command/receipt recovery, unknown refusal persistence, Suspense authority receiver ownership remain phase36. No controller modification or closure claim in phase35.',
}
(stage / 'credential-independent-verification.json').write_text(json.dumps(record, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps({'manifestFiles': len(manifest), 'new': 18, 'existingNode': 71, 'totalDistinct': 89, 'metadata': 'credential-independent-verification.json'}))
