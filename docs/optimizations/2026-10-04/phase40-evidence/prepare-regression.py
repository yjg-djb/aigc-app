from pathlib import Path
stage = Path(__file__).resolve().parent
previous = stage.parent / 'uiux42-phase37'
source = 'server/storage/postgres/content-community-repository.ts'
runner = (previous / 'run-regression-postgres.py').read_text(encoding='utf-8').replace('phase37_', 'phase40_').replace('PHASE37_', 'PHASE40_').replace("[('staged', 'safety', []), ('staged', 'photo', [])]", "[('staged', 'community', []), ('staged', 'receipts', [])]").replace('journal-regression.config.mts', 'video-regression.config.mts').replace('server/storage/postgres/agent-safety-review-repository.ts', source).replace('unchanged existing safety and photo PG business assertions', 'unchanged existing content community and receipt PG business assertions')
start = runner.index("        env.update(")
end = runner.index('        argv = ', start)
runner = runner[:start] + '''        if suffix == 'community':
            assert execute('create-' + suffix, psql('create database ' + name)).returncode == 0
        env.update({'PHASE40_IMPL': implementation,
                    'TEST_DATABASE_URL': 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/' + name,
                    'CONTENT_RECEIPT_TEST_DATABASE_URL': 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/postgres',
                    'PHASE40_REGRESSION_DATABASE_NAME': name, 'PHASE40_REGRESSION_SUITE': suffix})
''' + runner[end:]
(stage / 'run-regression-postgres.py').write_text(runner, encoding='utf-8')
config = '''import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import staged from './video-role.config.mts';
const actual = 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt';
const file = process.env.PHASE40_REGRESSION_SUITE === 'community' ? 'content-community-postgres.test.ts' : 'content-mutation-receipt-postgres.test.ts';
export default defineConfig({ ...staged, plugins: [...(staged.plugins ?? []), { name: 'isolated-existing-receipt-fixture', enforce: 'pre',
  load(id) {
    if (id.replaceAll('\\\\', '/').split('?')[0]?.toLowerCase() !== `${actual}/tests/integration/content-mutation-receipt-postgres.test.ts`.toLowerCase()) return;
    const original = readFileSync(id, 'utf8');
    const name = process.env.PHASE40_REGRESSION_DATABASE_NAME;
    if (!name || !/^phase40_[0-9a-f]{32}$/.test(name)) throw Error('ISOLATED_REGRESSION_NAME_REQUIRED');
    return original.replaceAll('56437/agent_app', '56437/postgres').replace('fixtureUrl.replace(/agent_app$/u, databaseName)', 'fixtureUrl.replace(/postgres$/u, databaseName)')
      .replace('const databaseName = `phase32_${randomUUID().replaceAll("-", "")}`;', `const databaseName = "${name}";`);
  },
}], test: { environment: 'node', fileParallelism: false, include: [`tests/integration/${file}`], testTimeout: 15000, hookTimeout: 60000 } });
'''
(stage / 'video-regression.config.mts').write_text(config, encoding='utf-8')
unit = '''import { defineConfig } from 'vitest/config';
import staged from './video-role.config.mts';
export default defineConfig({ ...staged, test: { environment: 'node', fileParallelism: false, include: [
  'tests/unit/content-community.test.ts', 'tests/unit/content-community-routes.test.ts',
  'tests/unit/content-publication-request.test.ts', 'tests/unit/content-safety-authorization.test.ts',
  'tests/unit/mobile-current-api-payloads.test.ts',
] } });
'''
(stage / 'video-unit.config.mts').write_text(unit, encoding='utf-8')
static = (previous / 'run-static.py').read_text(encoding='utf-8').replace('PHASE37_', 'PHASE40_').replace('journal-unit.config.mts', 'video-unit.config.mts')
(stage / 'run-static.py').write_text(static, encoding='utf-8')
