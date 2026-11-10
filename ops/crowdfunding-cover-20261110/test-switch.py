"""Derivation, unchanged-policy, failure-branch and real Linux public-file checks."""
import importlib.util,json,types,tempfile,copy
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=ROOT/'ops/crowdfunding-cover-20261110'
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
D=load('derive',HERE/'derive-switch.py');M=load('switch',HERE/'switch-cover.py');h=load('h',HERE/'rehearse-startup.py')
X,R,U,files,D1,D7,D8,e7,e8,receipt,planraw=D.derive_local()
M.HOST_RECEIPT=receipt;M.PINS={k:json.loads((h.W/'derived.json').read_bytes())[k] for k in ('manifest','template')}
web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
derived=M.derive(X,R,U,files,D1,lambda n:(ROOT/'.tmp/live-runtime/live-review32'/n).read_bytes(),web,planraw)
assert derived[2:]==(e7,e8)
checks=['exact live baseline and only new API binding']
value=X.ai_state(True,True,4);value['newAllowanceCalls']=12
assert M.validate_ai(X,value)==value;checks.append('already used allowance accepted and history preserved')
for mutation in [dict(activeJobs=1),dict(activeUnresolvedCalls=1),dict(newAllowanceCalls=-1),dict(bindings={}),dict(provisions=False)]:
 try:M.validate_ai(X,{**value,**mutation})
 except ValueError:pass
 else:raise AssertionError(mutation)
try:M.validate_ai(X,{**value,'newAllowanceCalls':13},value)
except ValueError:pass
else:raise AssertionError('new call during closed gate accepted')
checks.append('active work and policy changes rejected')
class Base:
 def complete_record(self,k):return dict(schemaChanges=9)
class Retention:
 def disable_own(self,host):host.events.append('disable-own')
S=types.SimpleNamespace(RETENTION=Retention())
for failed in [None,'backup','stop','select','start','agent','handover','reopen']:
 with tempfile.TemporaryDirectory() as tmp:
  root=Path(tmp);C=types.SimpleNamespace(PRIVATE=root,read=lambda p,**k:p.read_bytes(),fsync_directory=lambda p:None,write_new=lambda p,b,m:p.write_bytes(b))
  K=M.cover_class(Base,S,C,X,None,D7,D8,e7,e8,lambda:True)
  class Case(K):
   def __init__(self):
    self.folder=root/'case';self.events=[];self.intent=None;self.initial_raw=b'{}';self.cleanup_mode=False;self.retention_swapped=False;self.key='before';self.open=True
    self.window=types.SimpleNamespace(clock=lambda:0,elapsed=lambda a,b:0);self.reader=types.SimpleNamespace(read=lambda:{})
    self.units=types.SimpleNamespace(UNITS=('owned.service',));gate=root/'gate';gate.mkdir();self.gates={'before':types.SimpleNamespace(DIRECTORY=gate,RECORD=b'open')}
    self.health=types.SimpleNamespace(verify_ready=lambda k,o:k==self.key and o==self.open)
    def write(p,b,m):p.write_bytes(b);self.open=True
    C.write_new=write
   def lease(self):return True
   def precheck(self):return True
   def live_review(self):return dict(schema='0148')
   def record(self,n,v):(self.folder/(n+'.json')).write_text(json.dumps(v));self.events.append(n)
   def selected(self):return self.key
   def close_gates(self):self.open=False;self.events.append('close')
   def live_database(self):return True
   def ai_state(self,*a):return True
   def verify_startup_tls(self):return True
   def action(self,n):
    self.events.append(n)
    if n==failed:raise ValueError('TEST_FAILURE')
   def backup(self):self.action('backup')
   def systemctl(self,*a,**k):self.action('stop')
   def stopped(self):return True
   def select(self):self.action('select');self.key='after'
   def start(self,k):self.action('start')
   def agent_capabilities(self):self.action('agent')
   def erasure_catalog(self):return True
   def swap_retention(self):self.retention_swapped=True;self.action('handover')
   def reopen(self,k):self.action('reopen');self.open=True
   def stop_if_needed(self):self.events.append('cleanup-stop')
  case=Case();result=case.switch()
  if failed is None:assert result['status']=='crowdfunding-cover-live' and case.open and case.events.count('start')==1
  elif failed=='backup':assert result['status']=='cover-switch-stopped-before-restart' and case.open and 'start' not in case.events
  else:assert result['status']=='cover-switch-recovery-required' and not case.open and case.events.count('start')<=1 and 'cleanup-stop' in case.events
  assert not any('reverse' in e or 'migrate' in e for e in case.events)
checks.append('success and seven failure branches: single start, no database/policy changes, no automatic restart')
# Use the exact raw parser modification against a real sticky /var/tmp inside Linux.
reader=R.replace_once(files['entry-review32.py'],b'        return json.loads(raw)\n',b'        return raw\n')
(h.F/'receipt-reader.py').write_bytes(reader)
(h.F/'public-check-config.json').write_text(json.dumps(dict(authority=D8.AUTHORITY,before=X.V7_ROOT,after=M.AFTER,receiptSha=M.HOST_RECEIPT_SHA)),encoding='utf-8')
proof=dict(status='cover-controller-tests-passed',checks=checks,realStartupEvidence='startup-routes-proof.json',realBackupEvidence='backup-rehearsal-proof.json',limitations='service state transitions are simulated locally; server-only precheck is executed before any stop')
(h.W/'controller-tests.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8');print(json.dumps(proof))
