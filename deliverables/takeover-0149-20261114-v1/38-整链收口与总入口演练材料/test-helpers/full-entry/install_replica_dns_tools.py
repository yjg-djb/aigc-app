import pathlib,subprocess,json
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,subprocess,json,hashlib
B=pathlib.Path('/var/lib/ido-0149-replica-20261117-v1');assert (B/'.owner').read_text()=='0149-host-replica-20261117-v1'
target=B/'tools/dns-packages';target.mkdir(mode=0o700)
packages=['iptables','libxtables12','libnftnl11','libnfnetlink0','libmnl0']
r=subprocess.run(['apt-get','download',*packages],cwd=target,capture_output=True,timeout=120)
assert r.returncode==0,'LOCAL_DNS_PACKAGE_DOWNLOAD_FAILED'
rows=[]
for p in sorted(target.glob('*.deb')):
 package=subprocess.check_output(['dpkg-deb','--field',str(p),'Package']).decode().strip();assert package in packages
 version=subprocess.check_output(['dpkg-deb','--field',str(p),'Version']).decode().strip()
 subprocess.run(['dpkg-deb','--extract',str(p),str(B/'root')],check=True,capture_output=True)
 rows.append(dict(package=package,version=version,sha256=hashlib.sha256(p.read_bytes()).hexdigest()))
assert len(rows)==5
print(json.dumps(dict(status='dns-tools-extracted-only-in-private-replica',packages=rows,hostPackagesInstalled=0,serverActions=0)))
'''
r=subprocess.run(['C:/Windows/System32/wsl.exe','-d','Ubuntu','-u','root','--exec','/usr/bin/python3','-I','-B','-'],input=code.encode(),capture_output=True,timeout=160)
(P/'entry-dns-tools.json').write_bytes(r.stdout);(P/'entry-dns-tools.stderr').write_bytes(r.stderr);print(r.stdout.decode(errors='replace'))
if r.returncode:print(r.stderr.decode(errors='replace')[-1300:])
raise SystemExit(r.returncode)
