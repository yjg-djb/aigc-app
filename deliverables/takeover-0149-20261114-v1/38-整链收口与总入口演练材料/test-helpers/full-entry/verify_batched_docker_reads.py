import pathlib,json,base64,replica_exec
P=pathlib.Path(__file__).resolve().parent;O=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
sources={n:base64.b64encode((O/n).read_bytes()).decode() for n in ('staged-owner.py','staged-protocol.py')}
code='sources='+repr(sources)+'\n'+r'''
import pathlib,json,base64,tempfile,importlib.util,subprocess,hashlib,shutil,os
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
plan=json.loads(pathlib.Path('/var/lib/ido-ai-deployment-34bcd68236c945dcaa6c181b1d505867/launch0149-maintenance/plan.json').read_bytes());assert plan['operationId']=='8f57b027-976e-4ef9-8e32-6635ab4459dc'
work=pathlib.Path(tempfile.mkdtemp(prefix='batch-read-',dir=f));work.chmod(0o700)
try:
 for name,encoded in sources.items():(work/name).write_bytes(base64.b64decode(encoded));(work/name).chmod(0o400)
 spec=importlib.util.spec_from_file_location('actual_batch_owner',work/'staged-owner.py');O=importlib.util.module_from_spec(spec);spec.loader.exec_module(O)
 inputs=O.RuntimeInputs('/srv/ido-mobile-candidate-v1/launch-readiness-staged-20261114-v1',plan['toManifestSha256'],plan['toTemplateSha256'])
 owner=O.DbOnlyOwner.__new__(O.DbOnlyOwner);owner.D=inputs.modules['linux-docker'];owner.plan=O.database_plan(owner.D.RUNTIME,plan['executionId'],plan['authoritySha256'])
 calls=[]
 def read(args):
  assert args[0] in ('volume','image') and args[1]=='inspect';calls.append(dict(kind=args[0],count=len(args)-2))
  return subprocess.check_output(['/usr/bin/docker',*args],timeout=20)
 owner.command=read
 volumes=owner.inspect_many('volume',[owner.plan['volumes'][r]['name'] for r in O.ROLES])
 for role in O.ROLES:owner.D.verify_volume(volumes[owner.plan['volumes'][role]['name']],owner.plan['volumes'][role])
 images=owner.images(O.ROLES);assert len(images)==2 and len(calls)==2
 result=dict(status='real-docker-batched-reads-verified',calls=calls,volumesVerified=len(volumes),imagesVerified=len(images),guardAuthorityTested=False,wholePackageRehearsal=False,databaseWrites=0,serverActions=0,sourceSha256=hashlib.sha256((work/'staged-owner.py').read_bytes()).hexdigest())
finally:
 assert work.parent==f and work.resolve()==work and work.name.startswith('batch-read-')
 assert {p.name for p in work.iterdir()}==set(sources) and all(p.is_file() and not p.is_symlink() for p in work.iterdir());shutil.rmtree(work)
print(json.dumps(result))
'''
r=replica_exec.run(code,timeout=60);(P/'batched-docker-reads.stdout').write_bytes(r.stdout);(P/'batched-docker-reads.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1400:]
(P/'batched-docker-reads.json').write_bytes(r.stdout);print(r.stdout.decode())
