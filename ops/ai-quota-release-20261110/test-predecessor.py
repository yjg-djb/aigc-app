"""Verify the exact prior-success check against the sealed cover completion shape."""
import ast,gzip,importlib.util,json,tempfile,types
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
h=load('rehearsal',ROOT/'ops/ai-quota-release-20261110/rehearse-startup.py');M=h.M
tree=ast.parse(h.files['switch.py']);factory=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='host_class');klass=next(n for n in factory.body if isinstance(n,ast.ClassDef));method=next(n for n in klass.body if isinstance(n,ast.FunctionDef) and n.name=='complete_record')
env={'manifest':M.PINS['manifest']};exec(compile(ast.Module(body=[method],type_ignores=[]),'actual-complete-record','exec'),env)
class Base:complete_record=env['complete_record']
oldraw=gzip.decompress((ROOT/'deliverables/crowdfunding-cover-switch-20261110-v2/crowdfunding-cover-switch-20261110-v2.py.gz').read_bytes());assert M.sha(oldraw)==M.PREVIOUS_SCRIPT_SHA
checks=[]
with tempfile.TemporaryDirectory() as temp:
 private=Path(temp);systemd=private/'systemd';systemd.mkdir();previous=private/M.LIVE_FOLDER;previous.mkdir()
 C=types.SimpleNamespace(PRIVATE=private,read=lambda p,**kw:p.read_bytes())
 R=types.ModuleType('retention');exec(compile(h.files['retention.py'],'retention.py','exec'),R.__dict__);R.ROOT=systemd
 R.unit_state=lambda host,n:(b'enabled',b'active') if n==R.NAME else (b'disabled',b'inactive')
 S=types.SimpleNamespace(RETENTION=R)
 K=M.cover_class(Base,S,C,h.X,None,h.D7,h.D8,h.e7,h.e8,lambda:True)
 host=K();host.C=C;host.systemctl=lambda *a,**kw:b'inactive\n'
 (previous/'maintenance.py').write_bytes(oldraw)
 expected={**Base.complete_record(host,'after'),'manifestSha256':M.LIVE_PINS['manifest'],'schemaChanges':0,'crowdfundingCoverFixLive':True,'apiImage':M.LIVE_RECEIPT['apiImage'],'agentImage':h.D7.AGENT_IMAGE,'agentPolicyChanged':False,'retentionOwner':M.LIVE_FOLDER,'imageReceiptSha256':M.LIVE_RECEIPT_SHA}
 (previous/'complete.json').write_text(json.dumps(expected))
 for p,(raw,_) in host.previous_units().items():p.write_bytes(raw)
 host.verify_previous();checks.append('actual cover completion shape and sealed maintenance bytes accepted')
 for key in ['manifestSha256','apiImage','retentionOwner','servicesHealthy','crowdfundingCoverFixLive','imageReceiptSha256']:
  bad={**expected,key:'wrong'};(previous/'complete.json').write_text(json.dumps(bad))
  try:host.verify_previous()
  except ValueError as e:assert str(e)=='QUOTA_PREVIOUS_NOT_COMPLETE'
  else:raise AssertionError(key)
 (previous/'complete.json').write_text(json.dumps(expected))
 (previous/'maintenance.py').write_bytes(oldraw+b'\n')
 try:host.verify_previous()
 except ValueError as e:assert str(e)=='QUOTA_PREVIOUS_RUNNER_CHANGED'
 else:raise AssertionError('maintenance tamper accepted')
 (previous/'maintenance.py').write_bytes(oldraw)
 (previous/'failure.json').write_text('{}')
 try:host.verify_previous()
 except ValueError as e:assert str(e)=='QUOTA_PREVIOUS_FAILURE'
 else:raise AssertionError('failed predecessor accepted')
 checks.append('six completion changes, maintenance tampering and predecessor failure rejected')
report=dict(status='quota-previous-success-check-passed',checks=checks,serverChanged=False,fixture='local synthetic state, not a host receipt')
(h.W/'predecessor-proof.json').write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report))
# Prepare the same real Linux public-input validation used for the cover release.
for n,b in h.e7.items():
 p=h.W/'runtime-before'/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b)
script=(ROOT/'ops/crowdfunding-cover-20261110/linux-public-check.py').read_bytes().replace(b'ido-crowdfunding-api-20261110-v2',b'ido-ai-quota-api-20261110-v1')
(h.F/'linux-public-check.py').write_bytes(script)
config=dict(authority=h.D8.AUTHORITY,before=M.LIVE_ROOT,after=M.AFTER,receiptSha=M.sha((h.W/'local-image-receipt.json').read_bytes()))
(h.F/'public-check-config.json').write_text(json.dumps(config))
result=h.run(['run','--rm','--pull=never','--network=none','--read-only','--user=0:0','--cap-drop=ALL','--cap-add=SETUID','--cap-add=SETGID','--tmpfs','/srv:rw,mode=755','--tmpfs','/var/tmp:rw,mode=1777',*h.bind(h.W/'runtime-before','/input-before'),*h.bind(h.R,'/input-after'),*h.bind(h.F,'/fixture'),*h.bind(h.W/'local-image-receipt.json','/original-receipt.json'),'--entrypoint=python',h.PREFIX+'-agent:local','-I','-B','/fixture/linux-public-check.py'])
proof=json.loads(result);assert proof['status']=='linux-public-inputs-and-receipt-reader-passed';(h.W/'linux-public-proof.json').write_bytes(result);print(result.decode())
