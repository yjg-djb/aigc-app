"""Derive a new public login runtime from pinned v1 files without another upload."""
import copy
import difflib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[3]
INPUT = ROOT / '.tmp/login-theme-20260909/candidate-update'
OUT = ROOT / '.tmp/login-theme-20260909/candidate-update-v2'
ID = '34bcd68236c945dcaa6c181b1d505867'
OLD_VERSION, VERSION = 'login-theme-20260909-v1', 'login-theme-20260909-v2'
ZIP_SHA = 'd5a06f2882abbc4a3cea96c8109c0cf4f27c313743b4ca2ad7eb5c5d72bab182'
OLD_MANIFEST_SHA = '203027acd897efa94a4c8c6b0019d733006a876f39900305ae7d9d1574246ddb'
R2_SHA = '9779fb0f339a7479f3935d3948a5c5f746804df49e93ccb967c3f63d360ffc2a'


def sha(data): return hashlib.sha256(data).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('ascii')
def spec(data): return {'bytes': len(data), 'sha256': sha(data)}


def once(data, old, new):
    assert data.count(old) == 1
    return data.replace(old, new)


def derive_files(files, manifest, derive_edge):
    result = dict(files)
    name = f'release/{ID}/remote-edge.mjs'
    result[name] = derive_edge(files[name])
    template_name = 'runtime/linux-runtime-template.json'
    template = json.loads(files[template_name])
    old = copy.deepcopy(template)
    original_path = '/srv/ido-mobile-candidate-v1/' + OLD_VERSION
    new_path = '/srv/ido-mobile-candidate-v1/' + VERSION
    assert template['releaseDirectory'] == original_path + '/release/' + ID
    template['releaseDirectory'] = new_path + '/release/' + ID
    for service in template['compose']['services'].values():
        for mount in service.get('volumes', []):
            if mount['type'] == 'bind':
                assert mount['source'].startswith(original_path + '/release/' + ID + '/')
                mount['source'] = new_path + mount['source'][len(original_path):]
    matched = [entry for entry in template['launchers'] if entry['name'] == 'remote-edge.mjs']
    assert len(matched) == 1
    matched[0].update(spec(result[name]))
    result[template_name] = canonical(template)
    new_pin = sha(result[template_name])
    result['runtime/linux-runtime.py'] = once(files['runtime/linux-runtime.py'], manifest['newTemplateSha256'].encode(), new_pin.encode())
    result['runtime/linux-release.py'] = once(files['runtime/linux-release.py'], OLD_VERSION.encode(), VERSION.encode())
    for field in ('realm', 'credentials', 'volumes', 'networks', 'target', 'lifecycle'):
        assert template[field] == old[field], field
    return result, new_pin


def closure(original, files, new_pin):
    result = copy.deepcopy(original)
    result.update({'version': VERSION, 'destination': '/srv/ido-mobile-candidate-v1/' + VERSION,
                   'newTemplateSha256': new_pin, 'files': {name: spec(raw) for name, raw in sorted(files.items())}})
    result['changedRuntimeFiles'] = [name for name, expected in sorted(result['baseline'].items()) if name.startswith('runtime/') and spec(files[name]) != expected]
    result['changedReleaseFiles'] = [name for name, expected in sorted(result['baseline'].items()) if name.startswith('release/') and spec(files[name]) != expected]
    return result


def derive_installer(r2, manifest_sha):
    result = once(once(r2, OLD_VERSION.encode(), VERSION.encode()), OLD_MANIFEST_SHA.encode(), manifest_sha.encode())
    replacements = (
        ("require(response.status == 200 and len(raw) <= maximum, 'UPDATE_LOGIN_HTTP_FAILED')",
         "require(response.status == 200, 'UPDATE_LOGIN_HTTP_STATUS_' + str(response.status))\n        require(len(raw) <= maximum, 'UPDATE_LOGIN_RESPONSE_LIMIT')"),
        ("json.loads(get_local(PREFIX + '/realms/' + REALM + '/.well-known/openid-configuration', 65536))",
         "json.loads(in_stage('login-discovery', get_local, PREFIX + '/realms/' + REALM + '/.well-known/openid-configuration', 65536))"),
        ("text = get_local(PREFIX + '/realms/' + REALM + '/protocol/openid-connect/auth?' + query, 262144).decode('utf-8')",
         "text = in_stage('login-form', get_local, PREFIX + '/realms/' + REALM + '/protocol/openid-connect/auth?' + query, 262144).decode('utf-8')"),
        ("raw = get_local(path)\n        expected = manifest['files']",
         "raw = in_stage('login-' + name, get_local, path)\n        expected = manifest['files']"),
    )
    for old, new in replacements: result = once(result, old.encode(), new.encode())
    return result


