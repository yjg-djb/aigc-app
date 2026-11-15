import base64,json,subprocess,uuid
from pathlib import Path
p=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
data={n:base64.b64encode((p/n).read_bytes()).decode() for n in ('host_unit_control.py','cooperative_unit_control.py','maintenance_journal.py','deployment_lease.py')}
script='FILES='+repr(data)+'\nID='+repr(uuid.uuid4().hex)+'''
import base64,os,pathlib,sys,json
r=pathlib.Path('/run/ido-unit-probe-'+ID);r.mkdir(mode=0o700)
for n,b in FILES.items():(r/n).write_bytes(base64.b64decode(b))
sys.path.insert(0,str(r));import host_unit_control as H
n='ido-unit-probe-'+ID+'.service';u=H.SYSTEMD/n;d=pathlib.Path(str(u)+'.d')
try:
 H.new_file(u,b'[Service]\\nType=exec\\nUser=nobody\\nGroup=nogroup\\nExecStart=/usr/bin/sleep 600\\n',0o644)
 H.command(['/usr/bin/systemctl','daemon-reload']);before=H.configuration(n)
 d.mkdir();H.new_file(r/'credential',b'{}',0o400)
 H.new_file(d/'zz-0149-owner.conf',('[Service]\\nLoadCredential=runtime:'+str(r/'credential')+'\\nWatchdogSec=300\\nNotifyAccess=main\\n').encode(),0o644)
 H.command(['/usr/bin/systemctl','daemon-reload']);after=H.configuration(n)
 H.command(['/usr/bin/systemctl','start',n]);active=H.configuration(n)
 print(json.dumps(dict(before=before,after=after,active=active,unitBytes=H.read(d/'zz-0149-owner.conf').decode(),raw=H.command(['/usr/bin/systemctl','show','--property=WatchdogUSec,ExecStart,User',n]).decode())))
finally:
 H.command(['/usr/bin/systemctl','stop',n])
 if d.exists():
  (d/'zz-0149-owner.conf').unlink();d.rmdir()
 u.unlink();H.command(['/usr/bin/systemctl','daemon-reload'])
 for f in r.iterdir():assert f.is_file() and not f.is_symlink();f.unlink()
 r.rmdir()
'''
r=subprocess.run(['wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=30)
out=Path(__file__).with_name('unit-dependency-probe.json');out.write_bytes(r.stdout)
print(r.stdout.decode(errors='replace'));print('exit',r.returncode)
if r.returncode:print(r.stderr.decode(errors='replace').encode('ascii','backslashreplace').decode())
assert r.returncode==0
