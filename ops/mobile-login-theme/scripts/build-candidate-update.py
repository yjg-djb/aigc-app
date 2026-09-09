"""Derive the login-only runtime from the exact deployed public v3 archive."""
import copy
import hashlib
import io
import json
from pathlib import Path
import stat
import zipfile

ROOT = Path(__file__).resolve().parents[3]
ID = '34bcd68236c945dcaa6c181b1d505867'
VERSION = 'login-theme-20260909-v1'
BASE = '/srv/ido-mobile-candidate-v1'
DEST = BASE + '/' + VERSION
OLD_MANIFEST = '54e61802834d042f52932e908f7f0eb0b329f233b9515f96bed8c0cac48e122e'
OLD_ARCHIVE = 'fcbc2b15c764bb5e044e26d0105c84e78d9b6d366d30b4bc21a399fd64aaa585'
OUT = ROOT / '.tmp/login-theme-20260909/candidate-update'


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=True).encode('ascii')
def spec(raw): return {'bytes': len(raw), 'sha256': sha(raw)}


def replace_once(raw, old, new):
    old, new = old.encode(), new.encode()
    assert raw.count(old) == 1, old
    return raw.replace(old, new)


def build():
    raw = (ROOT / f'.tmp/mobile-device-candidate-v3-{ID}.zip').read_bytes()
    assert len(raw) == 1413390 and sha(raw) == OLD_ARCHIVE
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        manifest_raw = archive.read('public-manifest.json')
        assert sha(manifest_raw) == OLD_MANIFEST
        original = json.loads(manifest_raw)
        baseline = {}
        for name, expected in original['files'].items():
            if name.startswith(('runtime/', f'release/{ID}/')):
                data = archive.read(name)
                assert spec(data) == expected, name
                baseline[name] = data
    files = dict(baseline)
    template = json.loads(files['runtime/linux-runtime-template.json'])
    before = copy.deepcopy(template)
    old_pin = sha(canonical(template))
    theme_root = ROOT / 'ops/mobile-login-theme/ido-consumer/login'
    themes = {
        'theme.properties': 'ido-theme.properties',
        'login.ftl': 'ido-login.ftl',
        'messages/messages_zh_CN.properties': 'ido-messages-zh-CN.properties',
        'messages/messages_en.properties': 'ido-messages-en.properties',
        'resources/css/ido-login.css': 'ido-login.css',
        'resources/img/login-reference.png': 'ido-login-reference.png',
    }
    # Source names stay flat for the existing fd-held release verifier.
    for path, name in themes.items():
        data = (theme_root / path).read_bytes()
        files[f'release/{ID}/{name}'] = data
        template['launchers'].append({'name': name, **spec(data)})
        template['compose']['services']['identity']['volumes'].append({
            'bind': {'create_host_path': False}, 'read_only': True, 'type': 'bind',
            'source': f'{DEST}/release/{ID}/{name}',
            'target': '/opt/keycloak/themes/ido-consumer/login/' + path,
        })
    # This supported setting supplies the default only; no realm/account write.
    template['compose']['services']['identity']['environment']['KC_SPI_THEME__DEFAULT'] = 'ido-consumer'
    template['releaseDirectory'] = f'{DEST}/release/{ID}'
    for service in template['compose']['services'].values():
        for mount in service.get('volumes', []):
            if mount['type'] == 'bind' and mount['source'].startswith(BASE + '/release/'):
                mount['source'] = DEST + mount['source'][len(BASE):]
    files['runtime/linux-runtime-template.json'] = canonical(template)
    new_pin = sha(canonical(template))
    files['runtime/linux-runtime.py'] = replace_once(files['runtime/linux-runtime.py'], old_pin, new_pin)
    files['runtime/linux-release.py'] = replace_once(files['runtime/linux-release.py'],
        'ROOT_PARTS = ("srv", "ido-mobile-candidate-v1", "release")',
        f'ROOT_PARTS = ("srv", "ido-mobile-candidate-v1", "{VERSION}", "release")')
    # Only PUBLIC verified release bytes / Docker stdout grow for the supplied PNG.
    files['runtime/linux-release.py'] = replace_once(files['runtime/linux-release.py'], 'FILE_LIMIT = 32768', 'FILE_LIMIT = 2097152')
    files['runtime/linux-start.py'] = replace_once(files['runtime/linux-start.py'], 'ARCHIVE_LIMIT = 65536',
        'PUBLIC_FILE_LIMIT = 2097152\nARCHIVE_LIMIT = PUBLIC_FILE_LIMIT + 65536')
    files['runtime/linux-start.py'] = replace_once(files['runtime/linux-start.py'],
        '0 < member.size == expected["bytes"] <= FRAME_LIMIT', '0 < member.size == expected["bytes"] <= PUBLIC_FILE_LIMIT')
    files['runtime/linux-start.py'] = replace_once(files['runtime/linux-start.py'],
        'stream.read(FRAME_LIMIT + 1)', 'stream.read(PUBLIC_FILE_LIMIT + 1)')
    # Keep normal inspection output bounded to 1 MiB. Only an exact public PNG cp
    # has the larger allowance; all returned bytes are checked by linux-start.py.
    files['runtime/linux-docker.py'] = replace_once(files['runtime/linux-docker.py'],
        'end = time.monotonic() + timeout\n    with tempfile.TemporaryDirectory',
        'output_limit = LIMIT\n    if (len(args) == 4 and args[:2] == ["container", "cp"] and args[3] == "-"\n'
        '            and args[2].endswith(":/opt/keycloak/themes/ido-consumer/login/resources/img/login-reference.png")):\n'
        '        resource_id(args[2].split(":", 1)[0])\n        output_limit = 2162688\n'
        '    end = time.monotonic() + timeout\n    with tempfile.TemporaryDirectory')
    files['runtime/linux-docker.py'] = replace_once(files['runtime/linux-docker.py'],
        'min(4096, LIMIT + 1 - len(output))', 'min(4096, output_limit + 1 - len(output))')
    files['runtime/linux-docker.py'] = replace_once(files['runtime/linux-docker.py'],
        'len(output) <= LIMIT, "DOCKER_OUTPUT_LIMIT"', 'len(output) <= output_limit, "DOCKER_OUTPUT_LIMIT"')
    assert template['realm'] == before['realm']
    for name in baseline:
        if name.startswith('release/') or name in ('runtime/linux-credentials.py', 'runtime/linux-tls.py', 'runtime/linux-seal.py', 'runtime/linux-runner.py', 'runtime/linux-supervisor.py', 'runtime/linux-state.py'):
            assert files[name] == baseline[name], name
    closure = {
        'format': 'ido-login-theme-runtime-update-v1', 'executionId': ID, 'version': VERSION,
        'sourceManifestSha256': OLD_MANIFEST, 'sourceArchiveSha256': OLD_ARCHIVE,
        'oldTemplateSha256': old_pin, 'newTemplateSha256': new_pin,
        'base': BASE, 'destination': DEST, 'themeFileCount': len(themes),
        'baseline': {name: spec(data) for name, data in sorted(baseline.items())},
        'files': {name: spec(data) for name, data in sorted(files.items())},
        'changedRuntimeFiles': [name for name in sorted(baseline) if baseline[name] != files[name]],
        'realmChanged': False, 'accountChanged': False, 'credentialsChanged': False,
        'databaseVolumesChanged': False, 'nginxChanged': False,
    }
    closure_raw = canonical(closure)
    installer = (ROOT / 'ops/mobile-login-theme/scripts/install-candidate-update.py').read_bytes().replace(
        b'__CLOSURE_SHA256__', sha(closure_raw).encode())
    payload = {'update-manifest.json': closure_raw, 'install-login-theme.py': installer,
               'LICENSE-Keycloak.txt': (ROOT / 'ops/mobile-login-theme/LICENSE-Keycloak.txt').read_bytes(),
               'README.md': (ROOT / 'ops/mobile-login-theme/CANDIDATE-UPDATE.md').read_bytes(), **files}
    OUT.mkdir(parents=True, exist_ok=True)
    for name, data in payload.items():
        target = OUT / 'package' / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    zipped = io.BytesIO()
    with zipfile.ZipFile(zipped, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name, data in sorted(payload.items()):
            item = zipfile.ZipInfo(name, date_time=(2026, 9, 9, 0, 0, 0))
            item.create_system = 3
            item.external_attr = (stat.S_IFREG | 0o644) << 16
            item.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(item, data)
    package = zipped.getvalue()
    (OUT / 'ido-login-theme-update-v1-34bcd.zip').write_bytes(package)
    report = {'status': 'login-theme-runtime-package-built', **spec(package),
              'manifestSha256': sha(closure_raw), 'fileCount': len(payload),
              'changedRuntimeFiles': closure['changedRuntimeFiles'], 'serverChanged': False}
    (OUT / 'delivery.json').write_text(json.dumps(report, indent=2) + '\n')
    upload = '/home/ecs-user/ido-login-theme-upload-20260909-v1'
    command = '''(
set -e
python3 -I -B - <<'IDO_LOGIN_THEME_PACKAGE'
import hashlib,io,json,os,pwd,socket,stat,sys,zipfile
from pathlib import Path
assert sys.platform=='linux' and socket.gethostname().split('.')[0]=='ido-staging-app-01' and pwd.getpwuid(os.geteuid()).pw_name=='ecs-user'
root=Path('UPLOAD')
assert root.resolve()==root and root.lstat().st_uid==os.geteuid() and stat.S_ISDIR(root.lstat().st_mode)
assert stat.S_IMODE(root.lstat().st_mode) in (0o700,0o750,0o755,0o775)
root.chmod(0o700)
fd=os.open(root/'ido-login-theme-update-v1-34bcd.zip',os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
with os.fdopen(fd,'rb') as stream:
 s=os.fstat(stream.fileno());assert stat.S_ISREG(s.st_mode) and s.st_nlink==1 and s.st_uid==os.geteuid() and s.st_size==ZIP_BYTES
 raw=stream.read(ZIP_BYTES+1)
assert len(raw)==ZIP_BYTES and hashlib.sha256(raw).hexdigest()=='ZIP_SHA'
expected=EXPECTED_NAMES
with zipfile.ZipFile(io.BytesIO(raw)) as archive:
 assert archive.namelist()==expected and all(stat.S_ISREG(item.external_attr>>16) and 0<item.file_size<=3145728 for item in archive.infolist())
 values={name:archive.read(name) for name in expected}
stage=root/'package'
for path in [stage,stage/'runtime',stage/'release',stage/'release'/'IDENTIFIER']:
 if not path.exists():path.mkdir(mode=0o700)
 s=path.lstat();assert path.resolve()==path and stat.S_ISDIR(s.st_mode) and s.st_uid==os.geteuid() and stat.S_IMODE(s.st_mode)==0o700
for name,data in values.items():
 path=stage/name
 if path.exists() or path.is_symlink():
  s=path.lstat();assert stat.S_ISREG(s.st_mode) and s.st_uid==os.geteuid() and s.st_nlink==1 and stat.S_IMODE(s.st_mode)==0o600 and path.read_bytes()==data
 else:
  fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
  with os.fdopen(fd,'wb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
print(json.dumps({'status':'login-theme-update-package-verified','fileCount':len(values),'servicesChanged':False}))
IDO_LOGIN_THEME_PACKAGE
sudo -n /usr/bin/python3 -I -B UPLOAD/package/install-login-theme.py --check
sudo -n /usr/bin/python3 -I -B UPLOAD/package/install-login-theme.py --install
)
'''.replace('UPLOAD', upload).replace('ZIP_BYTES', str(len(package))).replace('ZIP_SHA', sha(package)).replace('EXPECTED_NAMES', repr(sorted(payload))).replace('IDENTIFIER', ID)
    (OUT / '01-verify-and-install.txt').write_text(command, encoding='utf-8', newline='\n')
    (OUT / '00-create-upload-directory.txt').write_text(
        "test \"$(hostname -s)\" = ido-staging-app-01 && test \"$(id -un)\" = ecs-user && mkdir -m 700 -p " + upload + "\n", encoding='utf-8', newline='\n')
    print(json.dumps(report))


if __name__ == '__main__': build()
