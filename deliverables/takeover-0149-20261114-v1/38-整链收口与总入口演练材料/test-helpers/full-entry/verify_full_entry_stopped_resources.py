"""Independent local resource verification after the actual normal entry stops."""
import pathlib,json,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent;run=P/sys.argv[1]
assert run.parent==P and run.name.startswith(('full-host-entry-','duration-host-entry-'))
i=json.loads((run/'install.json').read_bytes());op=i['operationId']
terminal=json.loads((run/'terminal.json').read_bytes())
assert terminal['records']['stop-result.json']['status']=='closed-revoked-owner-unit-stopped'
code='op='+repr(op)+'\nunit='+repr(i['unit'])+'\n'+r'''
import pathlib,json,subprocess,os,stat,hashlib
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
sp=pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json');before=sp.read_bytes();s=json.loads(before)
assert s['status']=='stopped' and s['pending'] is None and s['resources']['container']==s['resources']['network']=={}
names=s['resources']['volume'];assert set(names)=={'app-db','identity-db'}
prefix='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-'
assert names=={role:prefix+role for role in names}
containers=subprocess.check_output(['docker','ps','-a','--format','{{.Names}}']).decode().splitlines()
networks=subprocess.check_output(['docker','network','ls','--format','{{.Name}}']).decode().splitlines()
assert containers==['ido-alipay-signer-20260910-v1'] and not [n for n in networks if n.startswith(prefix)]
volumes=json.loads(subprocess.check_output(['docker','volume','inspect',*names.values()]));assert {r['Name'] for r in volumes}==set(names.values())
units={}
background=['ido-launch0149-'+op.replace('-','')+'-'+action+'.'+kind for action in ('backup','prune','certbot') for kind in ('service','timer')]
for name in (unit,'ido-mobile-candidate-v1.service','ido-mobile-candidate-v1-recovery.service',*background):
 row=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',name,'--property=MainPID,ControlPID,ActiveState,Job']).decode().splitlines())
 if name.endswith('.service'):assert row['MainPID']==row['ControlPID']=='0'
 assert not row['Job'] and row['ActiveState'] in ('inactive','failed');units[name]=row
work=pathlib.Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''));scope=json.loads((work/'maintenance-scope.json').read_bytes())
assert scope['operationId']==op
for gate in scope['gates']:assert not (pathlib.Path(gate['path'])/'open.json').exists()
assert sp.read_bytes()==before
print(json.dumps(dict(status='actual-stopped-resources-verified',operationId=op,units=units,backgroundUnitsStopped=True,applicationContainersAbsent=True,applicationNetworksAbsent=True,originalVolumesRetained=True,admissionClosed=True,ownerStateStable=True,ownerStateSha256=hashlib.sha256(before).hexdigest(),serverActions=0)))
'''
r=replica_exec.run(code,timeout=45);(run/'independent-stop-verification.stdout').write_bytes(r.stdout);(run/'independent-stop-verification.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1200:]
result=json.loads(r.stdout);assert result['status']=='actual-stopped-resources-verified' and result['operationId']==op and result['backgroundUnitsStopped'] is True
(run/'independent-stop-verification.json').write_bytes(r.stdout)
print(r.stdout.decode())
