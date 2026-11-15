"""Pinned local Linux entry and handoff boundary tests; no systemd mutations."""
import argparse,base64,hashlib,json,subprocess,uuid
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--module-directory',type=Path,required=True);p.add_argument('--artifacts',type=Path,required=True);a=p.parse_args()
here=Path(__file__).resolve().parent
names=('deployment_lease.py','maintenance_journal.py','stopped-template-handoff.py','test_maintenance_journal.py')
paths={n:a.module_directory/n for n in names}
paths.update({n:here/n for n in ('root_template_handoff.py','test_root_handoff_boundaries.py','maintenance_owner_channel.py','staged_service_entry.py','test_owner_entry_boundaries.py')})
paths.update({n:here/n for n in ('fixture_source_pins.py','test_fixture_source_pins.py')})
raw={n:p.read_bytes() for n,p in paths.items()}
data=dict(root='/run/ido-owner-boundary-sources-'+uuid.uuid4().hex,files={n:base64.b64encode(b).decode() for n,b in raw.items()})
script='P='+repr(data)+'''\nimport base64,os,pathlib,subprocess,sys
root=pathlib.Path(P['root']);assert root.parent==pathlib.Path('/run') and not root.exists();root.mkdir(mode=0o700)
try:
 for n,s in P['files'].items():(root/n).write_bytes(base64.b64decode(s))
 result=subprocess.run(['/usr/bin/python3','-B','-m','unittest','-v',
  'test_root_handoff_boundaries.PlanTests','test_root_handoff_boundaries.PeerTests','test_root_handoff_boundaries.LifecycleTests',
  'test_owner_entry_boundaries.EntryTests','test_owner_entry_boundaries.FrameTests','test_fixture_source_pins.SourceTests'],cwd=root,capture_output=True)
 sys.stdout.buffer.write(result.stdout);sys.stderr.buffer.write(result.stderr)
finally:
 assert set(x.name for x in root.iterdir())==set(P['files'])
 for n,s in P['files'].items():
  f=root/n;assert f.read_bytes()==base64.b64decode(s) and not f.is_symlink();f.unlink()
 root.rmdir()
raise SystemExit(result.returncode)
'''
artifacts=a.artifacts.resolve(strict=True);assert '.tmp' in artifacts.parts
out=artifacts/('owner-boundaries-'+uuid.uuid4().hex);out.mkdir()
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=90)
(out/'stdout.bin').write_bytes(r.stdout);(out/'stderr.bin').write_bytes(r.stderr)
assert all(paths[n].read_bytes()==b for n,b in raw.items())
proof=dict(exitCode=r.returncode,sourcePins={n:hashlib.sha256(b).hexdigest() for n,b in raw.items()},stdoutSha256=hashlib.sha256(r.stdout).hexdigest(),stderrSha256=hashlib.sha256(r.stderr).hexdigest())
(out/'proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8')
print(r.stderr.decode(errors='replace').encode('ascii','backslashreplace').decode()[-2500:]);print(out);assert r.returncode==0
