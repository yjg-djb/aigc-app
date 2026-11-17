import argparse,json,os,shutil,subprocess,sys,time,uuid
from pathlib import Path
parser=argparse.ArgumentParser(description='Local actual database / Windows recovery integration; not full host-entry rehearsal')
parser.add_argument('--artifacts',type=Path,required=True)
args=parser.parse_args();P=args.artifacts.resolve(strict=True)
assert P.is_dir() and '.tmp' in P.parts and not P.is_symlink()
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
sys.path.insert(0,str(P/'sealed'))
import execution_bundle as E, windows_recovery_accept as W, recovery_recipient as RR
digest='a126d5f11c3ea35ee92e946a6386e33220ee377021ab2aad81ac0e1df37e963a'
if (P/'selected-bundle.json').exists():digest=json.loads((P/'selected-bundle.json').read_bytes())['manifestSha256']
manifest,source=E.verify_bundle(P/'sealed',digest)
run=P/('cross-os-'+uuid.uuid4().hex);run.mkdir();exchange=run/'exchange';exchange.mkdir()
recipient=run/'temporary-recipient';RR.initialize(recipient)
public=(recipient/'recipient-public.json').read_bytes();(exchange/'public.json').write_bytes(public)
selected=run/'acceptor-bundle';shutil.copytree(P/'sealed',selected)
(selected/'release-prepare-inputs/recipient-public.json').write_bytes(public)
manifest['files']['release-prepare-inputs/recipient-public.json']=E.pin(public)
mr=E.canonical(manifest);(selected/'manifest.json').write_bytes(mr);selected_digest=E.sha(mr)
_,adapted=E.verify_bundle(selected,selected_digest)
assert {n for n in source if source[n]!=adapted[n]}=={'release-prepare-inputs/recipient-public.json'}
env=dict(os.environ,IDO_STAGED_TEST_REPOSITORY=str(R),IDO_CROSS_OS_EXCHANGE=str(exchange),IDO_CROSS_OS_ARTIFACTS=str(run))
receipt=R/'.tmp/maintenance-backup-dependencies-6fb7e16abd2d4003949c080fc1dc97eb/receipt.json'
status=dict(status='running',originalBundleSha256=digest,acceptorFixtureBundleSha256=selected_digest,
    sourceFilesUnchanged=79,onlyBundleInputAdaptation='temporary recovery public key',
    productionRecipientUsed=False,serverActions=0,wholePackageRehearsal=False,deploymentReady=False)
out=(run/'stdout.bin').open('wb');err=(run/'stderr.bin').open('wb');process=None
try:
 process=subprocess.Popen([sys.executable,'-X','utf8','-B',str(P/'modules/test_owner_start.py'),
    '--module-directory',str(P/'modules'),'--artifacts',str(run),'--pipeline','--release-case','release-success'],env=env,stdout=out,stderr=err)
 print(json.dumps(dict(status='started',run=str(run),pid=process.pid)),flush=True)
 # The inner WSL runner permits 4000s including setup and stop-only cleanup.
 # This observer must not expire first and discard its terminal evidence.
 deadline=time.monotonic()+4500;accepted=False
 while process.poll() is None:
  if time.monotonic()>deadline:raise TimeoutError('CROSS_OS_REHEARSAL_TIMEOUT')
  if (exchange/'request.json').exists() and not accepted:
   request=json.loads((exchange/'request.json').read_bytes())
   assert E.sha((exchange/'recovery.zip').read_bytes())==request['packetSha256']
   status['windows']=W.accept(E,selected,selected_digest,exchange/'recovery.zip',request['operation'],
       request['capsule'],recipient,exchange/'signed.json')
   # Sensitive fixture custody location will be destroyed after the round trip.
   status['windows'].pop('encryptedCustodyDirectory');accepted=True
   print(json.dumps(dict(status='windows-real-dumps-accepted',operation=request['operation'])),flush=True)
  time.sleep(.3)
 status['exitCode']=process.returncode;status['windowsAccepted']=accepted
 if (exchange/'linux-accepted.json').exists():status['linuxAcceptance']=json.loads((exchange/'linux-accepted.json').read_bytes())
 evidence=list(run.glob('owner-start-*/proof.json'));cleanup=[p for p in evidence if json.loads(p.read_bytes()).get('cleanupConfirmed') is True]
 status['businessProofFiles']=[str(p) for p in evidence];status['cleanupFiles']=[str(p) for p in cleanup]
 status['status']='passed' if process.returncode==0 and accepted and status.get('linuxAcceptance') and len(evidence)==len(cleanup)==1 else 'failed'
except BaseException as error:
 status.update(status='failed',errorType=type(error).__name__,cleanupConfirmed=False)
 raise
finally:
 if process is not None and process.poll() is None:
  # The normal test has an exact UUID-resource finalizer. Do not terminate it
  # merely because Windows acceptance failed; let its bounded wait finalize.
  try:process.wait(timeout=330)
  except subprocess.TimeoutExpired:
   status['cleanupUnconfirmed']=True;raise
 out.close();err.close()
 assert recipient.resolve()==recipient and recipient.parent==run and run.parent==P and not recipient.is_symlink()
 shutil.rmtree(recipient);status['temporaryRecipientRemoved']=not recipient.exists()
 assert E.verify_bundle(P/'sealed',digest)[1]==source
 (run/'validation.json').write_bytes(E.canonical(status))
 print(json.dumps(dict(status=status['status'],run=str(run),exitCode=status.get('exitCode'),windowsAccepted=status.get('windowsAccepted'))),flush=True)
 if status['status']!='passed':print((run/'stderr.bin').read_text(errors='replace')[-2800:])
assert status['status']=='passed',run
