"""Run in the local Linux rehearsal with --rehearsal-dir pointing to the 0149-step7-live-20261119 harness."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import zipfile

options = argparse.ArgumentParser(description=__doc__)
options.add_argument('--rehearsal-dir', type=Path, default=Path(__file__).resolve().parent)
here = options.parse_args().rehearsal_dir.resolve(strict=True)
sys.path.insert(0, str(here))
import checkpoint_guest as guest

archive = here/'rehearsal-start-sync/ido-0149-execution.zip'
pin = '1341cef1402dcc2805c859007a02e66578177a9be78a78491344f4069127cb7a'
def sha(raw):
    return hashlib.sha256(raw).hexdigest()
with zipfile.ZipFile(archive) as package:
    manifest = package.read('manifest.json')
    assert sha(manifest) == pin
    files = {}
    for name in ('host-journal-provision.py','journal-control.mjs','execution_bundle.py'):
        data = package.read(name)
        assert json.loads(manifest)['files'][name] == {'sha256':sha(data),'bytes':len(data)}
        files[name] = data
guest.TARGET = guest.BASE/'step7-reopen-restore2'
guest.UNIT = 'ido-0149-local-reopen-restore2.service'
assert (guest.TARGET/'copy-complete.json').exists()
guest.boot()
inner = """
import hashlib, json, os, subprocess, tempfile, types, uuid
from pathlib import Path
assert Path('/run/systemd/container').read_text().strip()=='systemd-nspawn'
op='eea73ae9-ebd7-4b3a-a8a1-7ffe1a158448'
dep='34bcd68236c945dcaa6c181b1d505867'
claim=Path('/etc/ido-account-deletion/launch0149-execution-claim.json')
receipt=Path('/var/lib/ido-launch0149-execution-'+op.replace('-',''))/'reopen-0148/ready.json'
assert json.loads(receipt.read_bytes())['status']=='0148-services-restored'
claim_bytes=claim.read_bytes()
assert json.loads(claim_bytes)['operationId']==op
def module(n):
    m=types.ModuleType(n);exec(compile(files[n],n,'exec'),m.__dict__);return m
with tempfile.TemporaryDirectory(dir='/run',prefix='local-0149-existing-claim-') as tmp:
    copy=Path(tmp)/claim.name;copy.write_bytes(claim_bytes)
    try:module('execution_bundle.py').write(copy,b'new test claim')
    except FileExistsError:pass
    else:raise RuntimeError('candidate accepted a second claim')
    assert copy.read_bytes()==claim_bytes
P=module('host-journal-provision.py')
guard=P.Provision()
try:
    for root in ('/etc/ido-account-deletion','/var/lib/ido-account-deletion'):
        fd=os.open(root,P.DIR_FLAGS)
        try:
            try:guard.absent(fd,dep)
            except P.Refused as error:assert str(error)=='EXISTING_DEPLOYMENT_REQUIRES_READONLY_REVIEW'
            else:raise RuntimeError('first-install path unexpectedly accepted')
        finally:os.close(fd)
finally:guard.directories.close()
journal=Path('/var/lib/ido-account-deletion')/dep/'journal'
key=Path('/etc/ido-account-deletion')/dep/'key'
def snapshot():
    def stamp(p):
        s=p.lstat();return [s.st_dev,s.st_ino,s.st_mode,s.st_uid,s.st_gid,s.st_size,s.st_ctime_ns,s.st_mtime_ns]
    assert [p.name for p in journal.iterdir()]==['baseline.coverage']
    return [stamp(p) for p in (key,journal,journal/'baseline.coverage')]
before=snapshot()
staged=Path('/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1')
tpl=json.loads((staged/'runtime/linux-runtime-template.json').read_bytes())
source=(staged/'operations/deletion-journal-control.mjs').read_bytes()
assert source==files['journal-control.mjs']
spec=tpl['compose']['services']['api']
image=spec['image']
assert len(image)==71 and image.startswith('sha256:')
argv=['/usr/bin/docker','--host','unix:///var/run/docker.sock','run','--rm','--pull=never','--name','local-0149-journal-check-'+uuid.uuid4().hex,
      '--network=none','--read-only','--user=1000:1000','--cap-drop=ALL','--security-opt=no-new-privileges','--memory=256m','--pids-limit=64',
      '--log-driver=none','--mount','type=bind,source='+str(journal)+',target=/var/lib/ido-account-deletion/journal,readonly',
      '--mount','type=bind,source='+str(key)+',target=/run/ido-account-deletion/key,readonly']
for field in ('ACCOUNT_DELETION_RECOVERY_REQUIRED','ACCOUNT_DELETION_JOURNAL_DIRECTORY','ACCOUNT_DELETION_JOURNAL_KEY_PATH','ACCOUNT_DELETION_JOURNAL_SCOPE'):
    argv+=['--env',field+'='+spec['environment'][field]]
argv+=['--entrypoint=node',image,'--input-type=module','-e',source.decode()+'\\nconsole.log(JSON.stringify(await controlJournal("--check")));']
res=subprocess.run(argv,capture_output=True,timeout=70)
if res.returncode:raise RuntimeError('read-only check exited '+str(res.returncode))
report=json.loads(res.stdout)
assert report['deploymentId']==dep and report['status']=='deletion-journal-verified' and report['initialized'] is False
assert report['checkpoint']['intents']==report['checkpoint']['completed']==0 and report['keyIncluded'] is False
assert snapshot()==before and claim.read_bytes()==claim_bytes
print(json.dumps(dict(scope='isolated-post-0148-restore',candidateManifest=pin,previousClaimBlocksFreshInstall=True,
    firstInstallRefusesBothExistingDirectories=True,existingBaselineVerifiedByCandidateHelper=True,initialized=False,
    intents=0,completed=0,journalAndKeyMetadataUnchanged=True,originalClaimUnchanged=True,databaseMounts=0,serverActions=0)))
"""
guest.inner('files='+repr(files)+'\npin='+repr(pin)+'\n'+inner)
