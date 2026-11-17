"""Archive terminal evidence and preserve the original working tree."""
import hashlib,json,re,subprocess,sys,zipfile
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
D=R/'deliverables/takeover-0149-20261114-v1/37-只读校验收敛与整链复跑'
source='7220ddbac3a380f90400609e3b52513b57c2755e';head='3f8af419540a6885fb4f10ddb4d708981f7758ab'
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(b):return dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
original=(P/'original-status.bin').read_bytes()
assert git('rev-parse','HEAD').decode().strip()==head and not git('diff','--cached','--name-only')
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
result=json.loads((P/'delivery/result.json').read_bytes())
assert result['status']=='failed' and result['cleanupConfirmed'] and result['sourcePinsStable'] and result['temporaryRecipientRemoved']
assert json.loads((P/'latest-observation.json').read_bytes())==[] and not D.exists()
report=(P/'final-report.md').read_bytes();assert b'<!--' not in report and b'wholePackageRehearsal=false' in report
sys.path.insert(0,str(P/'candidate/bundle'));import execution_bundle as E
artifact=json.loads((P/'candidate/artifact.json').read_bytes());_,files=E.verify_bundle(P/'candidate/bundle',artifact['manifestSha256'])
assert len(files)==80 and all((O/n).read_bytes()==raw for n,raw in files.items())
assert pin((P/'candidate/ido-0149-execution.zip').read_bytes())['sha256']==artifact['archiveSha256']
for f in sorted((P/'delivery').rglob('*')):
 if not f.is_file():continue
 assert not f.is_symlink()
 raw=f.read_bytes();assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',raw)
 out=D/f.relative_to(P/'delivery');out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(raw)
(D/'37-结果与接续.md').write_bytes(report)
(D/'reproduction/archive_results.py').write_bytes(Path(__file__).read_bytes())
(D/'final-candidate-verification.json').write_bytes(canonical(dict(sourceCommit=source,testInstrumentationCommit=head,files=80,sourceMatchesCurrentOps=True,
 manifestSha256=artifact['manifestSha256'],archiveSha256=artifact['archiveSha256'],wholePackageRehearsal=False,deploymentReady=False)))
# Keep raw text intact inside an audited ZIP when its original whitespace is
# unsuitable for a newly added Git text file. Never alter the original bytes.
raw_text={}
for f in sorted(D.rglob('*')):
 if not f.is_file() or f.suffix in ('.zip','.bin'):continue
 b=f.read_bytes()
 if b'\0' in b:continue
 try:s=b.decode('utf8')
 except UnicodeDecodeError:continue
 lines=s.splitlines()
 if (lines and not lines[-1].strip()) or any(line.endswith((' ','\t')) for line in lines):
  raw_text[f.relative_to(D).as_posix()]=b
if raw_text:
 with zipfile.ZipFile(D/'raw-text-evidence.zip','w',compression=zipfile.ZIP_DEFLATED) as z:
  for n,b in raw_text.items():z.writestr(n,b)
 with zipfile.ZipFile(D/'raw-text-evidence.zip') as z:
  assert set(z.namelist())==set(raw_text)
  for n,b in raw_text.items():assert z.read(n)==b
 (D/'raw-text-evidence-manifest.json').write_bytes(canonical({n:pin(b) for n,b in raw_text.items()}))
 for n,b in raw_text.items():
  f=D/n;assert f.resolve().is_relative_to(D.resolve()) and not f.is_symlink() and f.read_bytes()==b
  f.unlink()
progress=R/'deliverables/takeover-0149-20261114-v1/02-执行进度与下一步.md'
text=progress.read_text(encoding='utf8');start=text.index('## 当前接续：');end=text.index('## 历史记录：',start)
history=text[start:end].replace('## 当前接续：','## 历史记录：',1)
current=(P/'progress-section.md').read_text(encoding='utf8').rstrip()+'\n\n';assert current.startswith('## 当前接续：')
progress.write_text(text[:start]+current+history+text[end:],encoding='utf8',newline='\n')
lessons=R/'docs/handoff/经验教训与规则.md';text=lessons.read_text(encoding='utf8');addition=(P/'lessons-section.md').read_text(encoding='utf8')
assert addition.startswith('### 2026-11-17：单项认证变快') and addition.splitlines()[0] not in text
lessons.write_text(text.rstrip()+'\n\n'+addition.rstrip()+'\n',encoding='utf8',newline='\n')
inventory={f.relative_to(D).as_posix():pin(f.read_bytes()) for f in sorted(D.rglob('*')) if f.is_file()}
(D/'evidence-inventory.json').write_bytes(canonical(dict(sourceCommit=source,files=inventory)))
paths=[D.relative_to(R).as_posix(),progress.relative_to(R).as_posix(),lessons.relative_to(R).as_posix()]
git('add','--',*paths)
staged=[x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x]
assert len(staged)==len(inventory)+3 and all(x in paths[1:] or x.startswith(paths[0]+'/') for x in staged)
git('diff','--cached','--check')
message=P/'archive-message.txt';message.write_text('docs(release): preserve readonly-validation timeout and remaining work\n\nArchive the exact 80-file candidate, 143-test results, measured local chain\nfailure after verified migration, and independent cleanup evidence.\nRecord the 540 seconds of unpartitioned request cost and the five passing\ntest-only instrumentation checks, without claiming the new spans have\nmeasured a full run. Keep step 4 and all deployment gates incomplete.\n',encoding='utf8',newline='\n')
git('commit','-F',str(message));commit=git('rev-parse','HEAD').decode().strip()
assert not git('diff','--cached','--name-only')
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
for name,expected in inventory.items():assert pin((D/name).read_bytes())==expected
value=dict(commit=commit,sourceCommit=source,testInstrumentationCommit=head,evidenceFiles=len(inventory)+1,
 originalChangesPreserved=True,indexEmpty=True,candidateFilesVerified=80,rawTextArchiveMembers=len(raw_text),
 wholePackageRehearsal=False,deploymentReady=False)
(P/'archive-commit.json').write_bytes(canonical(value));print(json.dumps(value))
