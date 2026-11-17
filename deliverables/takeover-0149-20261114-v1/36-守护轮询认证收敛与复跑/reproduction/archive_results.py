"""Install reviewed terminal evidence and update the fixed handoff plan."""
import hashlib,json,re,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
D=R/'deliverables/takeover-0149-20261114-v1/36-守护轮询认证收敛与复跑'
source='7ee13162778feed56ce885a11301862d03134a80'
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(b):return dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
original=(P/'original-status.bin').read_bytes()
assert git('rev-parse','HEAD').decode().strip()==source and not git('diff','--cached','--name-only')
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
result=json.loads((P/'delivery/result.json').read_bytes())
assert result['status'] in ('passed','failed') and result['cleanupConfirmed'] and result['sourcePinsStable'] and result['temporaryRecipientRemoved']
assert json.loads((P/'latest-observation.json').read_bytes())==[]
assert not D.exists()
report=(P/'final-report.md').read_bytes();assert b'<!--' not in report and b'wholePackageRehearsal=false' in report
sys.path.insert(0,str(P/'candidate-v3/bundle'));import execution_bundle as E
artifact=json.loads((P/'candidate-v3/artifact.json').read_bytes());_,files=E.verify_bundle(P/'candidate-v3/bundle',artifact['manifestSha256'])
assert len(files)==80 and all((O/n).read_bytes()==raw for n,raw in files.items())
assert pin((P/'candidate-v3/ido-0149-execution.zip').read_bytes())['sha256']==artifact['archiveSha256']
for f in sorted((P/'delivery').rglob('*')):
 if not f.is_file():continue
 assert not f.is_symlink()
 raw=f.read_bytes();assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',raw)
 out=D/f.relative_to(P/'delivery');out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(raw)
(D/'36-结果与接续.md').write_bytes(report)
(D/'reproduction/archive_results.py').write_bytes(Path(__file__).read_bytes())
(D/'final-candidate-verification.json').write_bytes(canonical(dict(sourceCommit=source,files=80,sourceMatchesCurrentOps=True,
 manifestSha256=artifact['manifestSha256'],archiveSha256=artifact['archiveSha256'],wholePackageRehearsal=False,deploymentReady=False)))
progress=R/'deliverables/takeover-0149-20261114-v1/02-执行进度与下一步.md'
text=progress.read_text(encoding='utf8');start=text.index('## 当前接续：');end=text.index('## 历史记录：',start)
history=text[start:end].replace('## 当前接续：','## 历史记录：',1)
current=(P/'progress-section.md').read_text(encoding='utf8').rstrip()+'\n\n';assert current.startswith('## 当前接续：')
progress.write_text(text[:start]+current+history+text[end:],encoding='utf8',newline='\n')
lessons=R/'docs/handoff/经验教训与规则.md';text=lessons.read_text(encoding='utf8');addition=(P/'lessons-section.md').read_text(encoding='utf8')
assert addition.startswith('### 2026-11-17：维护轮询认证收敛') and addition.splitlines()[0] not in text
lessons.write_text(text.rstrip()+'\n\n'+addition.rstrip()+'\n',encoding='utf8',newline='\n')
inventory={f.relative_to(D).as_posix():pin(f.read_bytes()) for f in sorted(D.rglob('*')) if f.is_file()}
(D/'evidence-inventory.json').write_bytes(canonical(dict(sourceCommit=source,files=inventory)))
paths=[D.relative_to(R).as_posix(),progress.relative_to(R).as_posix(),lessons.relative_to(R).as_posix()]
git('add','--',*paths)
staged=[x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x]
assert len(staged)==len(inventory)+3 and all(x in paths[1:] or x.startswith(paths[0]+'/') for x in staged)
git('diff','--cached','--check');git('commit','-F',str(P/'archive-message.txt'))
commit=git('rev-parse','HEAD').decode().strip()
assert not git('diff','--cached','--name-only')
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
for name,expected in inventory.items():assert pin((D/name).read_bytes())==expected
value=dict(commit=commit,sourceCommit=source,evidenceFiles=len(inventory)+1,originalChangesPreserved=True,indexEmpty=True,
 candidateFilesVerified=80,wholePackageRehearsal=False,deploymentReady=False)
(P/'archive-commit.json').write_bytes(canonical(value));print(json.dumps(value))
