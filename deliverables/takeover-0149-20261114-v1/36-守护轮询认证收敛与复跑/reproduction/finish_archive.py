"""Preserve raw diff whitespace inside an archive, then finish the exact staged commit."""
import hashlib,json,subprocess,zipfile
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
D=R/'deliverables/takeover-0149-20261114-v1/36-守护轮询认证收敛与复跑'
source='7ee13162778feed56ce885a11301862d03134a80'
def git(*args):return subprocess.check_output(['git','-C',str(R),*args])
def canonical(x):return json.dumps(x,sort_keys=True,separators=(',',':')).encode()
def pin(b):return dict(bytes=len(b),sha256=hashlib.sha256(b).hexdigest())
assert git('rev-parse','HEAD').decode().strip()==source
index=json.loads((D/'evidence-inventory.json').read_bytes())['files']
paths=[D.relative_to(R).as_posix(),'deliverables/takeover-0149-20261114-v1/02-执行进度与下一步.md','docs/handoff/经验教训与规则.md']
staged=[x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x]
assert all(x in paths[1:] or x.startswith(paths[0]+'/') for x in staged)
names=['checks/production-diff.patch','checks/production-diff-v2.patch','checks/production-diff-v3.patch',
 'prior-v2/checks/production-diff.patch','prior-v2/checks/production-diff-v2.patch',
 'reproduction/observe.py','prior-v2/reproduction/observe.py']
raw={n:(D/n).read_bytes() for n in names}
for n,b in raw.items():assert pin(b)==index[n]
archive=D/'raw-text-evidence.zip';assert not archive.exists()
with zipfile.ZipFile(archive,'x',compression=zipfile.ZIP_DEFLATED) as z:
 for n,b in raw.items():
  info=zipfile.ZipInfo(n,date_time=(2026,11,17,0,0,0));info.compress_type=zipfile.ZIP_DEFLATED;z.writestr(info,b)
with zipfile.ZipFile(archive) as z:
 assert set(z.namelist())==set(names) and all(z.read(n)==b for n,b in raw.items())
for n in names:
 file=(D/n).resolve();assert file.is_relative_to(D.resolve()) and file.is_file() and not file.is_symlink()
 file.unlink() # Only these seven verified, newly generated evidence copies.
(D/'raw-text-evidence.json').write_bytes(canonical(dict(archive=archive.name,sha256=pin(archive.read_bytes())['sha256'],files={n:pin(b) for n,b in raw.items()},reason='Unified-diff context spaces and original observer EOF preserved byte-for-byte; production whitespace checks unchanged.')))
note='\n原始 diff 的空白上下文及观察脚本末尾空行按原字节保存在 `raw-text-evidence.zip`，对应摘要见 `raw-text-evidence.json`；没有改写原证据或关闭空白检查。\n'
report=D/'36-结果与接续.md';report.write_text(report.read_text(encoding='utf8').rstrip()+'\n'+note,encoding='utf8',newline='\n')
(D/'reproduction/finish_archive.py').write_bytes(Path(__file__).read_bytes())
inventory={f.relative_to(D).as_posix():pin(f.read_bytes()) for f in sorted(D.rglob('*')) if f.is_file() and f.name!='evidence-inventory.json'}
(D/'evidence-inventory.json').write_bytes(canonical(dict(sourceCommit=source,files=inventory)))
git('add','--',*paths)
staged=[x.decode() for x in git('diff','--cached','--name-only','-z').split(b'\0') if x]
assert len(staged)==len(inventory)+3 and all(x in paths[1:] or x.startswith(paths[0]+'/') for x in staged)
git('diff','--cached','--check');git('commit','-F',str(P/'archive-message.txt'))
commit=git('rev-parse','HEAD').decode().strip()
assert not git('diff','--cached','--name-only')
assert set(git('status','--porcelain=v1','-z').split(b'\0'))==set((P/'original-status.bin').read_bytes().split(b'\0'))
for n,value in inventory.items():assert pin((D/n).read_bytes())==value
value=dict(commit=commit,sourceCommit=source,evidenceFiles=len(inventory)+1,originalChangesPreserved=True,indexEmpty=True,
 candidateFilesVerified=80,wholePackageRehearsal=False,deploymentReady=False,rawTextEvidenceVerified=True)
(P/'archive-commit.json').write_bytes(canonical(value));print(json.dumps(value))
