import pathlib,json,replica_exec
P=pathlib.Path(__file__).resolve().parent;run=P/'full-host-entry-7917953aef7042709f64f8d01b2da4ce'
code=r'''
import pathlib,json,datetime
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
op='ee3acc3d-8d20-45b5-9aac-40adb55070cc';fences=pathlib.Path('/var/lib/ido-launch0149-fences-'+op)
drop=pathlib.Path('/run/systemd/system/fixture-0149-storage-provider.service.d/99-local-rehearsal-duration.conf');assert drop.read_bytes()==b'[Service]\nRuntimeMaxSec=8h\n'
records={p.name:p.stat().st_mtime_ns for p in fences.iterdir() if p.name.endswith('.json')}
print(json.dumps(dict(operationId=op,fixtureDropinMtimeNs=drop.stat().st_mtime_ns,fenceRecordMtimeNs=records,
 additionalManagerReloadDuringRun=True,formalDeadlineChanged=False,scope='local-fixture-lifetime-only',serverActions=0)))
'''
r=replica_exec.run(code,timeout=20);assert r.returncode==0,r.stderr.decode(errors='replace')[-1000:]
(run/'fixture-lifetime-adjustment.json').write_bytes(r.stdout);print(r.stdout.decode())
