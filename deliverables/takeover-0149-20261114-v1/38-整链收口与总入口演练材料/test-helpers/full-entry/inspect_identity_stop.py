import pathlib,json,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,json
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
p=pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/launch0149-maintenance')
result={'files':sorted(x.name for x in p.iterdir()),'subdirs':{n:sorted(x.name for x in (p/n).iterdir()) for n in ('backup-custody','journal-recovery')}}
work=pathlib.Path('/var/lib/ido-launch0149-execution-ee3acc3d8d2045b59aac40adb55070cc')
result['retirementIntentExists']=(work/'local-retirement-intent.json').exists()
print(json.dumps(result))
'''
r=replica_exec.run(code,timeout=20);assert r.returncode==0,r.stderr.decode(errors='replace')[-800:]
(P/'identity-stop-observation.json').write_bytes(r.stdout);print(r.stdout.decode())
