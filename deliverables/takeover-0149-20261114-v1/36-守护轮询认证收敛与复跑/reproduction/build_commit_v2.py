import difflib,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
C=P.parent/'0149-guardian-timing-20261117-v1/candidate-v2/bundle';sys.path.insert(0,str(C));import execution_bundle as E
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
assert git('rev-parse','HEAD').decode().strip()=='15db4191b3a23cb7913bfb9a447f706e822dccda'
original=(P/'original-status.bin').read_bytes()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
assert json.loads((P/'unit.stdout').read_text().splitlines()[-1])==dict(status='passed',tests=119,errors=0,failures=0,skipped=0)
raw=(O/'host_release_prepare.py').read_bytes()
for name in ('root_runtime_control.py','runtime_guardian.py'):
 old=E.sha((O/name).read_bytes()).encode();new=E.sha((P/'sources'/name).read_bytes()).encode()
 assert raw.count(old)==1;raw=raw.replace(old,new)
(P/'sources/host_release_prepare.py').write_bytes(raw)
prior='f8d0d019ae0850f807578ffd2a024a36b806a4fb7b37ab9038b0d05d06a7c31c';_,files=E.verify_bundle(C,prior)
changed=['host_release_prepare.py','production_runtime_guardian.py','root_runtime_control.py','runtime_guardian.py']
S=P/'candidate-inputs-v2';S.mkdir();diff=[]
for n,b in files.items():
 new=(P/'sources'/n).read_bytes() if n in changed else b
 f=S/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(new)
 if new!=b:diff.extend(difflib.unified_diff(b.decode().splitlines(True),new.decode().splitlines(True),fromfile='a/'+n,tofile='b/'+n))
(P/'production-diff-v2.patch').write_text(''.join(diff),encoding='utf8')
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_execution_bundle.py'),'--ops',str(S),'--output',str(P/'candidate-v2')],check=True)
a=json.loads((P/'candidate-v2/artifact.json').read_bytes());_,new=E.verify_bundle(P/'candidate-v2/bundle',a['manifestSha256'])
assert sorted(n for n in files if files[n]!=new[n])==changed and len(new)==80
(P/'candidate-verification-v2.json').write_bytes(E.canonical(dict(originalManifest=prior,manifest=a['manifestSha256'],changed=changed,unchanged=76,deadlineChanged=False,wholePackageRehearsal=False)))
names=['root_runtime_control.py','runtime_guardian.py','host_release_prepare.py','test_guardian_poll_authority.py']
for n in names:
 data=(P/'sources'/n).read_bytes();compile(data,n,'exec');(O/n).write_bytes(data)
assert all((O/n).read_bytes()==b for n,b in new.items())
paths=['ops/launch-release-20261112/'+n for n in names];git('add','--',*paths)
assert {x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x}==set(paths)
git('diff','--cached','--check')
message=P/'state-guard-message.txt';message.write_text('fix(release): retain root control revocation before authenticated polling\n\nFinal review found that delegated source authentication must still retain\nthe outer control PID, poisoned state and lease checks. Extract guard_state\nand call it before the sealed polling callback; ordinary guard still performs\nboth local-state and source authentication.\n\n119 targeted tests pass, including changed PID, lost lease and poisoned\ncontrol refusal before polling. No real rehearsal used the earlier candidate.\n',encoding='utf8',newline='\n')
git('commit','-F',str(message));commit=git('rev-parse','HEAD').decode().strip()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
(P/'state-guard-commit.json').write_bytes(E.canonical(dict(commit=commit,files=paths,originalChangesPreserved=True)))
H=P/'rehearsal-v2';H.mkdir()
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_formal_activation_rehearsal.py'),'--artifacts',str(H),'--bundle',str(P/'candidate-v2/bundle'),'--manifest-sha256',a['manifestSha256']],check=True)
assert all((H/'modules'/n).read_bytes()==b for n,b in new.items())
print(json.dumps(dict(commit=commit,manifest=a['manifestSha256'],archive=a['archiveSha256'],tests=119,runPrepared=True)))
