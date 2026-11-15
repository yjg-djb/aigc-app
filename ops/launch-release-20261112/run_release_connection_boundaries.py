import base64,hashlib,json,subprocess,sys,uuid
from pathlib import Path
stage=Path(sys.argv[1]).resolve();here=Path(__file__).parent
artifacts=Path(sys.argv[2]).resolve(strict=True)
assert '.tmp' in artifacts.parts
names=('root_runtime_control.py','release_activation.py','maintenance_backup.py','deployment_lease.py','staged-protocol.py','staged_service_entry.py',
       'owner_release_fixture.py','owner_start_fixture.py','resource_fixture.py','runtime_guardian.py','runtime_guardian_entry.py')
sources={n:stage/n for n in names};sources['test_release_connection_boundaries.py']=here/'test_release_connection_boundaries.py'
raw={n:p.read_bytes() for n,p in sources.items()};identifier=uuid.uuid4().hex
payload={n:base64.b64encode(b).decode() for n,b in raw.items()}
script='FILES='+repr(payload)+'\nIDENTIFIER='+repr(identifier)+'''
import base64,os,pathlib,subprocess,sys
root=pathlib.Path('/run')/('ido-release-boundaries-'+IDENTIFIER);root.mkdir(mode=0o700)
try:
 for n,data in FILES.items():(root/n).write_bytes(base64.b64decode(data))
 r=subprocess.run(['/usr/bin/python3','-B','-m','unittest','-v','test_release_connection_boundaries'],cwd=root,capture_output=True)
 sys.stdout.buffer.write(r.stdout);sys.stderr.buffer.write(r.stderr)
finally:
 assert set(p.name for p in root.iterdir())==set(FILES)
 for n,data in FILES.items():
  p=root/n;assert p.read_bytes()==base64.b64decode(data) and p.is_file() and not p.is_symlink();p.unlink()
 root.rmdir()
raise SystemExit(r.returncode)
'''
out=artifacts/('release-boundaries-'+identifier);out.mkdir()
r=subprocess.run(['wsl','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=60)
for name,data in (('stdout.bin',r.stdout),('stderr.bin',r.stderr)):(out/name).write_bytes(data)
stable=all(sources[n].read_bytes()==b for n,b in raw.items())
proof=dict(exitCode=r.returncode,sourceStable=stable,sourcePins={n:hashlib.sha256(b).hexdigest() for n,b in raw.items()})
(out/'proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
print(json.dumps(dict(evidence=str(out),**proof)));print(r.stderr.decode(errors='replace')[-1400:])
assert r.returncode==0 and stable
