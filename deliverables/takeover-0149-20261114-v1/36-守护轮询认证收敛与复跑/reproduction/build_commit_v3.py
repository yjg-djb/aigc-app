import difflib,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
C=P/'candidate-v2/bundle';sys.path.insert(0,str(C));import execution_bundle as E
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
assert git('rev-parse','HEAD').decode().strip()=='49d67f41eb5fe66ead8442b230c7bfe9cf9e223d'
original=(P/'original-status.bin').read_bytes()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
assert json.loads((P/'unit.stdout').read_text().splitlines()[-1])==dict(status='passed',tests=123,errors=0,failures=0,skipped=0)
assert json.loads((P/'attempt-v2/result.json').read_bytes())['cleanupConfirmed']
raw=(O/'host_release_prepare.py').read_bytes()
old=E.sha((O/'production_runtime_guardian.py').read_bytes()).encode()
new=E.sha((P/'sources/production_runtime_guardian.py').read_bytes()).encode()
assert raw.count(old)==1;raw=raw.replace(old,new)
(P/'sources/host_release_prepare.py').write_bytes(raw)
prior=json.loads((P/'candidate-v2/artifact.json').read_bytes())['manifestSha256'];_,files=E.verify_bundle(C,prior)
changed=['host_release_prepare.py','production_runtime_guardian.py']
S=P/'candidate-inputs-v3';S.mkdir();diff=[]
for n,b in files.items():
 new=(P/'sources'/n).read_bytes() if n in changed else b
 f=S/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(new)
 if new!=b:diff.extend(difflib.unified_diff(b.decode().splitlines(True),new.decode().splitlines(True),fromfile='a/'+n,tofile='b/'+n))
(P/'production-diff-v3.patch').write_text(''.join(diff),encoding='utf8')
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_execution_bundle.py'),'--ops',str(S),'--output',str(P/'candidate-v3')],check=True)
a=json.loads((P/'candidate-v3/artifact.json').read_bytes());_,new=E.verify_bundle(P/'candidate-v3/bundle',a['manifestSha256'])
assert sorted(n for n in files if files[n]!=new[n])==changed and len(new)==80
(P/'candidate-verification-v3.json').write_bytes(E.canonical(dict(originalManifest=prior,manifest=a['manifestSha256'],changed=changed,unchanged=78,maintenanceDeadlineChanged=False,channelTimeoutChanged=False,idlePollWaitSeconds=dict(before=.2,after=.5),wholePackageRehearsal=False)))
names=['production_runtime_guardian.py','host_release_prepare.py','test_guardian_poll_authority.py']
for n in names:
 data=(P/'sources'/n).read_bytes();compile(data,n,'exec');(O/n).write_bytes(data)
assert all((O/n).read_bytes()==b for n,b in new.items())
paths=['ops/launch-release-20261112/'+n for n in names];git('add','--',*paths)
assert {x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x}==set(paths)
git('diff','--cached','--check')
message=P/'idle-wait-message.txt';message.write_text('fix(release): wait for either owner channel before idle authentication\n\nUse a bounded 500 ms event wait, waking immediately on either socket, to\navoid an extra full idle check between adjacent owner requests. Preserve\nrequest pre/post checks, per-loop revocation, and idle source verification.\nMaintenance deadlines and client timeouts are unchanged.\n\n123 targeted tests pass, including delayed request, revocation during wait,\nruntime-control wakeup and idle bound. The previous full local run remains\narchived as failed; this commit does not claim release readiness.\n',encoding='utf8',newline='\n')
git('commit','-F',str(message));commit=git('rev-parse','HEAD').decode().strip()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
(P/'idle-wait-commit.json').write_bytes(E.canonical(dict(commit=commit,files=paths,originalChangesPreserved=True)))
H=P/'rehearsal-v3';H.mkdir()
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_formal_activation_rehearsal.py'),'--artifacts',str(H),'--bundle',str(P/'candidate-v3/bundle'),'--manifest-sha256',a['manifestSha256']],check=True)
assert all((H/'modules'/n).read_bytes()==b for n,b in new.items())
print(json.dumps(dict(commit=commit,manifest=a['manifestSha256'],archive=a['archiveSha256'],tests=123,runPrepared=True)))
