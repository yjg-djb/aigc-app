"""Remove only three identified failed fixtures after exact inventory review."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess

HERE=Path(__file__).resolve().parent
IDS=['9d3f21eb-4769-466f-98b4-99c9e537b9d5','bc3ad4c4-982e-47a0-94b9-e4acd3070538','8bd55db1-6f19-468d-8a80-0f62c1623ada']
payload={run:json.loads((HERE/('namespace-validation-'+run)/'input-pins.json').read_text())['sourcePins'] for run in IDS}
script=r'''
import dbus,hashlib,json,os,stat,uuid
from pathlib import Path
P=__payload__
bus=dbus.SystemBus();m=dbus.Interface(bus.get_object('org.freedesktop.systemd1','/org/freedesktop/systemd1'),'org.freedesktop.systemd1.Manager')
result=[]
for run,pins in P.items():
    assert str(uuid.UUID(run))==run
    root=Path('/run')/('ido-namespace-probe-'+run)
    try:m.GetUnit(root.name+'.service')
    except dbus.DBusException as e:assert e.get_dbus_name()=='org.freedesktop.systemd1.NoSuchUnit'
    else:raise RuntimeError('OWNED_UNIT_STILL_PRESENT')
    if not os.path.lexists(root):
        result.append(dict(runId=run,unitAbsent=True,directoryAbsentAtCleanup=True,directoryRemovedByThisCall=False,credentialContentsRead=False))
        continue
    s=root.lstat();assert stat.S_ISDIR(s.st_mode) and s.st_uid==0 and stat.S_IMODE(s.st_mode)==0o700
    dirs={'root','root/usr','root/usr/bin','root/usr/lib','root/usr/lib64','root/run','root/run/credentials',
        'root/run/credentials/'+root.name+'.service','root/run/credentials/ido-mobile-candidate-v1.service',
        'root/var','root/var/lib','root/var/lib/ido-mobile-candidate-v1','root/fixture','root/dev','root/proc','root/etc',
        'root/root','root/sys','root/tmp','root/var/tmp'}
    links={'root/lib':'usr/lib','root/lib64':'usr/lib64','root/bin':'usr/bin'}
    regular={'docker-marker','synthetic-credential','root/usr/bin/python3.14','root/usr/bin/docker',
        'root/var/lib/ido-mobile-candidate-v1/probe.json'}|{'root/fixture/'+n for n in pins}
    items=[]
    for parent,children,names in os.walk(root,followlinks=False):
        for name in children+names:
            path=Path(parent)/name;rel=path.relative_to(root).as_posix();st=path.lstat()
            if stat.S_ISLNK(st.st_mode):assert rel in links and os.readlink(path)==links[rel] and st.st_uid==0
            elif stat.S_ISDIR(st.st_mode):assert rel in dirs and st.st_uid in (0,1000,65534)
            else:
                assert stat.S_ISREG(st.st_mode) and st.st_nlink==1 and rel in regular and st.st_uid in (0,65534)
                if rel.startswith('root/fixture/'):
                    expected=pins[path.name];raw=path.read_bytes();assert len(raw)==expected['bytes'] and hashlib.sha256(raw).hexdigest()==expected['sha256']
                elif rel=='synthetic-credential':assert st.st_uid==0 and stat.S_IMODE(st.st_mode)==0o400 and 1<=st.st_size<=4096
                elif rel=='docker-marker':assert path.read_bytes()==b'owned-placeholder-no-docker-execution\n'
                elif rel.startswith('root/usr/bin/'):assert st.st_size==0
                else:assert st.st_size<=4096
            items.append((path,st.st_dev,st.st_ino,st.st_mode))
    for path,dev,ino,mode in sorted(items,key=lambda x:len(x[0].parts),reverse=True):
        st=path.lstat();assert (st.st_dev,st.st_ino,st.st_mode)==(dev,ino,mode)
        if stat.S_ISDIR(mode):path.rmdir()
        else:path.unlink()
    root.rmdir();result.append(dict(runId=run,unitAbsent=True,exactInventoryValidated=True,filesOrDirectoriesRemoved=len(items),directoryRemoved=True,credentialContentsRead=False))
print(json.dumps(dict(status='passed',records=result)))
'''
bootstrap='import json\n__payload__='+repr(payload)+'\n'+script
result=subprocess.run(['C:/Windows/System32/wsl.exe','--distribution','Ubuntu','--user','root','--exec','/usr/bin/python3','-I','-B','-'],input=bootstrap.encode(),capture_output=True,timeout=30)
(HERE/'namespace-failed-cleanup.stdout').write_bytes(result.stdout);(HERE/'namespace-failed-cleanup.stderr').write_bytes(result.stderr)
if result.returncode:raise RuntimeError('OWNED_CLEANUP_REFUSED')
proof=json.loads(result.stdout);(HERE/'namespace-failed-cleanup.json').write_text(json.dumps(proof,indent=2)+'\n');print(json.dumps(proof))
