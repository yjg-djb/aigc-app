import base64,json,subprocess,uuid
from pathlib import Path
P=Path(__file__).resolve().parent
files={n:base64.b64encode((P/n).read_bytes()).decode() for n in ('host_unit_control.py','cooperative_unit_control.py','maintenance_journal.py')}
job='ido-watchdog-'+uuid.uuid4().hex
code=r'''
import base64,json,os,pathlib,shutil,subprocess,sys,time
p=json.loads(base64.b64decode(PAYLOAD));root=pathlib.Path('/run')/p['job'];unit=pathlib.Path('/etc/systemd/system')/(p['job']+'.service')
assert os.geteuid()==0 and not root.exists() and not unit.exists()
root.mkdir(mode=0o700)
for name,data in p['files'].items():(root/name).write_bytes(base64.b64decode(data))
sys.path.insert(0,str(root));import host_unit_control as H;import cooperative_unit_control as C
runner=root/'notify.py';runner.write_text("import os,socket,time\ns=socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM)\ns.connect(os.environ['NOTIFY_SOCKET'])\ns.send(b'READY=1')\nwhile True:s.send(b'WATCHDOG=1');time.sleep(1)\n")
unit.write_text('[Service]\nType=notify\nNotifyAccess=main\nWatchdogSec=10\nTimeoutStopSec=3\nExecStart=/usr/bin/python3 -I -B '+str(runner)+'\n')
def ctl(*args):subprocess.run(['/usr/bin/systemctl','--no-pager',*args],check=True,capture_output=True,timeout=20)
report={}
try:
 ctl('daemon-reload');ctl('start',unit.name);before=H.configuration(unit.name)
 ctl('stop',unit.name);assert C.drained(C.observe(unit.name));after=H.configuration(unit.name)
 report=dict(before=before['service']['WatchdogUSec'],after=after['service']['WatchdogUSec'],drained=True,configurationEqual=before==after)
finally:
 ctl('stop',unit.name);assert C.drained(C.observe(unit.name));unit.unlink();ctl('daemon-reload')
 assert root.resolve()==root and root.parent==pathlib.Path('/run') and root.name==p['job'];shutil.rmtree(root)
report.update(localOnly=True,cleanupConfirmed=not root.exists() and not unit.exists());print(json.dumps(report))
'''
script='PAYLOAD='+repr(base64.b64encode(json.dumps(dict(job=job,files=files)).encode()).decode())+'\n'+code
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=script.encode(),capture_output=True,timeout=90)
(P/'watchdog.stdout').write_bytes(r.stdout);(P/'watchdog.stderr').write_bytes(r.stderr)
rows=[json.loads(x) for x in r.stdout.splitlines() if x.startswith(b'{')];assert r.returncode==0 and len(rows)==1,(r.returncode,r.stderr[-300:])
(P/'watchdog-proof.json').write_text(json.dumps(rows[0],indent=2)+'\n',encoding='utf8');print(json.dumps(rows[0]))
