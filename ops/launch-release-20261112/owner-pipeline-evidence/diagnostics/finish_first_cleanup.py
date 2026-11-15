import base64,json,subprocess
from pathlib import Path
ID='0c28f427fbfb4560b6d8628843e367f8';RID='2b921abcd47242fb9d9d52c93b611a11';RUN='5203cf7c023c44de91d643da96247f94'
def docker(args,data=None):
 r=subprocess.run(['docker','--context','desktop-linux',*args],input=data,capture_output=True,timeout=60)
 assert r.returncode==0,r.stderr[:300];return r.stdout
source=Path(__file__).with_name('test_real_services.py').read_bytes()
script='import base64,pathlib\ng={"__name__":"fixture_cleanup"}\nexec(compile(base64.b64decode('+repr(base64.b64encode(source).decode())+'),"fixture.py","exec"),g)\n'
script+='assert not pathlib.Path("/host-opt/ido-owner-runtime-'+RID+'").exists()\ng["cleanup_linux"]('+repr(ID)+')\n'
image='sha256:090187528e6abd8958f0c658590f8dea69bfbd17186eccbb13b0a75f06b224fe'
docker(['run','--rm','--pull=never','--network=none','--read-only','-i','--mount','type=bind,src=/opt,dst=/host-opt',image,'python','-B','-'],script.encode())
script='ID='+repr(ID)+'\nRID='+repr(RID)+'''\nfrom pathlib import Path
assert not (Path('/opt')/('ido-owner-runtime-'+RID)).exists()
p=Path('/opt')/('ido-services-test-'+ID);assert p.resolve()==p and p.parent==Path('/opt')
assert set(f.name for f in p.iterdir())=={'.fixture-owner','tls.json'} and (p/'.fixture-owner').read_text()==ID
for f in p.iterdir():assert f.is_file() and not f.is_symlink() and f.stat().st_uid==0;f.unlink()
p.rmdir()
'''
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=30)
assert r.returncode==0,r.stderr[-300:]
for kind in ('container','network','volume'):
 assert not docker([kind,'ls',*(['-a'] if kind=='container' else []),'-q','--filter','label=io.ido.mobile-candidate-deployment='+ID]).strip()
assert not docker(['container','ls','-aq','--filter','name=ido-management-restore-'+RUN]).strip()
proof=dict(status='failed-attempt-test-resources-removed',originalRehearsalPassed=False,executionId=ID,
 businessSourceVolumes=False,serverActions=0,containersNetworksTestVolumesAbsent=True,publicDirectoriesAbsent=True,syntheticCredentialsRemoved=True,
 firstCleanupStoppedAt='external-cleanup-module-main-guard',completionUsesImportedCleanupFunction=True)
out=Path(__file__).resolve().parents[1]/'owner-start-81b975187cff4923a0b9ad594307af49/post-failure-cleanup.json'
out.write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8');print(json.dumps(proof))
