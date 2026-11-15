import json,subprocess
from pathlib import Path
run='14d772286bc14a308b6d68ddc823a090';name='ido-management-restore-'+run+'-app'
def docker(args):
 p=subprocess.run(['docker','--context','desktop-linux',*args],capture_output=True,timeout=30);assert p.returncode==0,p.stderr[:100];return p.stdout
v=json.loads(docker(['container','inspect',name]))[0];h=v['HostConfig']
assert v['Name']=='/'+name and v['Config']['Labels']['io.ido.management-backup-rehearsal']==run
assert v['Image']=='sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b'
assert h['NetworkMode']=='none' and not h['Binds'] and not h['PortBindings']
assert set(h['Tmpfs'])=={'/var/lib/postgresql/data','/var/run/postgresql','/tmp'}
docker(['container','rm','-f',v['Id']]);assert not docker(['container','ls','-aq','--filter','name=^/'+name+'$']).strip()
out=Path(__file__).resolve().parents[1]/'owner-start-eb7446f81d274105875947d470792af8/post-failure-cleanup.json'
proof=dict(status='temporary-restore-confirmed-removed',name=name,originalRehearsalPassed=False,
 originalCleanupFlagScopeIncomplete=True,cause='systemd-killed-main-before-fixture-finalizer',serverActions=0)
out.write_text(json.dumps(proof,indent=2)+'\n',encoding='utf8');print(json.dumps(proof))
