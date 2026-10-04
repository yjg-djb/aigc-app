import hashlib
import json
import pathlib
import subprocess
import sys
import time

sys.stdout.reconfigure(encoding='utf-8',errors='replace')
stage=pathlib.Path(__file__).parent
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
label=sys.argv[1] if len(sys.argv)>1 else 'designer-cart-recovery-baseline'
raw=stage/(label+'.log'); assert not raw.exists()
cmd=['node','node_modules/vitest/vitest.mjs','run','--config',str(stage/'baseline.config.mts'),'--reporter=verbose']
started=time.monotonic(); result=subprocess.run(cmd,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
raw.write_bytes(result.stdout)
meta={'command':cmd,'cwd':str(root),'head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'exitCode':result.returncode,'elapsedSeconds':round(time.monotonic()-started,2),'rawLog':raw.name,'sha256':hashlib.sha256(result.stdout).hexdigest()}
(stage/(label+'.json')).write_text(json.dumps(meta,indent=2)+'\n',encoding='utf-8')
print(result.stdout.decode('utf-8',errors='replace')[-8000:]); print(json.dumps(meta))
