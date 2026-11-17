"""Read only fixed local records after a normal/fault run; never emits key bytes."""
import pathlib,json,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent;run=P/sys.argv[1]
assert run.parent==P and run.name.startswith('full-host-entry-')
v=json.loads((run/'validation.json').read_bytes());i=v['entryInstall']
code='op='+repr(i['operationId'])+'\nunit='+repr(i['unit'])+'\n'+r'''
import pathlib,json,subprocess,hashlib,stat
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
def js(p):return json.loads(p.read_bytes())
private=pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867')
owner=pathlib.Path('/var/lib/ido-mobile-candidate-v1');work=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))
units={}
for n in (unit,'ido-mobile-candidate-v1.service','ido-mobile-candidate-v1-recovery.service',*['ido-launch0149-'+op.replace('-','')+'-'+a+'.'+k for a in ('backup','prune','certbot') for k in ('service','timer')]):
 row=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',n,'--property=ActiveState,MainPID,ControlPID,InvocationID,Job,FragmentPath,DropInPaths']).decode().splitlines());units[n]=row
 if n.endswith('.service'):assert row['MainPID']==row['ControlPID']=='0'
 assert not row['Job'] and row['ActiveState'] in ('inactive','failed')
state=js(owner/'state.json');assert state['status']=='stopped' and state['pending'] is None and state['resources']['container']==state['resources']['network']=={}
assert subprocess.check_output(['docker','ps','-a','--format','{{.Names}}']).decode().splitlines()==['ido-alipay-signer-20260910-v1']
paths=[owner,private,work,pathlib.Path('/etc/ido-account-deletion'),pathlib.Path('/var/lib/ido-account-deletion'),pathlib.Path('/srv/ido-mobile-candidate-v1')]
inventory={}
for base in paths:
 rows={}
 for p in base.iterdir():
  if '.retired-local-' in p.name:continue
  if base==private and op not in p.name and not p.name.startswith('launch0149'):continue
  st=p.lstat();rows[p.name]=dict(mode=oct(stat.S_IMODE(st.st_mode)),uid=st.st_uid,type='directory' if stat.S_ISDIR(st.st_mode) else 'file' if stat.S_ISREG(st.st_mode) else 'other')
 inventory[str(base)]=rows
records={}
for p in owner.glob('launch0149-*'+op+'*'):
 if p.is_file() and p.name.endswith('.json'):
  records[str(p)]=js(p)
files={}
for p in pathlib.Path('/etc/systemd/system').glob('*.d/*0149*.conf'):
 if '.retired-local-' not in str(p):files[str(p)]=dict(sha256=hashlib.sha256(p.read_bytes()).hexdigest(),bytes=p.stat().st_size)
print(json.dumps(dict(operationId=op,state=state,units=units,inventory=inventory,ownerRecords=records,dropins=files,serverActions=0,credentialFilesRead=0)))
'''
r=replica_exec.run(code,timeout=50);(run/'reset-inputs.stdout').write_bytes(r.stdout);(run/'reset-inputs.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1400:]
value=json.loads(r.stdout);(run/'reset-inputs.json').write_bytes(r.stdout)
print(json.dumps(dict(operationId=value['operationId'],paths=len(value['inventory']),dropins=len(value['dropins']),status='local-reset-inputs-observed')))
