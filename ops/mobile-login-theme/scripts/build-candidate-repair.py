"""Prepare a pinned installer-only repair command; never execute it remotely."""
import difflib
import hashlib
import io
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / '.tmp/login-theme-20260909/candidate-update'
ZIP_SHA = 'd5a06f2882abbc4a3cea96c8109c0cf4f27c313743b4ca2ad7eb5c5d72bab182'
MANIFEST_SHA = '203027acd897efa94a4c8c6b0019d733006a876f39900305ae7d9d1574246ddb'


def sha(data): return hashlib.sha256(data).hexdigest()


def build():
    archive_raw = (OUT / 'ido-login-theme-update-v1-34bcd.zip').read_bytes()
    assert sha(archive_raw) == ZIP_SHA
    with zipfile.ZipFile(io.BytesIO(archive_raw)) as archive:
        original = archive.read('install-login-theme.py')
        assert sha(archive.read('update-manifest.json')) == MANIFEST_SHA
    updated = (ROOT / 'ops/mobile-login-theme/scripts/install-candidate-update.py').read_bytes()
    assert updated.count(b'__CLOSURE_SHA256__') == 1
    updated = updated.replace(b'__CLOSURE_SHA256__', MANIFEST_SHA.encode()).replace(b'\r\n', b'\n')
    compile(updated, 'install-login-theme-r2.py', 'exec')
    before, after = original.decode().splitlines(keepends=True), updated.decode().splitlines(keepends=True)
    patches = [(i, j, after[a:b]) for tag, i, j, a, b in difflib.SequenceMatcher(a=before, b=after, autojunk=False).get_opcodes() if tag != 'equal']
    transformed = before[:]
    for i, j, replacement in reversed(patches): transformed[i:j] = replacement
    assert ''.join(transformed).encode() == updated
    patch_text = 'patches = [\n' + ''.join(' (' + str(i) + ',' + str(j) + ',[\n' + ''.join('  ' + repr(line) + ',\n' for line in lines) + ' ]),\n' for i, j, lines in patches) + ']\n'
    wrapper = '''sudo -n /usr/bin/python3 -I -B - <<'IDO_THEME_REPAIR_R2'
import hashlib,json,os,socket,stat,subprocess,sys
from pathlib import Path
code='REPAIR_TARGET_MISMATCH'
try:
 assert sys.platform=='linux' and socket.gethostname().split('.')[0]=='ido-staging-app-01' and os.geteuid()==0
 root=Path('/srv/ido-mobile-candidate-v1/login-theme-20260909-v1')
 code='REPAIR_DIRECTORY_UNSAFE'
 for p in (root,*root.parents):
  s=p.lstat();assert stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022
 def read(p):
  fd=os.open(p,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
  try:
   s=os.fstat(fd);assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and not s.st_mode&0o022 and 0<s.st_size<=65536
   with os.fdopen(fd,'rb',closefd=False) as f:data=f.read(65537)
   identity=lambda v:(v.st_dev,v.st_ino,v.st_uid,v.st_gid,v.st_mode,v.st_nlink,v.st_size,v.st_mtime_ns,v.st_ctime_ns)
   assert identity(s)==identity(os.fstat(fd))==identity(p.lstat()) and len(data)==s.st_size
   return data
  finally:os.close(fd)
 code='REPAIR_ORIGINAL_DIGEST_MISMATCH'
 raw=read(root/'install-login-theme.py')
 assert len(raw)==OLD_BYTES and hashlib.sha256(raw).hexdigest()=='OLD_SHA'
 assert hashlib.sha256(read(root/'update-manifest.json')).hexdigest()=='MANIFEST_SHA'
PATCH_BLOCK
 lines=raw.decode('utf-8').splitlines(keepends=True)
 for begin,end,replacement in reversed(patches):lines[begin:end]=replacement
 updated=''.join(lines).encode('utf-8')
 code='REPAIR_RESULT_DIGEST_MISMATCH'
 assert len(updated)==NEW_BYTES and hashlib.sha256(updated).hexdigest()=='NEW_SHA'
 compile(updated,'install-login-theme-r2.py','exec')
 target=root/'install-login-theme-r2.py'
 code='REPAIR_EXISTING_FILE_DIFFERS'
 if target.exists() or target.is_symlink():assert read(target)==updated
 else:
  code='REPAIR_WRITE_FAILED'
  fd=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o644)
  with os.fdopen(fd,'wb') as stream:stream.write(updated);stream.flush();os.fsync(stream.fileno())
  fd=os.open(root,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
  try:os.fsync(fd)
  finally:os.close(fd)
 assert read(target)==updated
 print(json.dumps({'status':'login-theme-installer-r2-verified','servicesChanged':False}),flush=True)
 env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C','LC_ALL':'C'}
 for action in ('--check','--activate'):
  code='REPAIR_CHECK_FAILED' if action=='--check' else 'REPAIR_ACTIVATION_STOPPED'
  result=subprocess.run(['/usr/bin/python3','-I','-B',str(target),action],stdin=subprocess.DEVNULL,env=env,timeout=3600)
  if result.returncode:raise SystemExit(result.returncode)
except Exception as error:
 print(json.dumps({'status':'login-theme-repair-stopped','code':code,'errorType':type(error).__name__,'stopHere':True}),flush=True)
 sys.exit(1)
IDO_THEME_REPAIR_R2
'''
    wrapper = wrapper.replace('OLD_BYTES', str(len(original))).replace('OLD_SHA', sha(original)).replace('MANIFEST_SHA', MANIFEST_SHA)
    wrapper = wrapper.replace('NEW_BYTES', str(len(updated))).replace('NEW_SHA', sha(updated)).replace('PATCH_BLOCK', '\n'.join(' ' + line for line in patch_text.splitlines()))
    program = wrapper.split('\n', 1)[1].rsplit('\nIDO_THEME_REPAIR_R2', 1)[0]
    compile(program, '04-fix-and-activate-r2.txt', 'exec')
    # The fixed target guard must stop before any read or subprocess on this workstation.
    assert "code='REPAIR_TARGET_MISMATCH'" in program
    assert max(map(len, wrapper.splitlines())) < 1024
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'install-login-theme-r2.py').write_bytes(updated)
    (OUT / '04-fix-and-activate-r2.txt').write_text(wrapper, encoding='utf-8', newline='\n')
    report = {'status': 'login-theme-installer-repair-prepared', 'originalInstallerSha256': sha(original),
              'updatedInstallerSha256': sha(updated), 'updatedInstallerBytes': len(updated),
              'commandBytes': len(wrapper.encode()), 'commandSha256': sha(wrapper.encode()),
              'patchCount': len(patches), 'v1ArchiveUnchanged': sha((OUT / 'ido-login-theme-update-v1-34bcd.zip').read_bytes()) == ZIP_SHA,
              'serverChanged': False, 'runtimeOrThemePayloadChanged': False}
    (OUT / 'repair-r2.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(report))


if __name__ == '__main__': build()
