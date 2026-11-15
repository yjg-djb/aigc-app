import argparse,base64,hashlib,json,subprocess,uuid
from pathlib import Path
parser=argparse.ArgumentParser();parser.add_argument('--module-directory',type=Path,required=True);parser.add_argument('--artifacts',type=Path,required=True);args=parser.parse_args()
p=Path(__file__).parent;names=('deployment_lease.py','maintenance_journal.py','host_unit_control.py','cooperative_unit_control.py')
sources={n:args.module_directory/n for n in names};sources.update({n:p/n for n in ('owner_unit_start.py','test_owner_start_units.py')})
raw={n:f.read_bytes() for n,f in sources.items()}
data=dict(root='/run/ido-owner-unit-sources-'+uuid.uuid4().hex,files={n:base64.b64encode(b).decode() for n,b in raw.items()})
script='P='+repr(data)+'''\nimport base64,os,pathlib,subprocess,sys
root=pathlib.Path(P['root']);assert root.parent==pathlib.Path('/run') and not root.exists();root.mkdir(mode=0o700)
try:
 for n,s in P['files'].items():(root/n).write_bytes(base64.b64decode(s))
 result=subprocess.run(['/usr/bin/python3','-B',str(root/'test_owner_start_units.py')],capture_output=True)
 sys.stdout.buffer.write(result.stdout);sys.stderr.buffer.write(result.stderr)
finally:
 assert set(x.name for x in root.iterdir())==set(P['files'])
 for n,s in P['files'].items():
  f=root/n;assert f.read_bytes()==base64.b64decode(s) and not f.is_symlink();f.unlink()
 root.rmdir()
raise SystemExit(result.returncode)
'''
artifacts=args.artifacts.resolve(strict=True);assert '.tmp' in artifacts.parts
out=artifacts/('owner-unit-tests-'+uuid.uuid4().hex);out.mkdir()
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=180)
(out/'stdout.bin').write_bytes(r.stdout);(out/'stderr.bin').write_bytes(r.stderr)
assert all(sources[n].read_bytes()==b for n,b in raw.items())
proof=dict(exitCode=r.returncode,sourcePins={n:hashlib.sha256(b).hexdigest() for n,b in raw.items()},stdoutSha256=hashlib.sha256(r.stdout).hexdigest(),stderrSha256=hashlib.sha256(r.stderr).hexdigest())
(out/'proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
print(r.stderr.decode(errors='replace').encode('ascii','backslashreplace').decode()[-1800:]);print(out);assert r.returncode==0
