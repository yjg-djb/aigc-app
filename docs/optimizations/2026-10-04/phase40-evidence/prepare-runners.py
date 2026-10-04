from pathlib import Path

stage = Path(__file__).resolve().parent
previous = stage.parent / 'uiux42-phase37'
source = 'server/storage/postgres/content-community-repository.ts'
test = 'tests/integration/content-video-asset-role-postgres.test.ts'
for filename in ['check-staged-types.cjs', 'check-staged-lint.cjs']:
    content = (previous / filename).read_text(encoding='utf-8').replace('server/storage/postgres/agent-safety-review-repository.ts', source).replace('tests/integration/person-photo-journal-ack-postgres.test.ts', test)
    (stage / filename).write_text(content, encoding='utf-8')
config = '''import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
const actual = 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt';
const stage = 'C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/uiux42-phase40';
const relative = '/server/storage/postgres/content-community-repository.ts';
export default defineConfig({ root: actual, resolve: { alias: [
  { find: /^\\.\\.\\/\\.\\.\\/server\\//, replacement: `${actual}/server/` },
] }, plugins: [{ name: 'video-role-stage-overlay', enforce: 'pre',
  load(id) { if (id.replaceAll('\\\\', '/').split('?')[0]?.toLowerCase() === (actual + relative).toLowerCase()) return readFileSync(stage + (process.env.PHASE40_IMPL === 'baseline' ? '/original' : '') + relative, 'utf8'); },
}], test: { environment: 'node', include: [`${stage}/tests/integration/content-video-asset-role-postgres.test.ts`],
  fileParallelism: false, testTimeout: 15000, hookTimeout: 60000 } });
'''
(stage / 'video-role.config.mts').write_text(config, encoding='utf-8')
runner = (previous / 'run-postgres.py').read_text(encoding='utf-8').replace('phase37_', 'phase40_').replace('PHASE37_IMPL', 'PHASE40_IMPL').replace('PERSON_PHOTO_ACK_TEST_DATABASE_', 'CONTENT_VIDEO_TEST_DATABASE_').replace('journal-ack.config.mts', 'video-role.config.mts').replace('server/storage/postgres/agent-safety-review-repository.ts', source).replace("['--testNamePattern', 'recovers an allowed committed journal acknowledgement']", '[]').replace('stage-only real isolated PG acknowledgement fault injection', 'stage-only video asset role real HTTP and isolated PG')
(stage / 'run-postgres.py').write_text(runner, encoding='utf-8')
