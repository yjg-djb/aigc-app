import hashlib
import json
import pathlib
import subprocess
import sys
import time
sys.stdout.reconfigure(encoding='utf-8',errors='replace')
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
label=sys.argv[1] if len(sys.argv)>1 else 'credential-baseline'
raw=stage/(label+'.log')
assert not raw.exists()
configuration = sys.argv[2] if len(sys.argv)>2 else 'credential-baseline.config.ts'
command=['node','node_modules/vitest/vitest.mjs','run','--config',str(stage/configuration),'--reporter=verbose']
start=time.monotonic()
result=subprocess.run(command,cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
raw.write_bytes(result.stdout)
paths=['apps/mobile/src/features/commerce/useCommerceMutationController.ts','apps/mobile/src/shared/commerce/commerceSessionRepository.ts']
meta={'command':command,'cwd':str(root),'exitCode':result.returncode,'elapsedSeconds':round(time.monotonic()-start,2),
    'rawLog':raw.name,'sha256':hashlib.sha256(raw.read_bytes()).hexdigest(),
    'head':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),
    'sourceHashes':{name:hashlib.sha256((root/name).read_bytes()).hexdigest() for name in paths}}
(stage/(label+'.json')).write_text(json.dumps(meta,indent=2)+'\n',encoding='utf-8')
print(result.stdout.decode('utf-8',errors='replace')[-5000:]); print(json.dumps(meta)); sys.exit(result.returncode)
