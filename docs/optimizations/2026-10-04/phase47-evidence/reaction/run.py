import hashlib,json,pathlib,subprocess,sys,time
stage=pathlib.Path(__file__).parent
actual=pathlib.Path(r"C:/Users/pp/.codex/worktrees/ce29/app-ui-opt")
label=sys.argv[1]
assert label.replace("-","").isalnum()
log=stage/(label+".log")
assert not log.exists()
command=["node","node_modules/vitest/vitest.mjs","run","--config",str(stage/"staged.config.mts"),"--reporter=verbose"]
if "baseline" in label:
    command=["node","node_modules/vitest/vitest.mjs","run","--config","apps/mobile/tests/navigation-lifecycle.config.ts","apps/mobile/tests/home-reaction-recovery.test.tsx","--reporter=verbose"]
started=time.time()
result=subprocess.run(command,cwd=actual,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
log.write_bytes(result.stdout)
record={"kind":"actual_execution","command":command,"cwd":str(actual),"exitCode":result.returncode,"elapsedSeconds":round(time.time()-started,2),"rawLog":log.name,"sha256":hashlib.sha256(result.stdout).hexdigest()}
(stage/(label+".json")).write_text(json.dumps(record,indent=2)+"\n",encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8",errors="replace")
print(result.stdout.decode("utf-8",errors="replace")[-6000:])
print(json.dumps(record))
sys.exit(result.returncode)
