"""Fixture environment only. Formal custody, exchange and completion are unchanged."""
import base64, ctypes, json, os, shutil, subprocess, time, uuid
from pathlib import Path
import production_release_context as X
import production_owner_v2 as V
import production_journal_recovery as J
import production_backup_custody as Q
import host_execution_controller as C
import execution_bundle as E
from resource_fixture import docker as raw_docker

def write(p,b,mode=0o400):
 fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,mode)
 with os.fdopen(fd,'wb') as f:f.write(b);f.flush();os.fsync(f.fileno())
 os.chmod(p,mode)

def docker(argv,**kwargs):
 # Same local Docker Desktop transport as the real lifecycle fixture.
 return raw_docker(argv)

def provision(fixture):
 p=Path('/mnt/wsl')/('ido-0149-journal-'+uuid.uuid4().hex);p.mkdir(mode=0o700)
 (p/'data').mkdir(mode=0o700);os.chown(p/'data',1000,1000)
 write(p/'key',base64.b64encode(os.urandom(32)));os.chown(p/'key',1000,1000)
 fixture['formalJournal']=str(p)
 alias=Path('/opt')/p.name;alias.mkdir(mode=0o700)
 subprocess.run(['/usr/bin/mount','--bind',str(p),str(alias)],check=True,capture_output=True)
 fixture['formalJournalAlias']=str(alias)
 fixture['external']['paths']['journal']='/run/desktop/mnt/host/wsl/'+p.name

def package(root,fixture,destination,capsule):
 fixture['pipelineConfig']['fixtureRelease']=dict(fixture['release'],actor=fixture['activationActor'])
 # The owner capsule is EXACT formal closure, with no test module inside it.
 for n,src in V.SOURCE_MAP.items():
  b=(root/src).read_bytes();write(destination/n,b,0o444);capsule['sources'][n]=E.pin(b)
 capsule.update(format='ido-launch0149-owner-entry-v2',maintenance='selected_maintenance.py')
 fixture['pipelineCapsule']=capsule
 helper=destination.parent/'fixture-inputs';helper.mkdir(mode=0o755)
 for n in json.loads((root/'pipeline-source-names.json').read_bytes()):
  if '/' in n:continue
  b=(root/n).read_bytes()
  if n in ('test_real_services.py','test_policy_admission.py'):
   b=b.replace(b'/backup-inputs',str(helper).encode()).replace(b'/var/lib/ido-mobile-candidate-v1',str(fixture['statePath'].parent).encode())
  write(helper/n,b,0o444)
 write(helper/'config.json',E.canonical(fixture['pipelineConfig']),0o444)

class SourceScope:
 def __init__(self,verify):self.callback=verify
 def verify(self):assert self.callback() is True;return True

class Package:
 def __init__(self,root,operation,guard):
  self.root=root;self.value=dict(operationId=operation);self.recheck=guard
  self.digest=E.sha(E.canonical(dict(fixtureOnly=True,operationId=operation)))

def context(root,base,fixture,newer,journal,resources,source_ok,guard):
 # Only this fork gets a private host-key namespace; never touch WSL's real key.
 assert ctypes.CDLL(None,use_errno=True).unshare(0x20000)==0,'FIXTURE_UNSHARE'
 subprocess.run(['/usr/bin/mount','--make-rprivate','/'],check=True,capture_output=True)
 secret=base/'isolated-host-key';secret.mkdir(mode=0o700)
 subprocess.run(['/usr/bin/mount','--bind',str(secret),'/var/lib/systemd'],check=True,capture_output=True)
 subprocess.run(['/usr/bin/systemd-creds','setup'],check=True,capture_output=True)
 c=X.ReleaseContext();c.lease=journal.lease;c.journal=journal;c.newer=newer
 c.install=SourceScope(lambda:source_ok() and guard());c.fixture=fixture;c.base=base
 c.exchange_path=Path(json.loads((root/'fixture-exchange.json').read_bytes())['path'])
 p=Path(fixture['formalJournalAlias']);disk=J.JournalFiles(p/'key',p/'data')
 def command(argv,**kw):
  remote='/run/desktop/mnt/host/wsl/'+p.name
  argv=[a.replace(str(p),remote) for a in argv];return docker(argv,**kw)
 image=json.loads(newer.files['runtime/linux-runtime-template.json'])['compose']['services']['api']['image']
 # This newly introduced helper is from the pinned candidate, restore its
 # fixed application deployment identifier after fixture resource UUID mapping.
 src=newer.files[J.HELPER].replace(fixture['executionId'].encode(),J.ID.encode())
 expected=J.initialize(disk,image,src,journal.plan['operationId'],command,guard)
 public=json.loads((root/'fixture-public.json').read_bytes())
 for name in ('journal-recovery','backup-custody'):(base/name).mkdir(mode=0o700)
 c.journal_recovery=J.JournalRecovery(journal.plan['operationId'],disk,expected,base/'journal-recovery',public,guard=guard)
 c.backup_custody=Q.BackupKeyCustody(journal.plan['operationId'],base/'backup-custody',public,guard=guard,journal_recovery=c.journal_recovery)
 out=base/'root-exchange';out.mkdir(mode=0o700)
 c.package=Package(out,journal.plan['operationId'],lambda:c.verify());c.exchange=C.RecoveryExchange(c,c.package)
 return c

