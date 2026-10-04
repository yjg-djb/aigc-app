from pathlib import Path
import os,sys,subprocess,time,json,hashlib
s=Path(__file__).resolve().parent;a=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
label=sys.argv[1];env=os.environ.copy();env['PHASE38_IMPL']=sys.argv[2];env['PHASE38_REGRESSION']='1' if len(sys.argv)>3 else '0'
argv=['C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe','node_modules/vitest/vitest.mjs','run','--config',str(s/'staged.config.ts'),'--reporter=verbose']
raw=s/(label+'.log');assert not raw.exists()
start=time.monotonic();r=subprocess.run(argv,cwd=a,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT);raw.write_bytes(r.stdout)
m={'argv':argv,'cwd':str(a),'implementation':sys.argv[2],'includeRegression':env['PHASE38_REGRESSION']=='1','exitCode':r.returncode,'elapsedSeconds':round(time.monotonic()-start,3),'rawLog':raw.name,'sha256':hashlib.sha256(r.stdout).hexdigest()};(s/(label+'.json')).write_text(json.dumps(m,indent=2)+'\n');print(json.dumps(m));sys.exit(r.returncode)
