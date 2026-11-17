import difflib,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
Q=P.parent/'0149-guardian-poll-20261117-v1';C=Q/'candidate-v3/bundle'
sys.path.insert(0,str(C));import execution_bundle as E
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
assert git('rev-parse','HEAD').decode().strip()=='6f491c69cdebc8cd0ec1a9132043954dd18d6ea8'
original=(P/'original-status.bin').read_bytes()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
assert json.loads((P/'unit.stdout').read_text().splitlines()[-1])==dict(status='passed',tests=143,errors=0,failures=0,skipped=0)
raw=(O/'host_release_prepare.py').read_bytes()
for n in ('production_release_context.py','production_runtime_guardian.py'):
 old=E.sha((O/n).read_bytes()).encode();new=E.sha((P/'sources'/n).read_bytes()).encode()
 assert raw.count(old)==1;raw=raw.replace(old,new)
(P/'sources/host_release_prepare.py').write_bytes(raw)
prior=json.loads((Q/'candidate-v3/artifact.json').read_bytes())['manifestSha256'];_,files=E.verify_bundle(C,prior)
changed=['host_release_prepare.py','production_release_context.py','production_runtime_guardian.py']
S=P/'candidate-inputs';S.mkdir();diff=[]
for n,b in files.items():
 new=(P/'sources'/n).read_bytes() if n in changed else b
 f=S/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(new)
 if new!=b:diff.extend(difflib.unified_diff(b.decode().splitlines(True),new.decode().splitlines(True),fromfile='a/'+n,tofile='b/'+n,n=0))
(P/'production-diff.patch').write_text(''.join(diff),encoding='utf8',newline='\n')
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_execution_bundle.py'),'--ops',str(S),'--output',str(P/'candidate')],check=True)
a=json.loads((P/'candidate/artifact.json').read_bytes());_,new=E.verify_bundle(P/'candidate/bundle',a['manifestSha256'])
assert sorted(n for n in files if files[n]!=new[n])==changed and len(new)==80
(P/'candidate-verification.json').write_bytes(E.canonical(dict(originalManifest=prior,manifest=a['manifestSha256'],changed=changed,unchanged=77,maintenanceDeadlineChanged=False,channelTimeoutChanged=False,requestBodiesCoalesced=False,wholePackageRehearsal=False)))
names=changed+['test_readonly_validation.py','test_production_runtime_guardian.py']
for n in names:
 data=(P/'sources'/n).read_bytes();compile(data,n,'exec');(O/n).write_bytes(data)
assert all((O/n).read_bytes()==b for n,b in new.items())
attrs=R/'.gitattributes';attrs.write_bytes(attrs.read_bytes()+b'\n# 0149 read-only guard source validation and intact rehearsal evidence\nops/launch-release-20261112/test_readonly_validation.py text eol=lf\ndeliverables/takeover-0149-20261114-v1/37-*/** -text whitespace=trailing-space,space-before-tab,cr-at-eol\n')
paths=['ops/launch-release-20261112/'+n for n in names]+['.gitattributes'];git('add','--',*paths)
assert {x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x}==set(paths)
git('diff','--cached','--check')
message=P/'implementation-message.txt';message.write_text('fix(release): bound nested source validation to read-only guards\n\nUse fresh entry and exit tree scans for each root request guard and runtime\nauthentication. Retain every lease, PID/thread, object binding, journal,\nwindow, gate, peer and unit check. Never span dispatch or request bodies;\nany nested failure poisons the enclosing scope and no result is cached\nacross guards or requests.\n\n143 targeted tests pass with real immutable trees and Unix request sockets.\nThe focused fixture benchmark reduces scans from 600 to 120 per tree for\n30 requests. Full local chain and whole host-entry acceptance remain\nunproven at this commit. Maintenance deadlines and timeouts are unchanged.\n',encoding='utf8',newline='\n')
git('commit','-F',str(message));commit=git('rev-parse','HEAD').decode().strip()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
(P/'implementation-commit.json').write_bytes(E.canonical(dict(commit=commit,files=paths,originalChangesPreserved=True)))
H=P/'rehearsal';H.mkdir()
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_formal_activation_rehearsal.py'),'--artifacts',str(H),'--bundle',str(P/'candidate/bundle'),'--manifest-sha256',a['manifestSha256']],check=True)
assert all((H/'modules'/n).read_bytes()==b for n,b in new.items())
observer=(Q/'observe.py').read_text().replace('0149-guardian-poll-20261117-v1','0149-readonly-validation-20261117-v1').rstrip()+'\n'
(P/'observe.py').write_text(observer,encoding='utf8',newline='\n')
print(json.dumps(dict(commit=commit,manifest=a['manifestSha256'],archive=a['archiveSha256'],tests=143,runPrepared=True)))
