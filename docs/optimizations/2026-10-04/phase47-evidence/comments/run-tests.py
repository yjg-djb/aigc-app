from pathlib import Path
from datetime import datetime, timezone
import hashlib, json, os, subprocess, sys
stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
mode,label=sys.argv[1:3]
raw=stage/f'home-comments-{mode}-{label}.log'
assert not raw.exists()
argv=['node','node_modules/vitest/vitest.mjs','run','--config',str(stage/'staged.config.mts'),'--reporter=verbose']
if mode=='strict': argv=['node',str(stage/'check-staged-types.cjs'),'strict']
if mode=='lint': argv=['node',str(stage/'check-staged-lint.cjs')]
started=datetime.now(timezone.utc).isoformat()
with raw.open('wb') as output: result=subprocess.run(argv,cwd=actual,env=dict(os.environ,PHASE47_COMMENTS=mode),stdout=output,stderr=subprocess.STDOUT,check=False)
metadata={'kind':'recorded_execution_metadata','argv':argv,'cwd':str(actual),'implementation':mode,'startedAt':started,'finishedAt':datetime.now(timezone.utc).isoformat(),
 'exitCode':result.returncode,'rawLog':str(raw),'sha256':hashlib.sha256(raw.read_bytes()).hexdigest(),
 'baselineTestSha256':hashlib.sha256((stage/'baseline/apps/mobile/tests/home-comments-recovery.test.tsx').read_bytes()).hexdigest()}
raw.with_suffix('.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8',errors='replace')
print(raw.read_text(encoding='utf-8',errors='replace')[-5000:])
raise SystemExit(result.returncode)
