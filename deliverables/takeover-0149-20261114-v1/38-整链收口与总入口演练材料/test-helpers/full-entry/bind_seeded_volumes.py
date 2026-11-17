import pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,json,subprocess
root=pathlib.Path('/opt/full-entry-fixture');assert (root/'.owner').read_text()=='0149-full-entry-local-only'
assert not (root/'seed-volume-owner-binding.json').exists()
state=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes())
assert state['status']=='stopped' and state['pending'] is None and not any(state['resources'].values())
for unit in ('ido-mobile-candidate-v1.service','ido-mobile-candidate-v1-recovery.service'):
 assert subprocess.check_output(['systemctl','show',unit,'--property=MainPID','--value']).strip()==b'0'
program="""
import importlib.util,pathlib,json,subprocess
root=pathlib.Path('/srv/ido-mobile-candidate-v1/creation-display-20261111-v1/runtime')
def load(n):
 s=importlib.util.spec_from_file_location(n,root/(n+'.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
S=load('linux-state');D=load('linux-docker');identifier='34bcd68236c945dcaa6c181b1d505867';authority='6b63a69a01772426a29688001adf306f505801e320e06a7852b42d2cfd6a9e57'
template=S.RUNTIME.render_template(identifier,authority);j=S.Journal(identifier,authority)
try:
 assert j.snapshot['status']=='stopped' and not any(j.snapshot['resources'].values())
 for role in ('app-db','identity-db'):
  spec=template['volumes'][role];value=json.loads(subprocess.check_output(['docker','volume','inspect',spec['name']]))[0]
  D.verify_volume(value,spec);j.begin('volume',role);j.acknowledge('volume',role,spec['name'])
 j.status('stopped');print(json.dumps(dict(status='synthetic-seed-volumes-bound-with-original-journal',snapshot=j.snapshot)))
finally:j.close()
"""
r=subprocess.run(['setpriv','--reuid=1000','--regid=1000','--init-groups','/usr/bin/python3','-I','-B','-'],input=program.encode(),capture_output=True,timeout=40)
if r.returncode:raise ValueError('ORIGINAL_VOLUME_BINDING_FAILED')
value=json.loads(r.stdout);(root/'seed-volume-owner-binding.json').write_bytes(r.stdout)
subprocess.run(['systemctl','start','--no-block','ido-mobile-candidate-v1.service'],check=True,capture_output=True)
print(json.dumps(dict(status=value['status'],volumeCount=2,serverActions=0)))
'''
r=replica_exec.run(code,timeout=80);(P/'entry-volume-binding.stdout').write_bytes(r.stdout);(P/'entry-volume-binding.stderr').write_bytes(r.stderr);print(r.stdout.decode(errors='replace'))
if r.returncode:print(r.stderr.decode(errors='replace')[-1500:])
raise SystemExit(r.returncode)
