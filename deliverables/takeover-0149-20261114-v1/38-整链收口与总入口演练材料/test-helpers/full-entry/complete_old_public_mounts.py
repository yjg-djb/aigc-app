import pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,json,subprocess,importlib.util,stat,os
root=pathlib.Path('/opt/full-entry-fixture');assert (root/'.owner').read_text()=='0149-full-entry-local-only'
state=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())
assert state['status']=='stopped' and not state['resources']['container'] and not state['resources']['network'] and state['pending'] is None
runtime=pathlib.Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1')
spec=importlib.util.spec_from_file_location('fixture_admission',runtime/'runtime/linux-admission.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
assert m.DIRECTORY==runtime/'admission' and not m.DIRECTORY.exists();m.DIRECTORY.mkdir(mode=0o755)
with (m.DIRECTORY/'open.json').open('xb') as f:f.write(m.RECORD);f.flush();os.fsync(f.fileno())
(m.DIRECTORY/'open.json').chmod(0o444);assert m.verify() is True
public=pathlib.Path('/etc/ido-alipay-api/20260910-v1');assert public.stat().st_uid==0 and stat.S_IMODE(public.stat().st_mode)==0o700
assert {p.name for p in public.iterdir()}=={'app.pem','platform.pem','merchant.json'}
assert all(p.is_file() and not p.is_symlink() and stat.S_IMODE(p.stat().st_mode)==0o444 for p in public.iterdir())
public.chmod(0o755)
result=dict(status='local-public-mounts-completed',admission='synthetic-old-runtime-open',publicDirectoryReadable=True,serverActions=0)
(root/'public-mounts-completed.json').write_text(json.dumps(result))
subprocess.run(['systemctl','start','--no-block','ido-mobile-candidate-v1.service'],check=True,capture_output=True);print(json.dumps(result))
'''
r=replica_exec.run(code,timeout=70);(P/'entry-public-mounts.stdout').write_bytes(r.stdout);(P/'entry-public-mounts.stderr').write_bytes(r.stderr);print(r.stdout.decode(errors='replace'))
if r.returncode:print(r.stderr.decode(errors='replace')[-1500:])
raise SystemExit(r.returncode)
