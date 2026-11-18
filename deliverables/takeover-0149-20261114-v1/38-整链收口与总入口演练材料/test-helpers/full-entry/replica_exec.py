"""Local-only scoped transport into the marked nspawn test host."""
import json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent
WSL=['C:/Windows/System32/wsl.exe','-d','IDO-0149-Runtime-Check','-u','root','--exec']
def run(code,*,timeout=300):
 outer='''import json,os,pathlib,subprocess,sys
B=pathlib.Path('/var/lib/ido-0149-replica-20261117-v1')
assert (B/'.owner').read_text()=='0149-host-replica-20261117-v1'
assert os.uname().nodename!='ido-staging-app-01'
p=int(subprocess.check_output(['systemctl','show','ido-0149-replica-20261117-v1.service','--property=MainPID','--value']))
assert p>1 and pathlib.Path(f'/proc/{p}/comm').read_text().strip()=='systemd-nspawn'
children=pathlib.Path(f'/proc/{p}/task/{p}/children').read_text().split()
assert len(children)==1 and pathlib.Path(f'/proc/{children[0]}/comm').read_text().strip()=='systemd'
root=pathlib.Path(f'/proc/{children[0]}/root')
assert os.path.samestat(root.stat(),(B/'root').stat())
cmd=['/usr/bin/nsenter','--target',children[0],'--mount','--uts','--ipc','--net','--pid','--root','--wd=/','/usr/bin/python3','-I','-B','-']
code=CODE
r=subprocess.run(cmd,input=code.encode());raise SystemExit(r.returncode)
'''.replace('CODE',repr('import os,socket;os.chdir("/");assert socket.gethostname()=="ido-staging-app-01"\n'+code))
 return subprocess.run([*WSL,'/usr/bin/python3','-I','-B','-'],input=outer.encode(),capture_output=True,timeout=timeout)
if __name__=='__main__':
 name=sys.argv[1];p=P/name;assert p.is_file() and p.parent==P
 r=run(p.read_text(encoding='utf8'),timeout=3600)
 (P/(p.stem+'.stdout')).write_bytes(r.stdout);(P/(p.stem+'.stderr')).write_bytes(r.stderr)
 print(r.stdout.decode(errors='replace')[-5000:])
 if r.returncode:print(r.stderr.decode(errors='replace')[-1500:])
 raise SystemExit(r.returncode)