def build():
    archive_raw = (INPUT / 'ido-login-theme-update-v1-34bcd.zip').read_bytes()
    assert sha(archive_raw) == ZIP_SHA
    with zipfile.ZipFile(io.BytesIO(archive_raw)) as archive:
        original_raw = archive.read('update-manifest.json')
        assert sha(original_raw) == OLD_MANIFEST_SHA
        original = json.loads(original_raw)
        files = {name: archive.read(name) for name in original['files']}
    assert all(spec(raw) == original['files'][name] for name, raw in files.items())
    r2 = (INPUT / 'install-login-theme-r2.py').read_bytes()
    assert sha(r2) == R2_SHA
    loader = importlib.util.spec_from_file_location('edge_repair', Path(__file__).with_name('repair-edge-response.py'))
    module = importlib.util.module_from_spec(loader); loader.loader.exec_module(module)
    updated, pin = derive_files(files, original, module.derive)
    manifest = closure(original, updated, pin)
    manifest_raw = canonical(manifest)
    installer = derive_installer(r2, sha(manifest_raw))
    compile(installer, 'install-login-theme.py', 'exec')
    before = files[f'release/{ID}/remote-edge.mjs'].decode().splitlines(keepends=True)
    after = updated[f'release/{ID}/remote-edge.mjs'].decode().splitlines(keepends=True)
    patches = [(i, j, after[a:b]) for tag, i, j, a, b in difflib.SequenceMatcher(a=before, b=after, autojunk=False).get_opcodes() if tag != 'equal']
    patch_text = 'edge_patches = [\n' + ''.join(' (' + str(i) + ',' + str(j) + ',[\n' + ''.join('  ' + repr(line) + ',\n' for line in lines) + ' ]),\n' for i, j, lines in patches) + ']\n'
    # These local helpers use only public bytes and have no I/O. Include the exact
    # same derivation in the user command, then bind every result to a fixed digest.
    import inspect
    functions = '\n'.join(inspect.getsource(f) for f in (sha, canonical, spec, once, derive_files, closure, derive_installer))
    functions += '''\ndef derive_edge(raw):
 lines=raw.decode('utf-8').splitlines(keepends=True)
 for a,b,replacement in reversed(edge_patches):lines[a:b]=replacement
 return ''.join(lines).encode('utf-8')
'''
    program = '''sudo -n /usr/bin/python3 -I -B - <<'IDO_THEME_V2'
import copy,hashlib,json,os,socket,stat,subprocess,sys
from pathlib import Path
ID='IDENTIFIER'
OLD_VERSION,VERSION='login-theme-20260909-v1','login-theme-20260909-v2'
OLD_MANIFEST_SHA='ORIGINAL_MANIFEST'
R2_SHA='ORIGINAL_R2'
FUNCTIONS
PATCHES
code='THEME_V2_TARGET_MISMATCH'
try:
 assert sys.platform=='linux' and socket.gethostname().split('.')[0]=='ido-staging-app-01' and os.geteuid()==0
 base=Path('/srv/ido-mobile-candidate-v1')
 source=base/OLD_VERSION
 destination=base/VERSION
 def directory(path):
  for p in (path,*path.parents):
   s=p.lstat();assert stat.S_ISDIR(s.st_mode) and s.st_uid==0 and not s.st_mode&0o022
 def read(path):
  directory(path.parent)
  fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)
  try:
   s=os.fstat(fd);assert stat.S_ISREG(s.st_mode) and s.st_uid==0 and s.st_nlink==1 and not s.st_mode&0o022 and 0<s.st_size<=3145728
   with os.fdopen(fd,'rb',closefd=False) as f:raw=f.read(3145729)
   ident=lambda x:(x.st_dev,x.st_ino,x.st_uid,x.st_gid,x.st_mode,x.st_nlink,x.st_size,x.st_mtime_ns,x.st_ctime_ns)
   assert ident(s)==ident(os.fstat(fd))==ident(path.lstat()) and len(raw)==s.st_size
   return raw
  finally:os.close(fd)
 code='THEME_V2_SOURCE_MISMATCH'
 original_raw=read(source/'update-manifest.json');assert sha(original_raw)==OLD_MANIFEST_SHA
 original=json.loads(original_raw)
 assert original['executionId']==ID and original['version']==OLD_VERSION
 files={name:read(source/name) for name in original['files']}
 assert all(spec(raw)==original['files'][name] for name,raw in files.items())
 r2=read(source/'install-login-theme-r2.py');assert sha(r2)==R2_SHA
 updated,pin=derive_files(files,original,derive_edge)
 manifest=closure(original,updated,pin)
 manifest_raw=canonical(manifest)
 code='THEME_V2_DERIVATION_MISMATCH'
 assert sha(manifest_raw)=='EXPECTED_MANIFEST'
 installer=derive_installer(r2,sha(manifest_raw))
 assert sha(installer)=='EXPECTED_INSTALLER'
 compile(installer,'install-login-theme.py','exec')
 updated.update({'update-manifest.json':manifest_raw,'install-login-theme.py':installer})
 code='THEME_V2_PUBLIC_INSTALLATION_FAILED'
 os.umask(0o022)
 for path in (destination,destination/'runtime',destination/'release',destination/'release'/ID):
  directory(path.parent)
  if not path.exists():path.mkdir(mode=0o755)
  directory(path)
  assert stat.S_IMODE(path.lstat().st_mode)==0o755
 for name,raw in updated.items():
  path=destination/name
  if path.exists() or path.is_symlink():assert read(path)==raw
  else:
   fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o644)
   with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
  assert read(path)==raw
  assert stat.S_IMODE(path.lstat().st_mode)==0o644
 for path in (destination/'release'/ID,destination/'release',destination/'runtime',destination,base):
  fd=os.open(path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
  try:os.fsync(fd)
  finally:os.close(fd)
 print(json.dumps({'status':'login-theme-v2-public-files-verified','fileCount':len(updated),'servicesChanged':False}),flush=True)
 env={'PATH':'/usr/sbin:/usr/bin:/sbin:/bin','LANG':'C','LC_ALL':'C'}
 for action in ('--check','--activate'):
  result=subprocess.run(['/usr/bin/python3','-I','-B',str(destination/'install-login-theme.py'),action],stdin=subprocess.DEVNULL,env=env,timeout=3600)
  if result.returncode:raise SystemExit(result.returncode)
except Exception as error:
 print(json.dumps({'status':'login-theme-v2-stopped','code':code,'errorType':type(error).__name__,'stopHere':True}),flush=True)
 sys.exit(1)
IDO_THEME_V2
'''
    program = program.replace('IDENTIFIER', ID).replace('ORIGINAL_MANIFEST', OLD_MANIFEST_SHA).replace('ORIGINAL_R2', R2_SHA)
    program = program.replace('FUNCTIONS', functions).replace('PATCHES', patch_text)
    program = program.replace('EXPECTED_MANIFEST', sha(manifest_raw)).replace('EXPECTED_INSTALLER', sha(installer))
    compile(program.split('\n', 1)[1].rsplit('\nIDO_THEME_V2', 1)[0], '05-install-and-activate-v2.txt', 'exec')
    assert max(map(len, program.splitlines())) < 1024
    for name, raw in {**updated, 'update-manifest.json': manifest_raw, 'install-login-theme.py': installer}.items():
        path = OUT / 'package' / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_bytes(raw)
    (OUT / '05-install-and-activate-v2.txt').write_text(program, encoding='utf-8', newline='\n')
    receipt = {'status': 'login-theme-v2-command-prepared', 'manifestSha256': sha(manifest_raw), 'installerSha256': sha(installer),
               'newTemplateSha256': pin, 'commandBytes': len(program.encode()), 'commandSha256': sha(program.encode()),
               'sourceArchiveUnchanged': sha((INPUT / 'ido-login-theme-update-v1-34bcd.zip').read_bytes()) == ZIP_SHA,
               'changedFromV1': [name for name in sorted(files) if files[name] != updated[name]],
               'publicPngBytes': len(updated[f'release/{ID}/ido-login-reference.png']),
               'serverChanged': False, 'accountsOrCredentialsChanged': False}
    (OUT / 'delivery.json').write_text(json.dumps(receipt, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(receipt))


if __name__ == '__main__': build()
