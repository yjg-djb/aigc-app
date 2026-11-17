"""Read only bounded local phase counters, no runtime environment or key data."""
import pathlib,json,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent;run=P/sys.argv[1]
assert run.parent==P and run.name.startswith('full-host-entry-')
i=json.loads((run/'install.json').read_bytes())
code='op='+repr(i['operationId'])+'\n'+r'''
import pathlib,json,time
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
o=pathlib.Path('/var/lib/ido-mobile-candidate-v1');s=json.loads((o/'state.json').read_bytes())
p=o/('launch0149-phase-'+op+'.json');phase=json.loads(p.read_bytes()) if p.is_file() else {}
print(json.dumps(dict(operationId=op,observedAt=time.time(),status=s['status'],revision=s['revision'],resources={k:len(v) for k,v in s['resources'].items()},phase={k:phase[k] for k in ('phase','revision','stateRevision') if k in phase},containers={k:dict(startDispatched=v.get('startDispatched')) for k,v in phase.get('containers',{}).items()})))
'''
r=replica_exec.run(code,timeout=20);assert r.returncode==0,r.stderr.decode(errors='replace')[-800:]
v=json.loads(r.stdout)
with (run/'phase-counter-observations.jsonl').open('ab') as out:out.write(r.stdout)
print(json.dumps(v))
