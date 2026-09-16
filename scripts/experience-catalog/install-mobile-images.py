"""Add verified mobile derivatives to the existing fixed staging static include."""
import hashlib, json, os, re, socket, subprocess, zipfile
from pathlib import Path

ARCHIVE_SHA = 'REPLACE_WITH_REVIEWED_ARCHIVE_SHA'
PACKAGE = Path('/var/tmp/ido-experience-mobile-images-20260916-v1.zip')
ROOT = Path('/srv/ido-mobile-candidate-v1/static/experience-catalog-v1')
CONF = Path('/etc/nginx/ido-mobile-candidate/experience-20260916-v1.conf')
BACKUP = Path('/var/backups/ido-experience-mobile-images-20260916-v1')
sha = lambda value: hashlib.sha256(value).hexdigest()

def write(path, data, mode=0o644):
    with os.fdopen(os.open(path, os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW, mode),'wb') as target:
        target.write(data); target.flush(); os.fsync(target.fileno())

if __name__ == '__main__':
    assert socket.gethostname().split('.')[0]=='ido-staging-app-01' and os.geteuid()==0
    assert PACKAGE.is_file() and not PACKAGE.is_symlink() and sha(PACKAGE.read_bytes())==ARCHIVE_SHA
    assert ROOT.resolve()==ROOT and CONF.resolve()==CONF and not BACKUP.exists()
    before=CONF.read_bytes()
    assert b'.mobile-v1.jpg' not in before
    with zipfile.ZipFile(PACKAGE) as archive:
        manifest=json.loads(archive.read('mobile-images-manifest.json'))
        assert len(manifest['files'])==30 and manifest['version']=='experience-mobile-images-20260916-v1'
        assert set(archive.namelist())=={'mobile-images-manifest.json'}|{item['name'] for item in manifest['files']}
        payload={}
        for item in manifest['files']:
            assert re.fullmatch(r'(tshirt|pants|ski|ring|necklace|bracelet)-0[1-5]\.mobile-v1\.jpg',item['name'])
            data=archive.read(item['name'])
            assert data[:3]==b'\xff\xd8\xff' and len(data)==item['bytes'] and sha(data)==item['sha256']
            assert sha((ROOT/item['source']).read_bytes())==item['sourceSha256']
            assert not (ROOT/item['name']).exists()
            payload[item['name']]=data
    subprocess.run(['/usr/sbin/nginx','-t'],check=True,capture_output=True)
    BACKUP.mkdir(mode=0o700); write(BACKUP/'before.conf',before,0o600)
    extra=''
    for name,data in sorted(payload.items()):
        write(ROOT/name,data)
        extra += ('\nlocation = /mobile-candidate/static/experience-catalog-v1/'+name+' {\n'
          '    alias '+str(ROOT/name)+';\n    disable_symlinks on;\n    types { }\n    default_type image/jpeg;\n'
          '    add_header X-Content-Type-Options nosniff always;\n    add_header Cache-Control "public, max-age=31536000, immutable" always;\n'
          '    limit_except GET { deny all; }\n}\n')
    after=before+extra.encode(); temporary=CONF.with_suffix('.mobile-images.tmp')
    write(temporary,after); assert CONF.read_bytes()==before; os.replace(temporary,CONF)
    try: subprocess.run(['/usr/sbin/nginx','-t'],check=True,capture_output=True)
    except BaseException:
        write(temporary,before); os.replace(temporary,CONF); raise
    subprocess.run(['/usr/bin/systemctl','reload','nginx.service'],check=True,capture_output=True)
    receipt={'files':len(payload),'bytes':sum(map(len,payload.values())),'originalsPreserved':True,'configBeforeSha256':sha(before),'configAfterSha256':sha(after),'archiveSha256':ARCHIVE_SHA}
    write(BACKUP/'receipt.json',json.dumps(receipt).encode(),0o600)
    print(json.dumps(receipt))
