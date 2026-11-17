import json,pathlib,subprocess
root=pathlib.Path('/opt/replica-fixture')
prior=json.loads((root/'prepare-api152-scope.json').read_bytes());assert prior['exitCode']==1
failure=pathlib.Path(prior['originalResult']['jobPath'])/'candidate/failure.json'
f=json.loads(failure.read_bytes());assert f['code']=='JSONDecodeError' and f['phase']=='inputs' and f['completedBuilds']==[]
bundle=pathlib.Path('/srv/ido-launch0149-execution-f7561ad76208a7a50ff0c0ada1ee29e6e52ae31d985e4bd4e5734b8dd39fa3f2')
with (root/'prepare-cwd.stdout').open('xb') as out,(root/'prepare-cwd.stderr').open('xb') as err:
 r=subprocess.run(['/usr/bin/python3','-I','-B',str(bundle/'host_release_prepare.py'),'prepare-release'],cwd='/',stdout=out,stderr=err,timeout=3000)
v=json.loads((root/'prepare-cwd.stdout').read_bytes())
record={'status':'local-original-prepare-finished','exitCode':r.returncode,'originalResult':v,'localTestHost':True,'liveImageBindingsUseExplicitFixtures':True,'dockerApi':'1.52','cwd':'/','hostEntryExecuted':False,'wholePackageRehearsal':False,'deploymentReady':False}
(root/'prepare-cwd-scope.json').write_text(json.dumps(record));print(json.dumps(record))
raise SystemExit(r.returncode)
