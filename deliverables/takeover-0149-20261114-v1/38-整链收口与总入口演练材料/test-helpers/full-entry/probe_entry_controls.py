import pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,sys,json,importlib.util,traceback,subprocess
b=json.loads(pathlib.Path('/opt/full-entry-fixture/binding.json').read_bytes());root=pathlib.Path('/srv/ido-launch0149-execution-'+b['manifestSha256']);sys.path.insert(0,str(root))
import host_unit_control as H,core_control_sources as controls,retention_control_sources as legacy,remaining_control_sources as remaining
spec=importlib.util.spec_from_file_location('entry_probe_baseline',root/'host-baseline.py');baseline=importlib.util.module_from_spec(spec);spec.loader.exec_module(baseline)
rows=[]
try:
 result,proof=controls.capture_authenticated(baseline,backup_template=(root/'control-source-inputs/backup-source.py').read_bytes(),read=H.read,configuration=H.configuration);rows.append('core')
 lp=legacy.observe((root/'control-source-inputs/retention-units.json').read_bytes(),read=H.read,configuration=H.configuration,discover=lambda:legacy.inventory(H.command));rows.append('retention')
 def inspect():return json.loads(subprocess.check_output(['/usr/bin/docker','inspect','--type','container',remaining.NAME]))[0]
 rp=remaining.observe((root/'control-source-inputs/remaining-controls.json').read_bytes(),read=H.read,manager=H.configuration,inspect=inspect);rows.append('remaining')
 print(json.dumps(dict(status='controls-observed',completed=rows)))
except Exception as e:
 print(json.dumps(dict(status='controls-refused',completed=rows,type=type(e).__name__,code=str(e) if type(e) is ValueError else None,missingPath=getattr(e,'filename',None),frames=[dict(file=f.filename,line=f.lineno,function=f.name) for f in traceback.extract_tb(e.__traceback__)])))
 raise SystemExit(1)
'''
r=replica_exec.run(code);(P/'entry-controls-probe.json').write_bytes(r.stdout);print(r.stdout.decode(errors='replace'));raise SystemExit(r.returncode)
