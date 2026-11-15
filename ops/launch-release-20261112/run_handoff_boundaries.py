import argparse,base64,hashlib,json,subprocess,uuid
from pathlib import Path
p=Path(__file__).parent
parser=argparse.ArgumentParser();parser.add_argument('--artifacts',type=Path,required=True);args=parser.parse_args()
artifacts=args.artifacts.resolve(strict=True);assert '.tmp' in artifacts.parts
names=('maintenance_journal.py','deployment_lease.py','root_template_handoff.py','stopped-template-handoff.py','test_maintenance_journal.py','test_root_handoff_boundaries.py')
raw={n:(p/n).read_bytes() for n in names}
data=dict(root='/run/ido-handoff-boundaries-'+uuid.uuid4().hex,files={n:base64.b64encode(b).decode() for n,b in raw.items()})
script='P='+repr(data)+'''\nimport base64,os,pathlib,subprocess,sys
root=pathlib.Path(P['root']);assert root.parent==pathlib.Path('/run') and not root.exists();root.mkdir(mode=0o700)
try:
 for n,s in P['files'].items():(root/n).write_bytes(base64.b64decode(s))
 result=subprocess.run(['/usr/bin/python3','-B',str(root/'test_root_handoff_boundaries.py')],capture_output=True)
 sys.stdout.buffer.write(result.stdout);sys.stderr.buffer.write(result.stderr)
finally:
 assert set(x.name for x in root.iterdir())==set(P['files'])
 for n,s in P['files'].items():
  f=root/n;assert f.read_bytes()==base64.b64decode(s) and not f.is_symlink();f.unlink()
 root.rmdir()
raise SystemExit(result.returncode)
'''
out=artifacts/('handoff-boundaries-'+uuid.uuid4().hex);out.mkdir()
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=90)
(out/'stdout.bin').write_bytes(r.stdout);(out/'stderr.bin').write_bytes(r.stderr)
assert all((p/n).read_bytes()==b for n,b in raw.items())
proof=dict(exitCode=r.returncode,sourcePins={n:hashlib.sha256(b).hexdigest() for n,b in raw.items()},stdoutSha256=hashlib.sha256(r.stdout).hexdigest(),stderrSha256=hashlib.sha256(r.stderr).hexdigest())
(out/'proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
print(r.stderr.decode(errors='replace')[-600:]);print(out);assert r.returncode==0
