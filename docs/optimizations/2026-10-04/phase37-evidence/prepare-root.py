import hashlib
import json
import pathlib
import shutil
import subprocess

root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
def git(*args): return subprocess.check_output(['git',*args],cwd=root,text=True,encoding='utf-8').strip()
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
baseline='0f88cc10705cb2c78063f1f9517be01b2a787684'
assert git('rev-parse','HEAD')==git('rev-parse','checkpoint/uiux-42-phase37-20261005^{commit}')==baseline
assert not git('diff','--name-only') and not git('diff','--cached','--name-only')
manifest=json.loads((stage/'journal-ack-staged-verification.json').read_text(encoding='utf-8'))
files=manifest['sourceFiles']; assert len(files)==2
for row in files:
    assert sha(stage/row['path'])==row['stageSha256']
    if row['actualSha256'] is None: assert not (root/row['path']).exists()
    else: assert sha(root/row['path'])==row['actualSha256']
for row in files: shutil.copyfile(stage/row['path'],root/row['path'])
(stage/'source-copy.json').write_text(json.dumps({'baseline':baseline,'checkpoint':'checkpoint/uiux-42-phase37-20261005','files':files},indent=2)+'\n',encoding='utf-8')
runner=(stage.parent/'uiux42-phase36/run-root-check.py').read_text(encoding='utf-8')
start=runner.index("    'root-unit':")
end=runner.index("    'mobile-types':",start)
runner=runner[:start]+"    'person-units': ['node', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/person-photo-review-recovery.test.ts', 'tests/unit/person-photo-image-validation.test.ts', 'tests/unit/try-on-person-media-adapters.test.ts', '--reporter=verbose'],\n"+runner[end:]
(stage/'run-root-check.py').write_text(runner,encoding='utf-8')
pg=(stage/'run-postgres.py').read_text(encoding='utf-8')
pg=pg.replace("runs.append(('staged', 'green', []))","runs.append(('actual', 'green', []))")
pg=pg.replace("stage / 'journal-ack.config.mts'","stage / 'root-journal-ack.config.mts'")
pg=pg.replace("source = stage / 'server/storage/postgres/agent-safety-review-repository.ts'","source = actual / 'server/storage/postgres/agent-safety-review-repository.ts'")
pg=pg.replace('stage-only real isolated PG acknowledgement fault injection','Actual source and test real isolated PG acknowledgement fault injection')
(stage/'run-root-postgres.py').write_text(pg,encoding='utf-8')
(stage/'root-journal-ack.config.mts').write_text("import { defineConfig } from 'vitest/config';\nexport default defineConfig({ root: 'C:/Users/pp/.codex/worktrees/ce29/app-ui-opt', test: { environment: 'node', include: ['tests/integration/person-photo-journal-ack-postgres.test.ts'], fileParallelism: false, testTimeout: 15000, hookTimeout: 30000 } });\n",encoding='utf-8')
print(json.dumps({'copied':files,'baseline':baseline}))
