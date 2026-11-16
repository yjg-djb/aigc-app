"""Build an explicitly local integration harness from the sealed delivery.

This bridges REAL dual database backup/restore to the actual Windows acceptor.
It does not claim that the fixed production-host entry/guardian was rehearsed.
"""
import argparse, hashlib, json, os, sys, zipfile
from pathlib import Path
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--artifacts',type=Path,required=True)
args=parser.parse_args();P=args.artifacts.resolve(strict=True)
assert P.is_dir() and '.tmp' in P.parts and not P.is_symlink()
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
O=R/'ops/launch-release-20261112'
Z=R/'deliverables/takeover-0149-20261114-v1/29-完整执行包与Windows往返/ido-0149-execution.zip'
sha=lambda b:hashlib.sha256(b).hexdigest()
assert sha(Z.read_bytes())=='fbc3e42b2a56e087dfccbe26b106d338405a9f11b899bcfbefe49a388da14773'
bundle=P/'sealed';bundle.mkdir()
with zipfile.ZipFile(Z) as z:
 for n in z.namelist():
  assert not n.startswith('/') and '..' not in Path(n).parts
  f=bundle/n;f.parent.mkdir(exist_ok=True,parents=True);f.write_bytes(z.read(n))
sys.path.insert(0,str(bundle));import execution_bundle as E
digest='a126d5f11c3ea35ee92e946a6386e33220ee377021ab2aad81ac0e1df37e963a'
manifest, sealed=E.verify_bundle(bundle,digest)
modules=P/'modules';modules.mkdir();adaptations={}
# Only top-level test helpers; no historical evidence directories are copied.
for f in O.iterdir():
 if f.is_file() and f.suffix in ('.py','.mjs','.cjs'):(modules/f.name).write_bytes(f.read_bytes())
for n,b in sealed.items():
 f=modules/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(b)
def edit(n,before,after):
 f=modules/n;b=f.read_bytes();a=before.encode();assert b.count(a)==1,(n,before[:60],b.count(a))
 changed=b.replace(a,after.encode());f.write_bytes(changed)
 adaptations.setdefault(n,[]).append(dict(beforeSha256=sha(b),afterSha256=sha(changed),old=before,new=after))
edit('staged-test-fixture.py',"ops = root / 'ops/launch-release-20261112'","ops = modules")
edit('test_staged_owner_linux.py',"repository=Path(__file__).resolve().parents[2]","repository=Path(os.environ['IDO_STAGED_TEST_REPOSITORY'])")
edit('test_staged_owner_linux.py',"run = Path(__file__).resolve().parents[2]/'.tmp'/('staged-owner-linux-' + uuid.uuid4().hex)","run = Path(os.environ['IDO_CROSS_OS_ARTIFACTS'])/('staged-owner-linux-' + uuid.uuid4().hex)")
edit('test_staged_owner_linux.py',"        if migration_case is not None:\n", "        for extra in ('execution_bundle.py','recovery_recipient.py','production_backup_custody.py','production_journal_recovery.py','cross_os_backup_fixture.py'):\n            path=modules/extra;backup_sources[extra]=dict(path=str(path),sha256=sha(path.read_bytes()))\n        if migration_case is not None:\n")
edit('test_staged_owner_linux.py',"        config['databaseObservationFixture']=database_observation", "        config['crossOsRecovery']=True\n        config['databaseObservationFixture']=database_observation")
edit('test_staged_owner_linux.py',"              controller_image,'python','-B','/ops/test_staged_owner_linux.py','--linux']", "              '--mount','type=bind,src='+os.environ['IDO_CROSS_OS_EXCHANGE']+',dst=/cross-os',\n              controller_image,'python','-B','/ops/test_staged_owner_linux.py','--linux']")
edit('test_maintenance_backup_linux.py',"            return True  # isolated restore/key fixture ONLY, no off-host custody", "            if config.get('crossOsRecovery'):\n                from cross_os_backup_fixture import recover\n                evidence=recover(owner,result,good,unseal((good/'key.credential').read_bytes()),node)\n                config['crossOsEvidence']=evidence\n            return True  # Windows signature gates migration when crossOsRecovery is selected")
# For this success run the business implementation is unchanged; only the
# pre-existing test recovery callback gains actual off-host acceptance.
source=Path(__file__).with_name('cross_os_backup_fixture.py').read_bytes();(modules/'cross_os_backup_fixture.py').write_bytes(source)
assert all((modules/n).read_bytes()==b for n,b in sealed.items())
for f in modules.glob('*.py'):compile(f.read_bytes(),str(f),'exec')
(P/'harness-sources.json').write_bytes(E.canonical(dict(originalBundle=digest,originalZipSha256=sha(Z.read_bytes()),
 sealedFilesUnchanged=len(sealed),testOnlyAdaptations=adaptations,
 helpers={f.name:E.pin(f.read_bytes()) for f in modules.iterdir() if f.is_file() and f.name not in sealed},
 productionHostAuthority=False,wholePackageRehearsal=False)))
print(json.dumps(dict(status='real-backup-windows-harness-prepared',sealedFilesUnchanged=len(sealed),testOnlyAdaptations=list(adaptations))))
