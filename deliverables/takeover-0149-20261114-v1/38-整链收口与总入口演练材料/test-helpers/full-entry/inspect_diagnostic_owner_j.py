import pathlib,json,subprocess,time
op='7e706847-9a9d-4a59-8807-31669778f931'
out={'observedAt':time.time(),'operationId':op,'reports':{}}
for unit in ('ido-mobile-candidate-v1.service','ido-mobile-candidate-v1-recovery.service'):
 v=dict(x.split('=',1) for x in subprocess.check_output(['systemctl','show',unit,'--property=Id,MainPID,ControlPID,ActiveState,Result,InvocationID,Job']).decode().splitlines())
 rows=[]
 for line in subprocess.check_output(['journalctl','--no-pager','-u',unit,'--since','2026-11-18 03:41:00','-n','30','-o','cat']).splitlines():
  if line.startswith(b'{'):
   value=json.loads(line);rows.append({k:value[k] for k in ('status','code','errors','errorType','phase','ownerReport') if k in value})
 out['reports'][unit]={'state':v,'rows':rows}
state_path=pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json')
s=json.loads(state_path.read_bytes())
out['owner']={k:s[k] for k in ('status','revision','pending','runtimeTemplateSha256')}
out['resources']={k:len(v) for k,v in s['resources'].items()}
p=state_path.parent/('launch0149-phase-'+op+'.json')
if p.is_file():
 phase=json.loads(p.read_bytes());out['phase']={k:phase[k] for k in ('phase','revision','stateRevision','operationId','startClaim') if k in phase}
print(json.dumps(out))
