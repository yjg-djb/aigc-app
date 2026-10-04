from pathlib import Path
from datetime import datetime, timezone
import hashlib, json, os, subprocess, sys
stage=Path(__file__).resolve().parent
actual=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
mode,label=sys.argv[1:3]
raw=stage/f'account-receipt-recovery-{mode}-{label}.log'
assert not raw.exists()
argv=['node','node_modules/vitest/vitest.mjs','run','--config',str(stage/'staged.config.mts'),'--reporter=verbose']
if mode in ['strict','mobiletypes']: argv=['node',str(stage/'check-staged-types.cjs'),mode]
if mode == 'lint': argv=['node',str(stage/'check-staged-lint.cjs')]
if mode == 'scripts': argv=['node','--import',(stage/'register-overlay.mjs').as_uri(),'--test','apps/mobile/scripts/account-write-scope.test.mjs','apps/mobile/scripts/account-edit-session.test.mjs','apps/mobile/scripts/account-editing-policy.test.mjs','apps/mobile/scripts/mobile-session-lifecycle.test.mjs','apps/mobile/scripts/account-rights.test.mjs']
if mode == 'static-baseline': argv=['node','--test',str(stage/'check-static-contract.mjs'),'--baseline']
if mode == 'static-final': argv=['node','--test',str(stage/'check-static-contract.mjs')]
if mode == 'static-syntax': argv=['node','--check',str(stage/'apps/mobile/scripts/mobile-contracts.test.mjs')]
if mode == 'static-lint': argv=['node','node_modules/eslint/bin/eslint.js','--stdin','--stdin-filename','apps/mobile/scripts/mobile-contracts.test.mjs']
if mode in ['static-v2-baseline','static-v2-final','contracts-v2']:
 argv=['node','--import',(stage/'register-overlay.mjs').as_uri(),'--test']
 if mode != 'contracts-v2': argv+=['--test-name-pattern=writes account profile with version|connects real profile and preference writes|routes approved OIDC']
 argv+=['apps/mobile/scripts/mobile-contracts.test.mjs']
started=datetime.now(timezone.utc).isoformat()
with raw.open('wb') as output: result=subprocess.run(argv,cwd=actual,env=dict(os.environ,PHASE46_IMPL=mode),input=(stage/'apps/mobile/scripts/mobile-contracts.test.mjs').read_bytes() if mode == 'static-lint' else None,stdout=output,stderr=subprocess.STDOUT,check=False)
metadata={'kind':'recorded_execution_metadata','argv':argv,'cwd':str(actual),'implementation':mode,'startedAt':started,'finishedAt':datetime.now(timezone.utc).isoformat(),
 'exitCode':result.returncode,'rawLog':str(raw),'sha256':hashlib.sha256(raw.read_bytes()).hexdigest(),
 'baselineSha256':hashlib.sha256((stage/'baseline/apps/mobile/src/shared/account/accountWriteScope.ts').read_bytes()).hexdigest()}
raw.with_suffix('.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8',errors='replace')
print(raw.read_text(encoding='utf-8',errors='replace')[-18000:])
raise SystemExit(result.returncode)
