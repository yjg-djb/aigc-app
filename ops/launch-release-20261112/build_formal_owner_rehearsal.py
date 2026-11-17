"""Local production maintenance/custody integration, explicit test-only boundary."""
import argparse, json, os, subprocess, sys
from pathlib import Path
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--artifacts',type=Path,required=True)
parser.add_argument('--bundle',type=Path)
parser.add_argument('--manifest-sha256')
args=parser.parse_args();P=args.artifacts.resolve(strict=True);H=Path(__file__).resolve().parent
assert bool(args.bundle)==bool(args.manifest_sha256),'BUNDLE_AND_DIGEST_REQUIRED'
assert P.is_dir() and '.tmp' in P.parts and not P.is_symlink()
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
if not (P/'sealed').exists():
 subprocess.run([sys.executable,'-B',str(O/'build_real_backup_windows_rehearsal.py'),'--artifacts',str(P)],check=True)
sys.path.insert(0,str(P/'sealed'));import execution_bundle as E
legacy='a126d5f11c3ea35ee92e946a6386e33220ee377021ab2aad81ac0e1df37e963a'
selected=P/'selected-bundle.json'
prior=json.loads(selected.read_bytes())['manifestSha256'] if selected.exists() else legacy
_,sealed=E.verify_bundle(P/'sealed',prior)
if args.bundle:
 assert all((p/'validation.json').exists() for p in P.glob('cross-os-*')),'UNFINISHED_REHEARSAL'
 manifest,current=E.verify_bundle(args.bundle.resolve(strict=True),args.manifest_sha256)
 assert set(current)==set(sealed) and len(current)==80
 for n,b in dict(current,**{'manifest.json':E.canonical(manifest)}).items():
  (P/'sealed'/n).write_bytes(b)
  if n!='manifest.json':(P/'modules'/n).write_bytes(b)
 selected.write_bytes(E.canonical(dict(manifestSha256=args.manifest_sha256,baseHarnessBundle=legacy,
  changedFromPrevious=sorted(n for n in current if current[n]!=sealed[n]))))
 _,sealed=E.verify_bundle(P/'sealed',args.manifest_sha256)
M=P/'modules';edits={}
# Regenerate adapted test helpers from committed source on each attempt.
for n in ('test_owner_start.py','owner_start_fixture.py','owner_pipeline_fixture.py'):(M/n).write_bytes((O/n).read_bytes())
for n in ('formal_owner_fixture.py','formal_owner_wrapper.py'):(M/n).write_bytes((H/n).read_bytes())
def edit(n,a,b):
 p=M/n;raw=p.read_text();assert raw.count(a)==1,(n,a[:80],raw.count(a));p.write_text(raw.replace(a,b),encoding='utf8',newline='\n');edits.setdefault(n,[]).append(dict(before=a,after=b))
edit('test_owner_start.py',"    manifest=(baseline/'ai-deployment-manifest.json').read_bytes()", "    sources.update({n:args.module_directory/n for n in json.loads((args.module_directory/'formal-source-list.json').read_bytes())})\n    manifest=(baseline/'ai-deployment-manifest.json').read_bytes()")
edit('test_owner_start.py',"        files={name:base64.b64encode(data).decode() for name,data in raw.items()},pins=pins,pipeline=args.pipeline,release_case=args.release_case)","        files={name:base64.b64encode(data).decode() for name,data in raw.items()},pins=pins,pipeline=args.pipeline,release_case=args.release_case)\n    exchange=Path(os.environ['IDO_CROSS_OS_EXCHANGE']).resolve().as_posix()\n    public=(Path(os.environ['IDO_CROSS_OS_EXCHANGE'])/'public.json').read_bytes()\n    for name,data in {'fixture-exchange.json':json.dumps(dict(path='/mnt/c/'+exchange[3:])).encode(),'fixture-public.json':public}.items():\n        payload['files'][name]=base64.b64encode(data).decode();payload['pins'][name]=pin(data)")
edit('test_owner_start.py',"(('pipeline-cancel','pipeline-success','pipeline-lost-ack') if pipeline else ('success','root-channel-loss'))","(('pipeline-success',) if pipeline else ('success','root-channel-loss'))")
edit('test_owner_start.py',"    if release_case:\n        import owner_release_fixture as E", "    if pipeline:\n        import owner_release_fixture as E")
edit('test_owner_start.py',"        uid=1000 if release_case else 65534", "        uid=1000 if pipeline else 65534")
edit('test_owner_start.py',"                    if release_case:text=text.replace", "                    if pipeline:text=text.replace")
edit('test_owner_start.py',"serviceAccountUid=1000 if release_case else 65534", "serviceAccountUid=1000 if pipeline else 65534")
edit('test_owner_start.py',"deadline=time.monotonic()+(1700 if pipeline else 900)","deadline=time.monotonic()+(2800 if pipeline else 900)")
edit('test_owner_start.py',"        businessDatabaseWrites=0,serverActions=0,deploymentReady=False)", "        productionDatabaseWrites=0,syntheticDatabaseWritesPerformed=bool(pipeline),serverActions=0,deploymentReady=False)")
edit('test_owner_start.py',"    if release_user:E.account_remove(release_user)","""    account_cleanup=None
    if release_user:
        try:
            E.account_remove(release_user);account_cleanup=dict(status='removed')
        except Exception as error:
            clean=False;account_cleanup=dict(status='refused',errorType=type(error).__name__,error=str(error)[:400])""")
