import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
baseline=git('rev-parse','checkpoint/uiux-42-phase40-20261005^{commit}')
assert git('rev-parse','HEAD')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
manifest=json.loads((stage/'video-asset-role-staged-verification.json').read_text(encoding='utf-8'))
files=[{'path':row['path'],'stageSha256':row['sha256'],'actualSha256':manifest['baselineSourceSha256'] if row['path'].startswith('server/') else None} for row in manifest['manifest']]
assert len(files)==2
for row in files:
    assert sha(stage/row['path'])==row['stageSha256']
    if row['actualSha256'] is None: assert not (root/row['path']).exists()
    else: assert sha(root/row['path'])==row['actualSha256']
for row in files: shutil.copyfile(stage/row['path'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase40-20261005','files':files},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase38/run-root-check.py').read_text(encoding='utf-8')
start=runner.index("    'notification-hooks':"); end=runner.index("    'mobile-types':",start)
runner=runner[:start]+"    'content-units': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/content-community.test.ts', 'tests/unit/content-community-routes.test.ts', 'tests/unit/content-publication-request.test.ts', 'tests/unit/content-safety-authorization.test.ts', 'tests/unit/mobile-current-api-payloads.test.ts', '--reporter=verbose'],\n"+runner[end:]
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
pg=(stage/'run-postgres.py').read_text(encoding='utf-8')
pg=pg.replace("runs.append(('staged', 'green', []))","runs.append(('actual', 'green', []))")
pg=pg.replace("stage / 'video-role.config.mts'","stage / 'root-video-role.config.mts'")
pg=pg.replace("source = stage / 'server/storage/postgres/content-community-repository.ts'","source = actual / 'server/storage/postgres/content-community-repository.ts'")
pg=pg.replace('stage-only video asset role real HTTP and isolated PG','Actual source and test video asset role real HTTP and isolated PG')
(stage/'run-root-postgres.py').write_text(pg,encoding='utf-8')
(stage/'root-video-role.config.mts').write_text("import { defineConfig } from 'vitest/config';\nexport default defineConfig({ root: 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt', test: { environment: 'node', include: ['tests/integration/content-video-asset-role-postgres.test.ts'], fileParallelism: false, testTimeout: 15000, hookTimeout: 60000 } });\n",encoding='utf-8')
commit=(stage.parent/'uiux42-phase37/commit-source.py').read_text(encoding='utf-8')
commit=commit.replace("'person-units'","'content-units'").replace('journal-ack-actual-verification.json','video-role-actual-verification.json')
commit=commit.replace('fix(media): reconcile committed safety journal acknowledgements','fix(content): require registered video assets before publication')
(stage/'commit-source.py').write_text(commit,encoding='utf-8')
print(json.dumps({'copied':files,'baseline':baseline}))
