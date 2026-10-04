from pathlib import Path
from datetime import datetime, timezone
import hashlib, json, os, subprocess, sys
stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
mode,label=sys.argv[1:3]
raw=stage/f'notification-recovery-{mode}-{label}.log'
assert not raw.exists()
argv=['node','node_modules/vitest/vitest.mjs','run','--config',str(stage/'staged.config.mts'),'--reporter=verbose']
if mode in ['strict','mobiletypes']: argv=['node',str(stage/'check-staged-types.cjs'),mode]
if mode == 'lint': argv=['node',str(stage/'check-staged-lint.cjs')]
environment=dict(os.environ,PHASE39_IMPL=mode)
started=datetime.now(timezone.utc).isoformat()
with raw.open('wb') as output: result=subprocess.run(argv,cwd=actual,env=environment,stdout=output,stderr=subprocess.STDOUT,check=False)
metadata={'kind':'recorded_execution_metadata','argv':argv,'cwd':str(actual),'implementation':mode,'startedAt':started,'finishedAt':datetime.now(timezone.utc).isoformat(),
 'exitCode':result.returncode,'rawLog':str(raw),'sha256':hashlib.sha256(raw.read_bytes()).hexdigest(),
 'baselineHookSha256':hashlib.sha256((stage/'baseline/apps/mobile/src/features/profile/useNotificationCenter.ts').read_bytes()).hexdigest()}
raw.with_suffix('.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8',errors='replace')
print(raw.read_text(encoding='utf-8',errors='replace')[-18000:])
raise SystemExit(result.returncode)
