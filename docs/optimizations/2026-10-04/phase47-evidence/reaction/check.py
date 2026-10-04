import hashlib,json,pathlib,subprocess,sys,time
stage=pathlib.Path(__file__).parent
actual=pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
label=sys.argv[1]
assert label in ['strict-first','lint-first','strict-final','lint-final']
log=stage/(label+'.log')
assert not log.exists()
command=['node',str(stage/('check-staged-types.cjs' if label.startswith('strict') else 'check-staged-lint.cjs'))]
started=time.time()
result=subprocess.run(command,cwd=actual,stdout=subprocess.PIPE,stderr=subprocess.STDOUT)
log.write_bytes(result.stdout)
record={'kind':'actual_execution','command':command,'cwd':str(actual),'exitCode':result.returncode,'elapsedSeconds':round(time.time()-started,2),'rawLog':log.name,'sha256':hashlib.sha256(result.stdout).hexdigest()}
(stage/(label+'.json')).write_text(json.dumps(record,indent=2)+'\n',encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8',errors='replace')
print(result.stdout.decode('utf-8',errors='replace'))
print(json.dumps(record))
sys.exit(result.returncode)
