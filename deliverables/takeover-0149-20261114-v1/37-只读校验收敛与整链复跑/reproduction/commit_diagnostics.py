import json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
assert git('rev-parse','HEAD').decode().strip()=='7220ddbac3a380f90400609e3b52513b57c2755e'
original=(P/'original-status.bin').read_bytes()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
assert json.loads((P/'diagnostic.stdout').read_text().splitlines()[-1])==dict(status='passed',tests=5,errors=0,failures=0,skipped=0)
assert json.loads((P/'latest-observation.json').read_bytes())==[]
names=['formal_timing_fixture.py','formal_activation_fixture.py','test_formal_timing_fixture.py']
for n in names:
 raw=(P/'diagnostic-sources'/n).read_bytes();compile(raw,n,'exec');(O/n).write_bytes(raw)
sys.path.insert(0,str(P/'candidate/bundle'));import execution_bundle as E
a=json.loads((P/'candidate/artifact.json').read_bytes());_,files=E.verify_bundle(P/'candidate/bundle',a['manifestSha256'])
assert len(files)==80 and all((O/n).read_bytes()==raw for n,raw in files.items())
paths=['ops/launch-release-20261112/'+n for n in names];git('add','--',*paths)
assert {n.decode() for n in git('diff','--cached','--name-only','-z').split(b'\0') if n}==set(paths)
git('diff','--cached','--check')
message=P/'diagnostic-message.txt';message.write_text('test(release): split unmeasured maintenance channel cost\n\nAdd test-only aggregate spans for manager/peer/frame reads, state reads,\ndatabase readiness and custody handlers. Preserve original results and\nexceptions, restore hooks and never record arguments or secrets.\n\nFive timing tests pass, including an actual Unix socket exchange. The\nprevious full chain still failed at the maintenance deadline after verified\nmigration; these spans have not yet measured a full chain. All 80 bundled\nproduction files remain unchanged.\n',encoding='utf8',newline='\n')
git('commit','-F',str(message));commit=git('rev-parse','HEAD').decode().strip()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
(P/'diagnostic-commit.json').write_bytes(E.canonical(dict(commit=commit,files=paths,tests=5,productionFilesUnchanged=80,fullChainMeasuredWithNewSpans=False)))
print(json.dumps(dict(commit=commit,productionFilesUnchanged=80,tests=5)))