def bind(c):
 c.initial_db=None

def poll(c):
 c.exchange.poll();ex=c.exchange_path;r=c.package.root
 if (r/'recovery-ready.json').exists() and not (ex/'request.json').exists():
  packet=(r/'recovery.zip').read_bytes();write(ex/'recovery.zip',packet)
  write(ex/'request.json',E.canonical(dict(operation=c.package.value['operationId'],capsule=c.package.digest,packetSha256=E.sha(packet))))
 if (ex/'signed.json').exists() and not (r/'signed-recovery.json').exists():
  signed=(ex/'signed.json').read_bytes();write(r/'signed-recovery.json',signed)
  write(r/'recovery-imported.json',E.canonical(dict(sha256=E.sha(signed),signatureVerified=False)))

def diagnostics(c):
 # Preserve exact non-secret completion/failure evidence before local cleanup.
 token=str(uuid.UUID(c.package.value['operationId']));state=c.fixture['statePath'].parent
 names=['formal-fixture-error.json','launch0149-backup-'+token+'/receipt.json',
        'launch0149-migration-'+token+'/verified.json','launch0149-migration-'+token+'/failure.json',
        'launch0149-business-'+token+'.json']
 names.extend(p.relative_to(state).as_posix() for p in state.glob('launch0149-activation-'+token+'/*.json'))
 names.append('launch0149-release-'+token+'.json')
 records={}
 for name in names:
  f=state/name
  if not f.exists():continue
  assert f.resolve()==f and f.is_file() and not f.is_symlink()
  b=f.read_bytes();assert len(b)<=262144
  records[name]=dict(sha256=E.sha(b),mtimeNs=f.stat().st_mtime_ns,value=json.loads(b))
 write(c.exchange_path/'maintenance-records.json',E.canonical(records))
 rows=[json.loads(f.read_bytes()) for f in sorted(c.package.root.glob('recovery-step-*.json'))]
 write(c.exchange_path/'recovery-stages.json',E.canonical(dict(steps=rows,
  exported=c.exchange.exported,accepted=c.exchange.accepted,failed=c.exchange.failed)))

def result(c,server,fixture):
 assert server.completed is not None and c.exchange.accepted
 value=dict(server.completed,formalMaintenanceBodyThroughCompleted=True,formalRecoveryExchange=True,
  realSystemdOwner=True,realHostKeyCustody=True,realWindowsRecovery=True,
  releaseFinishDeliberatelyNotInvoked=True,formalReleaseActivation=False,wholePackageRehearsal=False,deploymentReady=False)
 write(c.exchange_path/'linux-accepted.json',E.canonical(value));return value

def close(c):
 c.backup_custody.close();c.journal_recovery.close()
 subprocess.run(['/usr/bin/umount','/var/lib/systemd'],check=True,capture_output=True)

def cleanup(fixture):
 # Only fixture-owned paths, exact inventory; contains synthetic secrets only.
 p=Path(fixture['formalJournal']);assert p.parent==Path('/mnt/wsl') and p.name.startswith('ido-0149-journal-')
 assert p.resolve()==p and p.stat().st_uid==0 and not p.is_symlink()
 assert {n.relative_to(p).as_posix() for n in p.rglob('*')} <= {'key','data','data/baseline.coverage'}
 alias=Path(fixture['formalJournalAlias']);assert alias.parent==Path('/opt') and alias.name==p.name and os.path.samefile(alias,p)
 subprocess.run(['/usr/bin/umount','--',str(alias)],check=True,capture_output=True);alias.rmdir()
 for f in (p/'data').iterdir():assert f.is_file() and not f.is_symlink();f.unlink()
 (p/'data').rmdir();(p/'key').unlink();p.rmdir()
