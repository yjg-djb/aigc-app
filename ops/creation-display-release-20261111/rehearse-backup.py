"""Real encrypted dump + restore of this task's synthetic 0148 database; no host data."""
import importlib.util,json,os,queue,subprocess,threading,uuid,types
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
h=load('h',ROOT/'ops/creation-display-release-20261111/rehearse-startup.py')
# Match the switch boundary: traffic checks must finish and the local gate must be closed first.
assert h.run(['exec',h.PREFIX+'-edge','node','-e',"process.stdout.write(String(require('node:fs').existsSync('/candidate-admission/open.json')))"])==b'false','LOCAL_GATE_MUST_BE_CLOSED'
D=load('d',ROOT/'ops/crowdfunding-cover-20261110/derive-switch.py')
X,R,U,files,*_=D.derive_local()
raw=R.replace_once(files['management/backup-rehearsal.py'],X.RESTORE_ANCHOR,X.RESTORE_ROLES+X.RESTORE_ANCHOR)
B=D.module('backup_rehearsal',raw);DB=D.module('database',files['database.py']);DB.B=B;B.fingerprint=DB.fingerprint
B.DOCKER=['docker'];B.ENV=dict(os.environ);B.PLAN_B_ROLES=('ido_display_source_eraser_v1',)
if not hasattr(os,'O_NOFOLLOW'):os.O_NOFOLLOW=0
# Windows cannot select() on a subprocess pipe. Use the same SQL session and
# transaction with a reader thread; the production module is not altered.
class Snapshot(B.Snapshot):
 def __enter__(self):
  self.process=subprocess.Popen(self.args,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=B.ENV,bufsize=0)
  self.lines=queue.Queue();threading.Thread(target=lambda:[self.lines.put(line) for line in iter(self.process.stdout.readline,b'')],daemon=True).start()
  self.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;SET LOCAL statement_timeout='45s';SET LOCAL idle_in_transaction_session_timeout='180s';SELECT 1;");return self
 def query(self,q):
  self.process.stdin.write((q+'\n').encode());return self.lines.get(timeout=60).decode().strip()
 def __exit__(self,*_):
  self.process.stdin.close();self.process.wait(timeout=8);self.process.stdout.close()
B.Snapshot=Snapshot
with Snapshot(h.PREFIX+'-app-db','postgres',h.DB) as snap:
 before=B.fingerprint(snap);snapshot=snap.query('select pg_export_snapshot();')
 dump=h.run(['exec',h.PREFIX+'-app-db','pg_dump','--no-password','-U','postgres','-d',h.DB,'--format=custom','--snapshot='+snapshot])
key=os.urandom(32);aad=b'isolated creation display startup rehearsal';sealed=B.encrypt(dump,key,aad)
folder=h.W/('backup-test-'+uuid.uuid4().hex);folder.mkdir()
restored=B.restore(sealed,key,aad,'app',uuid.uuid4().hex,folder)
assert restored==before
with Snapshot(h.PREFIX+'-app-db','postgres',h.DB) as snap:assert B.fingerprint(snap)==before
try:B.decrypt(sealed[:-1]+bytes([sealed[-1]^1]),key,aad)
except Exception:pass
else:raise AssertionError('tampered backup accepted')
proof=dict(status='local-encrypted-0148-restore-passed',**before,roles=list(B.PLAN_B_ROLES),allTablesEqual=True,sourceUnchanged=True,encrypted=True,tamperedEnvelopeRejected=True,serverChanged=False,windowsAdaptation='subprocess pipe reader only')
proof.update(h.artifact_binding(__file__))
(h.W/'backup-proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8');print(json.dumps(proof))
