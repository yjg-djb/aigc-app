"""Exercise the fixed-publisher runtime loader through the original Linux audit."""
import contextlib
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
import uuid

def pin(raw):return dict(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())

def main():
 import argparse
 parser=argparse.ArgumentParser()
 parser.add_argument('--module-directory',type=Path,required=True)
 parser.add_argument('--artifacts',type=Path,required=True)
 args=parser.parse_args();modules=args.module_directory.resolve();here=Path(__file__).resolve().parent
 spec=importlib.util.spec_from_file_location('original_baseline_tests',modules/'test_host_baseline.py')
 old=importlib.util.module_from_spec(spec);spec.loader.exec_module(old)
 sources={name:modules/name for name in ('host-baseline.py','host_unit_control.py','cooperative_unit_control.py',
  'maintenance_journal.py','test_host_baseline.py')}
 sources.update({name:here/name for name in ('old_runtime_resources.py','maintenance_flow.py')})
 raw={name:path.read_bytes() for name,path in sources.items()}
 pins={name:pin(data) for name,data in raw.items()}
 assert pins['host-baseline.py']['sha256']=='1be80f988c873e18a39b4a5bff9b2c7204fae83517eb2e5d017e7ec4fc50c896'
 for name,data in raw.items():compile(data,name,'exec')
 root=args.artifacts.resolve(strict=True);assert '.tmp' in root.parts
 out=root/('resource-source-audit-'+uuid.uuid4().hex);out.mkdir()
 name='ido-resource-source-'+uuid.uuid4().hex
 entry=out/'entry.py'
 entry.write_text('PINS='+repr(pins)+'\n'+"""import hashlib,json,os,pathlib,sys
assert os.geteuid()==0
root=pathlib.Path('/resource-source')
for name,pin in PINS.items():
 raw=(pathlib.Path('/resource-input')/name).read_bytes()
 assert len(raw)==pin['bytes'] and hashlib.sha256(raw).hexdigest()==pin['sha256']
 with (root/name).open('xb') as stream:stream.write(raw)
 (root/name).chmod(0o444)
sys.path.insert(0,str(root))
import old_runtime_resources as V
raw=(root/'test_host_baseline.py').read_text()
assert raw.count('return B.authenticate_details()')==1
raw=raw.replace('return B.authenticate_details()', 'return V.authenticated_runtime()')
assert raw.count('first = run()')==1
raw=raw.replace('first = run()', 'first = run(); assert first[\"files\"] == after; assert first[\"root\"] == B.RUNTIME')
scope={'__name__':'resource_baseline_fixture','__file__':'/input/test_host_baseline.py','V':V}
exec(compile(raw,'/input/test_host_baseline.py','exec'),scope)
scope['linux_fixture']()
""",encoding='utf8',newline='\n')
 context=json.loads(subprocess.check_output(['docker','--context','desktop-linux','context','inspect','desktop-linux']))[0]
 assert context['Endpoints']['docker']['Host']=='npipe:////./pipe/dockerDesktopLinuxEngine'
 observed={}
 def run(command,**kwargs):
  assert command[:5]==['docker','--context','desktop-linux','run','--rm']
  extra=['--name',name,'--label','io.ido.resource-source-test='+name,
   '--tmpfs','/resource-source:rw,mode=755','--volume',str(entry)+':/resource-entry.py:ro']
  for filename,path in sources.items():extra+=['--volume',str(path)+':/resource-input/'+filename+':ro']
  command=command[:5]+extra+command[5:]
  assert command[-1]=='--linux-fixture' and command[-2]=='/input/test_host_baseline.py'
  command[-2]='/resource-entry.py'
  value=subprocess.run(command,**kwargs)
  (out/'stdout.bin').write_bytes(value.stdout);(out/'stderr.bin').write_bytes(value.stderr)
  observed.update(returncode=value.returncode,stdout=pin(value.stdout),stderr=pin(value.stderr))
  return value
 import types
 old.subprocess=types.SimpleNamespace(run=run,check_output=subprocess.check_output)
 output=io.StringIO();error=None
 try:
  with contextlib.redirect_stdout(output):old.local_runner()
 except BaseException as e:error=type(e).__name__
 finally:
  ids=subprocess.check_output(['docker','--context','desktop-linux','container','ls','--all','--filter',
   'label=io.ido.resource-source-test='+name,'--format','{{.ID}}']).splitlines()
  for ident in ids:
   data=json.loads(subprocess.check_output(['docker','--context','desktop-linux','container','inspect',ident.decode()]))[0]
   assert data['Name']=='/'+name and data['Config']['Labels']['io.ido.resource-source-test']==name
   subprocess.run(['docker','--context','desktop-linux','container','rm','--force',data['Id']],capture_output=True,check=True)
  assert not subprocess.check_output(['docker','--context','desktop-linux','container','ls','--all','--filter',
   'label=io.ido.resource-source-test='+name,'--format','{{.ID}}']).strip()
 assert all(path.read_bytes()==raw[filename] for filename,path in sources.items())
 report=dict(format='ido-resource-source-audit-v1',status='passed' if error is None else 'failed',
  errorType=error,sourcePins=pins,sourcePinsStable=True,actualFixedPublisherLoader=True,
  actualServer=False,fixtureReceiptsSynthetic=True,cleanupConfirmed=True,**observed)
 if output.getvalue().strip():report['originalAudit']=json.loads(output.getvalue())
 (out/'proof.json').write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
 print(json.dumps(dict(status=report['status'],evidence=str(out/'proof.json'),audit=report.get('originalAudit'))))
 assert error is None
if __name__=='__main__':main()