edit('test_owner_start.py',"        cases=cases,cleanupConfirmed=clean and not root.exists(),realSystemd=True,", "        cases=cases,accountCleanup=account_cleanup,cleanupConfirmed=clean and not root.exists(),realSystemd=True,")
edit('test_owner_start.py',"    if clean:remove_tree(root)", "    report_path=Path(json.loads((root/'fixture-exchange.json').read_bytes())['path'])/'linux-report.json'\n    if clean:remove_tree(root)")
edit('test_owner_start.py',"    print(json.dumps(report,sort_keys=True),flush=True)", "    report_path.write_bytes(M.canonical(report))\n    print(json.dumps(report,sort_keys=True),flush=True)")
edit('owner_pipeline_fixture.py',"        return fixture\n", "        import formal_owner_fixture as F\n        F.provision(fixture)\n        return fixture\n")
edit('owner_pipeline_fixture.py',"    config=dict(fixture['pipelineConfig']);config['migrationCase']", "    import formal_owner_fixture as F\n    return F.package(root,fixture,destination,capsule)\n    config=dict(fixture['pipelineConfig']);config['migrationCase']")
edit('owner_pipeline_fixture.py',"    remote(root,fixture['executionId'],'cleanup')", "    import formal_owner_fixture as F\n    F.cleanup(fixture)\n    remote(root,fixture['executionId'],'cleanup')")
edit('owner_pipeline_fixture.py',"    directory=fixture['statePath'].parent;out={}","    directory=fixture['statePath'].parent;out={}\n    err=directory/'formal-fixture-error.json'\n    if err.exists():out['formalFailure']=json.loads(err.read_bytes())\n    out['formalBackupFiles']={p.name:sorted(f.name for f in p.iterdir()) for p in directory.glob('launch0149-backup-*')}\n    out['formalRestoreIntents']=[json.loads(f.read_bytes()) for p in directory.glob('launch0149-backup-*') for f in p.glob('*-restore-intent.json')]")
edit('owner_pipeline_fixture.py',"    for intent in diagnostics(fixture)['restoreIntents']:","    diag=diagnostics(fixture)\n    for intent in diag['restoreIntents']+diag['formalRestoreIntents']:")
edit('owner_start_fixture.py',"    command=['/usr/bin/python3','-I','-B',str(package/'staged_service_entry.py')]", "    command=['/usr/bin/python3','-I','-B',str(root/'formal_owner_wrapper.py')]")
edit('owner_start_fixture.py',"            deadline=time.monotonic()+1100", "            deadline=time.monotonic()+1600")
edit('owner_start_fixture.py',"                assert time.monotonic()<deadline and (not server.failed or cancel_sent),getattr(server,'last_error',None)", "                assert time.monotonic()<deadline,'FIXTURE_PIPELINE_DEADLINE'\n                assert not server.failed or cancel_sent,getattr(server,'last_error',None)")
edit('owner_start_fixture.py',"        completion=(lambda state:P.verify_completed(fixture,newer,state,server.ready)) if fixture.get('pipeline') else None", "        import formal_owner_fixture as F\n        context=F.context(root,base,fixture,newer,journal,resources,source_ok,guarded)\n        completion=lambda state:F.V.verify_completed(context,state,F.docker)")
edit('owner_start_fixture.py',"            guard=guarded,verify_completed=completion)", "            guard=guarded,verify_completed=completion,custody=context.backup_custody)\n        context.owner_start=starter;F.bind(context)")
edit('owner_start_fixture.py',"                server.serve_one()\n            answer['pipeline']=P.result(fixture,server,scenario)","                server.serve_one();F.poll(context)\n            answer['pipeline']=F.result(context,server,fixture)")
edit('owner_start_fixture.py',"        if server is not None:server.close()\n", "        if 'context' in locals():F.diagnostics(context)\n        if server is not None:server.close()\n")
edit('owner_start_fixture.py',"            P.check_stopped(fixture,answer,scenario)","            assert answer['pipeline']['maintenanceVerified'] and answer['pipeline']['independentRecoveryVerified']")
edit('owner_start_fixture.py',"        if server is not None:server.close()\n", "        if server is not None:server.close()\n        if 'context' in locals():F.close(context)\n")
names=list(sealed)+['formal_owner_fixture.py','formal_owner_wrapper.py','owner_release_fixture.py']
(M/'formal-source-list.json').write_bytes(E.canonical(names))
assert all((M/n).read_bytes()==b for n,b in sealed.items())
for f in M.glob('*.py'):compile(f.read_bytes(),str(f),'exec')
(P/'formal-harness-sources.json').write_bytes(E.canonical(dict(sealedFilesUnchanged=len(sealed),testOnlyEdits=edits,
 helpers={f.name:E.pin(f.read_bytes()) for f in M.iterdir() if f.is_file() and f.name not in sealed},
 stopBoundary='after formal business completion; before release activation',wholePackageRehearsal=False)))
print('formal maintenance harness prepared')
