import difflib,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
C=P.parent/'0149-guardian-timing-20261117-v1/candidate-v2/bundle'
sys.path.insert(0,str(C));import execution_bundle as E
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
assert git('rev-parse','HEAD').decode().strip()=='2c13319bc1d33edc9409c4af46f23e8100dccd94'
original=(P/'original-status.bin').read_bytes()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
lines=(P/'unit.stdout').read_text().splitlines()
assert json.loads(lines[-1])==dict(status='passed',tests=116,errors=0,failures=0,skipped=0)
prior='f8d0d019ae0850f807578ffd2a024a36b806a4fb7b37ab9038b0d05d06a7c31c'
_,files=E.verify_bundle(C,prior)
changed=['host_release_prepare.py','production_runtime_guardian.py','runtime_guardian.py']
S=P/'candidate-inputs';S.mkdir()
diff=[]
for n,b in files.items():
 new=(P/'sources'/n).read_bytes() if n in changed else b
 f=S/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(new)
 if new!=b:diff.extend(difflib.unified_diff(b.decode().splitlines(True),new.decode().splitlines(True),fromfile='a/'+n,tofile='b/'+n))
(P/'production-diff.patch').write_text(''.join(diff),encoding='utf8')
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_execution_bundle.py'),'--ops',str(S),'--output',str(P/'candidate')],check=True)
a=json.loads((P/'candidate/artifact.json').read_bytes());_,new=E.verify_bundle(P/'candidate/bundle',a['manifestSha256'])
assert sorted(n for n in files if files[n]!=new[n])==changed and len(new)==80
(P/'candidate-verification.json').write_bytes(E.canonical(dict(originalManifest=prior,manifest=a['manifestSha256'],changed=changed,unchanged=77,deadlineChanged=False,wholePackageRehearsal=False)))
names=[f.name for f in (P/'sources').glob('*.py')]
assert set(names)==set(changed)|{'test_guardian_poll_authority.py','test_production_runtime_guardian.py','test_release_connection_boundaries.py'}
for n in names:
 raw=(P/'sources'/n).read_bytes();compile(raw,n,'exec');(O/n).write_bytes(raw)
assert all((O/n).read_bytes()==b for n,b in new.items())
attributes=R/'.gitattributes'
with attributes.open('ab') as out:out.write(b'\n# 0149 authenticated maintenance polling and terminal evidence\nops/launch-release-20261112/test_guardian_poll_authority.py text eol=lf\ndeliverables/takeover-0149-20261114-v1/36-*/** -text whitespace=trailing-space,space-before-tab,cr-at-eol\n')
paths=['ops/launch-release-20261112/'+n for n in names]+['.gitattributes']
git('add','--',*paths)
assert {x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x}==set(paths)
git('diff','--cached','--check')
message=P/'implementation-message.txt'
message.write_text('fix(release): reuse completed maintenance request authentication\n\nThe sealed polling adapter retains both original request guards and performs\na full guard for idle or unauthenticated traffic. Avoid one extra outer\nguard only after a successfully authenticated request; failed sends and\nchanged counters still refuse. No cross-iteration cache or timeout changes.\n\n116 focused tests pass, including real Unix request framing and pre/post\nsource revocation. Correct the old fixture construction and test cwd.\nReal formal-chain rehearsal remains pending.\n',encoding='utf8',newline='\n')
git('commit','-F',str(message));commit=git('rev-parse','HEAD').decode().strip()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
(P/'implementation-commit.json').write_bytes(E.canonical(dict(commit=commit,files=paths,originalChangesPreserved=True)))
H=P/'rehearsal';H.mkdir()
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_formal_activation_rehearsal.py'),'--artifacts',str(H),'--bundle',str(P/'candidate/bundle'),'--manifest-sha256',a['manifestSha256']],check=True)
assert all((H/'modules'/n).read_bytes()==b for n,b in new.items())
print(json.dumps(dict(commit=commit,manifest=a['manifestSha256'],archive=a['archiveSha256'],tests=116,runPrepared=True)))
