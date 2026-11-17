"""Install fixed downloaded wheels only inside the marked local replica."""
import pathlib,subprocess,json,replica_exec
P=pathlib.Path(__file__).resolve().parent
outer=r'''
import pathlib,zipfile,stat,hashlib,json,os
B=pathlib.Path('/var/lib/ido-0149-replica-20261117-v1');assert (B/'.owner').read_text()=='0149-host-replica-20261117-v1'
assert os.uname().nodename!='ido-staging-app-01'
P=pathlib.Path('/mnt/c/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp/0149-step4-completion-20261117-v1')
target=B/'root/opt/python312/lib/python3.12/site-packages';assert target.is_dir() and not target.is_symlink()
names=['cryptography-50.0.2-cp311-abi3-manylinux_2_28_x86_64.whl','cffi-2.1.1-cp312-cp312-manylinux2014_x86_64.manylinux_2_17_x86_64.whl','pycparser-3.12-py3-none-any.whl'];rows=[]
for name in names:
 wheel=P/'entry-python-wheels'/name;raw=wheel.read_bytes()
 with zipfile.ZipFile(wheel) as z:
  members=z.infolist();assert sum(m.file_size for m in members)<60*1024*1024
  assert len({m.filename for m in members})==len(members)
  for m in members:
   n=pathlib.PurePosixPath(m.filename);assert not n.is_absolute() and '..' not in n.parts and '\\' not in m.filename and ':' not in m.filename and not stat.S_ISLNK(m.external_attr>>16)
   assert '.data' not in n.parts[0]
   if m.is_dir():continue
   out=target/n;assert target in out.parents and not any(p.is_symlink() for p in [out,*out.parents] if p==target or target in p.parents)
   content=z.read(m);out.parent.mkdir(parents=True,exist_ok=True,mode=0o755)
   if out.exists():assert out.read_bytes()==content
   else:
    with out.open('xb') as f:f.write(content)
    out.chmod(0o644)
 rows.append(dict(name=name,bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest()))
print(json.dumps(dict(status='test-replica-crypto-installed',wheels=rows,serverActions=0)))
'''
r=subprocess.run([*replica_exec.WSL,'/usr/bin/python3','-I','-B','-'],input=outer.encode(),capture_output=True,timeout=90)
(P/'entry-crypto-install.stdout').write_bytes(r.stdout);(P/'entry-crypto-install.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1600:]
print(r.stdout.decode())
r=replica_exec.run("import cryptography,json,os\nfrom cryptography.hazmat.primitives.ciphers.aead import AESGCM\nfrom cryptography.hazmat.primitives.asymmetric import rsa,padding\nfrom cryptography.hazmat.primitives import hashes\nc=AESGCM(os.urandom(32));n=os.urandom(12);assert c.decrypt(n,c.encrypt(n,b'local',None),None)==b'local'\nk=rsa.generate_private_key(public_exponent=65537,key_size=2048);s=k.sign(b'local',padding.PKCS1v15(),hashes.SHA256());k.public_key().verify(s,b'local',padding.PKCS1v15(),hashes.SHA256())\nprint(json.dumps(dict(status='native-crypto-verified',version=cryptography.__version__,aes=True,rsa=True)))")
(P/'entry-crypto-check.json').write_bytes(r.stdout);assert r.returncode==0,r.stderr.decode(errors='replace')[-1600:];print(r.stdout.decode())
