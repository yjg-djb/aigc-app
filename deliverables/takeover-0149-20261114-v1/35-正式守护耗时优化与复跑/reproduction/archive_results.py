"""Archive only terminal, cleaned rehearsal results; preserve unrelated changes."""
import hashlib,json,re,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
O=R/'ops/launch-release-20261112'
D=R/'deliverables/takeover-0149-20261114-v1/35-正式守护耗时优化与复跑'
source_commit='255579b18bbbbd8bce469886fd04563ff507772e'
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def pin(data):return dict(bytes=len(data),sha256=hashlib.sha256(data).hexdigest())
original=(P.parent/'0149-formal-owner-20261116-v1/original-status.bin').read_bytes()
assert git('rev-parse','HEAD').decode().strip()==source_commit
assert not git('diff','--cached','--name-only')
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
assert not D.exists()
result=json.loads((P/'delivery/result.json').read_bytes())
for name in ('profile','startup-failure','optimized'):
 assert result[name]['cleanupConfirmed'] and result[name]['sourcePinsStable'] and result[name]['temporaryRecipientRemoved']
assert result['optimized']['status']=='failed'
assert result['optimized']['rootOutcome']['channelError']=='MAINTENANCE_WINDOW_EXPIRED'
records=json.loads((P/'delivery/optimized/maintenance-records.json').read_bytes())
migrations=[v['value'] for n,v in records.items() if n.startswith('launch0149-migration-') and n.endswith('/verified.json')]
assert len(migrations)==1 and migrations[0]['status']=='migration-applied-and-readback-verified'
assert migrations[0]['readback']['ledgerRows']==137 and migrations[0]['policyPublished'] is False
assert json.loads((P/'delivery/optimized/recovery-stages.json').read_bytes())['accepted'] is True
assert json.loads((P/'latest-observation.json').read_bytes())==[]
report=(P/'final-report.md').read_bytes()
assert b'<!--' not in report and b'wholePackageRehearsal=false' in report
sys.path.insert(0,str(P/'candidate-v2/bundle'));import execution_bundle as E
artifact=json.loads((P/'candidate-v2/artifact.json').read_bytes())
_,files=E.verify_bundle(P/'candidate-v2/bundle',artifact['manifestSha256'])
assert all((O/name).read_bytes()==raw for name,raw in files.items())
assert len(files)==80
assert pin((P/'candidate-v2/ido-0149-execution.zip').read_bytes())['sha256']==artifact['archiveSha256']
for f in sorted((P/'delivery').rglob('*')):
 if not f.is_file():continue
 assert not f.is_symlink()
 data=f.read_bytes()
 assert not re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----',data)
 out=D/f.relative_to(P/'delivery');out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(data)
(D/'35-结果与接续.md').write_bytes(report)
for name in ('collect_evidence.py','archive_results.py'):
 (D/'reproduction'/name).write_bytes((P/name).read_bytes())
(D/'final-candidate-verification.json').write_bytes(canonical(dict(sourceCommit=source_commit,files=80,
 manifestSha256=artifact['manifestSha256'],archiveSha256=artifact['archiveSha256'],
 unchangedBusinessSource=True,sourceMatchesCurrentOps=True,wholePackageRehearsal=False,deploymentReady=False)))
progress=R/'deliverables/takeover-0149-20261114-v1/02-执行进度与下一步.md'
text=progress.read_text(encoding='utf8')
start=text.index('## 当前接续：');end=text.index('## 历史记录：',start)
history=text[start:end].replace('## 当前接续：','## 历史记录：',1)
current=(P/'progress-section.md').read_text(encoding='utf8').rstrip()+'\n\n'
assert current.startswith('## 当前接续：')
progress.write_text(text[:start]+current+history+text[end:],encoding='utf8',newline='\n')
lessons=R/'docs/handoff/经验教训与规则.md'
addition=(P/'lessons-section.md').read_text(encoding='utf8')
assert '2026-11-17：正式守护耗时优化的兼容边界' in addition
text=lessons.read_text(encoding='utf8')
assert addition.splitlines()[0] not in text
lessons.write_text(text.rstrip()+'\n\n'+addition.rstrip()+'\n',encoding='utf8',newline='\n')
inventory={p.relative_to(D).as_posix():pin(p.read_bytes()) for p in sorted(D.rglob('*')) if p.is_file()}
(D/'evidence-inventory.json').write_bytes(canonical(dict(files=inventory,sourceCommit=source_commit)))
paths=[D.relative_to(R).as_posix(),progress.relative_to(R).as_posix(),lessons.relative_to(R).as_posix()]
git('add','--',*paths)
staged=[p.decode() for p in git('diff','--cached','--name-only','-z').split(b'\0') if p]
assert len(staged)==len(inventory)+3
assert all(p in paths[1:] or p.startswith(paths[0]+'/') for p in staged)
git('diff','--cached','--check')
git('commit','-F',str(P/'archive-message.txt'))
commit=git('rev-parse','HEAD').decode().strip()
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set(original.split(b'\0'))
assert not git('diff','--cached','--name-only')
for name,expected in inventory.items():assert pin((D/name).read_bytes())==expected
value=dict(commit=commit,sourceCommit=source_commit,evidenceFiles=len(inventory)+1,originalChangesPreserved=True,
 indexEmpty=True,candidateFilesVerified=80,wholePackageRehearsal=False,deploymentReady=False)
(P/'archive-commit.json').write_bytes(canonical(value));print(json.dumps(value))
