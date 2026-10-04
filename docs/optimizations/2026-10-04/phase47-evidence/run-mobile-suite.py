import hashlib,json,os,pathlib,subprocess,sys,time
sys.stdout.reconfigure(encoding='utf-8',errors='replace')
root=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage=pathlib.Path(__file__).parent
label=sys.argv[1]
assert label.replace('-','').isalnum()
output=stage/(label+'.txt')
assert not output.exists(),'Do not overwrite earlier verification evidence'
command=['node','node_modules/vitest/vitest.mjs','run','--config','apps/mobile/tests/navigation-lifecycle.config.ts','--reporter=verbose']
head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
status=subprocess.check_output(['git','status','--porcelain','--untracked-files=no'],cwd=root,text=True)
assert not status,'Run against a committed source snapshot'
started=time.time()
result=subprocess.run(command,cwd=root,env=os.environ.copy(),stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
output.write_bytes(result.stdout)
record={'kind':'actual_combined_mobile_dom_suite','sourceCommit':head,'command':command,'cwd':str(root),'exitCode':result.returncode,'rawLog':output.name,'rawBytes':len(result.stdout),'sha256':hashlib.sha256(result.stdout).hexdigest(),'elapsedSeconds':round(time.time()-started,2),'limitations':['Real hooks/TSX against synthetic native and HTTP boundaries; not phone/native/payment/video/voice acceptance','Config excludes physical-commerce-mobile-postgres.test.tsx, registered separately through the PostgreSQL project','Includes already-run phase cases; do not add its total to phase totals']}
(stage/(label+'.json')).write_text(json.dumps(record,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(result.stdout.decode('utf-8',errors='replace')[-9000:])
print(json.dumps(record,ensure_ascii=False))
sys.exit(result.returncode)
