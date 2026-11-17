import json,subprocess,sys,shutil
from pathlib import Path
import argparse
parser=argparse.ArgumentParser(description='Local formal activation chain; synthetic old-host prelude, not complete host-entry acceptance')
parser.add_argument('--artifacts',type=Path,required=True)
parser.add_argument('--bundle',type=Path,required=True)
parser.add_argument('--manifest-sha256',required=True)
args=parser.parse_args();O=Path(__file__).resolve().parent
H=args.artifacts.resolve(strict=True)
assert H.is_dir() and '.tmp' in H.parts and not H.is_symlink()
assert not any(not (p/'validation.json').exists() for p in H.glob('cross-os-*')),'UNFINISHED_REHEARSAL'
P=H
subprocess.run([sys.executable,'-B',str(O/'build_formal_owner_rehearsal.py'),'--artifacts',str(H),
 '--bundle',str(args.bundle.resolve(strict=True)),'--manifest-sha256',args.manifest_sha256],check=True)
M=H/'modules';edits={}
shutil.copyfile(O/'owner_release_fixture.py',M/'owner_release_fixture.py')
def edit(n,a,b):
 f=M/n;r=f.read_text();assert r.count(a)==1,(n,a[:100],r.count(a));f.write_text(r.replace(a,b),encoding='utf8',newline='\n');edits.setdefault(n,[]).append(dict(before=a,after=b))
shutil.copyfile(O/'formal_activation_fixture.py',M/'formal_activation_fixture.py')
shutil.copyfile(O/'formal_timing_fixture.py',M/'formal_timing_fixture.py')
# Release mode includes the existing real root systemd process/stop guardian.
edit('test_owner_start.py',"            if release_case:E.select(fixture,base,names,release_user,scenario)","""            if release_case:
                E.select(fixture,base,names,release_user,scenario)
                fixture['release']['guardianUnit']='ido-launch0149-guardian-'+uuid.UUID(plan['operationId']).hex+'.service'
                fixture['activationActor']=str(uuid.uuid4())""")
edit('formal_owner_fixture.py'," # The owner capsule is EXACT formal closure, with no test module inside it."," fixture['pipelineConfig']['fixtureRelease']=dict(fixture['release'],actor=fixture['activationActor'])\n # The owner capsule is EXACT formal closure, with no test module inside it.")
edit('owner_start_fixture.py',"return E.continue_release(root,base,fixture,newer,names,journal,transition,server,source_ok,resources,answer)","import formal_activation_fixture as FA\n            return FA.continue_release(context,root,base,fixture,newer,names,journal,transition,server,source_ok,resources,answer)")
edit('owner_start_fixture.py',"manifest=dict(destination=str(target),newTemplateSha256=pin,files=", "manifest=dict(apiSourceCommit=M.SOURCE,destination=str(target),newTemplateSha256=pin,files=")
# The owner package remains formal v2. Remove only the previous finite test stop.
edit('formal_owner_wrapper.py','   n.F.finish=boundary',"""   release=config['fixtureRelease']
   n.F.endpoint=lambda operation: Path(release['endpoint'])
   n.F.A.MAIN=release['ownerUnit'];n.F.A.SERVICE_USER=release['user']""")
edit('formal_owner_wrapper.py','     R.seed(owner,seedengine,config,helpers)',"""     R.seed(owner,seedengine,config,helpers)
     actor=release['actor'];assert str(__import__('uuid').UUID(actor))==actor
     env=owner.plan['compose']['services']['app-db']['environment']
     sql=("INSERT INTO profiles(id,identity_issuer,identity_subject,display_name,account_domain) VALUES ('"+actor+"','https://synthetic.invalid','"+actor+"','Formal activation fixture','platform');"
       "INSERT INTO management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) VALUES ('"+actor+"','platform','https://synthetic.invalid','"+actor+"','Formal activation fixture');"
       "INSERT INTO platform_admin_role_assignments(user_id,role,status,assigned_by,reason) VALUES ('"+actor+"','super_admin','active','"+actor+"','Isolated activation fixture');")
     owner.D.bounded_command(['container','exec',owner.report()['databaseIds']['app-db'],'psql','-X','-v','ON_ERROR_STOP=1','-U',env['POSTGRES_USER'],'-d',env['POSTGRES_DB'],'-c',sql])""")
edit('owner_release_fixture.py',"accepted=base/'deployment/guardian/lease-released.json'", "accepted=base/'deployment'/('guardian-'+plan['operationId'])/'lease-released.json'")
edit('owner_release_fixture.py',"stopped=json.loads((base/'deployment/guardian/stop-result.json').read_bytes())", "stopped=json.loads((base/'deployment'/('guardian-'+plan['operationId'])/'stop-result.json').read_bytes())")
edit('owner_release_fixture.py',"try:raw=read(base/'deployment/guardian/arm.json',0o400,16384)","try:raw=read(base/'deployment'/('guardian-'+operation)/'arm.json',0o400,16384)")
edit('owner_release_fixture.py',"* (base/'deployment').glob('runtime-control-*'),base/'deployment/guardian']:","* (base/'deployment').glob('runtime-control-*'),* (base/'deployment').glob('guardian-*')]:")
edit('owner_release_fixture.py',"    bridge=fixture.pop('_bridge',None)","    import formal_activation_fixture as FA\n    FA.cleanup_tasks(fixture)\n    bridge=fixture.pop('_bridge',None)")
names=json.loads((M/'formal-source-list.json').read_bytes());names.extend(['formal_activation_fixture.py','formal_timing_fixture.py']);(M/'formal-source-list.json').write_text(json.dumps(names))
# Preserve non-secret activation records before the fixture's exact cleanup.
edit('formal_owner_fixture.py',"records={}\n for name in names:","names.extend(p.relative_to(state).as_posix() for p in state.glob('launch0149-activation-'+token+'/*.json'))\n names.append('launch0149-release-'+token+'.json')\n records={}\n for name in names:")
runner=(O/'run_formal_owner_rehearsal.py').read_text().replace("'--pipeline'],env=env", "'--pipeline','--release-case','release-success'],env=env")
assert runner!=(O/'run_formal_owner_rehearsal.py').read_text()
(H/'run_formal_activation_rehearsal.py').write_text(runner,encoding='utf8',newline='\n')
sys.path.insert(0,str(H/'sealed'));import execution_bundle as B
manifest,files=B.verify_bundle(H/'sealed',args.manifest_sha256)
assert all((M/n).read_bytes()==b for n,b in files.items())
for f in M.glob('*.py'):compile(f.read_bytes(),str(f),'exec')
(H/'activation-harness-sources.json').write_bytes(B.canonical(dict(formalFilesUnchanged=80,testOnlyEdits=edits,
 helpers={f.name:B.pin(f.read_bytes()) for f in M.iterdir() if f.is_file() and f.name not in files},
 hostEntryExecuted=False,fullHostPreparation=False,syntheticOldHostPrelude=True,
 certbotHook='nonexecuted local external dependency',wholePackageRehearsal=False)))
print('formal activation harness prepared, 80 production files unchanged')
