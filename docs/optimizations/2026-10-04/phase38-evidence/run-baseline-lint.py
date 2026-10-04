from pathlib import Path
import hashlib,json,subprocess,time
s=Path('.tmp/uiux42-phase38').resolve();a=Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt');path='apps/mobile/src/features/profile/useNotificationCenter.ts'
argv=['C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe','node_modules/eslint/bin/eslint.js','--stdin','--stdin-filename',path,'--format','json']
start=time.monotonic();r=subprocess.run(argv,cwd=a,input=(s/'baseline'/path).read_bytes(),stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
p=s/'notification-binding-baseline-lint.log';assert not p.exists();p.write_bytes(r.stdout)
m={'argv':argv,'cwd':str(a),'exitCode':r.returncode,'elapsedSeconds':round(time.monotonic()-start,3),'rawLog':p.name,'sha256':hashlib.sha256(r.stdout).hexdigest()};(s/'notification-binding-baseline-lint.json').write_text(json.dumps(m,indent=2)+'\n');print(json.dumps(m))
