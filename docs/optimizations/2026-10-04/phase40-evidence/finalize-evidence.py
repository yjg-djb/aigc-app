import hashlib
import json
from pathlib import Path
import re

stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
files = ['server/storage/postgres/content-community-repository.ts', 'tests/integration/content-video-asset-role-postgres.test.ts']
manifest = [{'path': relative, 'stagePath': str(stage / relative), 'sha256': hashlib.sha256((stage / relative).read_bytes()).hexdigest()} for relative in files]
original = stage / 'original' / files[0]
assert original.read_bytes() == (actual / files[0]).read_bytes(), 'Actual production source changed; review baseline before delivery'
def load(filename):
    return json.loads((stage / filename).read_text(encoding='utf-8'))
first = load('video-role-postgres-first-verification.json')
old = load('video-role-existing-postgres-verification.json')
for result in [first, old]:
    assert all(result[key] for key in ['passed', 'containerRestoredStopped', 'noOwnedDatabaseResidual', 'catalogUnchanged'])
logs = ['video-role-postgres-first-green.log', 'video-role-existing-postgres-community.log', 'video-role-existing-postgres-receipts.log', 'video-role-staged-unit.log']
counts = [int(re.search(r'Tests\s+(\d+) passed', (stage / log).read_text(encoding='utf-8')).group(1)) for log in logs]
assert counts == [29, 13, 48, 36]
for kind in ['types', 'lint', 'unit']:
    assert load('video-role-staged-' + kind + '.json')['exitCode'] == 0
record = {
    'status': 'stage_only_frozen_not_synced',
    'rawLogDirectory': str(stage),
    'manifest': manifest,
    'actualProductionUnmodified': True,
    'baselineSourceSha256': hashlib.sha256(original.read_bytes()).hexdigest(),
    'baseline': {'rawLog': 'video-role-postgres-first-baseline.log', 'failed': 12, 'passed': 17, 'total': 29,
                 'failures': {'businessRoleOrMissingReferenceBypass': 10, 'missingAssetRowLock': 2}, 'fixtureFailures': 0},
    'validation': {'newPostgres': 29, 'existingCommunityPostgres': 13, 'existingReceiptPostgres': 48, 'existingUnit': 36,
                   'uniquePassed': sum(counts), 'newIncludedInUnique': 29, 'strictNoUncheckedDiagnostics': 0, 'lintErrors': 0, 'lintWarnings': 0,
                   'passedLogs': logs, 'repeatRunsCountedAgain': False},
    'databaseRuns': ['video-role-postgres-first-verification.json', 'video-role-existing-postgres-verification.json'],
    'staticRuns': ['video-role-staged-types.json', 'video-role-staged-lint.json', 'video-role-staged-unit.json'],
    'testOnlyExistingFixtureAdaptation': 'Existing receipt suite keeps all business assertions; only synthetic admin DB agent_app becomes postgres and its unique temporary database name is pinned to phase40_UUID for cleanup. Community suite uses unchanged code with a runner-created phase40_UUID database.',
    'cleanup': {'container': 'ido-designer-flow-20260924', 'initial': 'postgres:16 exited', 'final': 'postgres:16 exited',
                'ownedDatabases': first['ownedDatabases'] + old['ownedDatabases'], 'noOwnedDatabaseResidual': True, 'catalogUnchanged': True,
                'agentAppDatabaseTouched': False, 'dockerOwnershipReleased': True},
    'semantics': [
        'Every new nonempty video reference must have an exact video role on the same creation and current owner.',
        'Video kind still requires a nonempty video reference; cover roles are unchanged.',
        'Consumer publication, platform approval/appeal approval, and published creation restore/dismiss share the role check.',
        'Original consumer receipts and platform event/audit replays return before current asset reference validation.',
        'Creation row precedes deterministic asset FOR SHARE locks; missing/change/delete cannot bypass the current publication transaction.',
    ],
    'limitations': [
        'No video producer exists in the inspected repository; video role positive fixtures are synthetic server registrations.',
        'This is not video byte validation, transcoding, upload, native playback, sharing, or real-device acceptance.',
        'Existing already-visible invalid video records are not automatically backfilled or hidden.',
        'The row lock lasts through this transaction, not against arbitrary later SQL changes.',
        'No schema, UI, dependency, SDK registry, deployment, build or remote service change.',
    ],
    'independentReview': {'agent': 'creation_display_audit', 'result': 'no blocker in stage production and real HTTP/PG test source; did not rerun tests'},
}
(stage / 'video-asset-role-staged-verification.json').write_text(json.dumps(record, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
print(json.dumps({'uniquePassed': sum(counts), 'new': 29, 'manifest': manifest}, ensure_ascii=False))
