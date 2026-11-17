"""Local-only cold copy of synthetic DB volumes for repeatable package fault cases.

This never counts as the release's encrypted backup/restore acceptance.
"""
import pathlib,json,time,replica_exec
P=pathlib.Path(__file__).resolve().parent;run=P/'full-host-entry-443c276a729c4beaa4f7640e1eba3960'
deadline=time.monotonic()+1400
while time.monotonic()<deadline:
 try:d=json.loads((run/'latest.json').read_bytes())
 except (FileNotFoundError,json.JSONDecodeError):time.sleep(2);continue
 rev=d['maintenance'].get('revision',0)
 if rev>=6:break
 if (run/'validation.json').exists():raise SystemExit('normal run ended before cold-copy point')
 time.sleep(2)
assert 6<=rev<10,'cold-copy point missed'
code=r'''
import pathlib,json,subprocess,shutil,hashlib,os,stat
f=pathlib.Path('/opt/full-entry-fixture');assert (f/'.owner').read_text()=='0149-full-entry-local-only'
sp=pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json');raw=sp.read_bytes();s=json.loads(raw)
assert s['status']=='stopped' and s['pending'] is None and s['resources']['container']==s['resources']['network']=={}
assert s['runtimeTemplateSha256']=='112e5560e80ffc6459b27ff13f315f5c48ef8b70c4951525f1f566a274755c85'
names=s['resources']['volume'];assert set(names)=={'app-db','identity-db'}
def no_consumers():
 for name in names.values():assert subprocess.check_output(['docker','ps','-aq','--filter','volume='+name]).strip()==b''
no_consumers();target=f/'cold-database-baseline';assert not target.exists();target.mkdir(mode=0o700)
report=dict(status='copying',scope='synthetic-local-cold-volumes-only',serverActions=0,productionBackupEvidence=False,volumes={})
for role,name in names.items():
 assert name=='ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-'+role
 rows=json.loads(subprocess.check_output(['docker','volume','inspect',name]));assert len(rows)==1 and rows[0]['Name']==name
 source=pathlib.Path(rows[0]['Mountpoint']);assert source==pathlib.Path('/var/lib/docker/volumes')/name/'_data' and source.resolve()==source
 assert not (source/'postmaster.pid').exists()
 def inventory(root):
  result={}
  for p in root.rglob('*'):
   st=p.lstat();assert not p.is_symlink() and (stat.S_ISREG(st.st_mode) or stat.S_ISDIR(st.st_mode))
   result[p.relative_to(root).as_posix()]=dict(mode=stat.S_IMODE(st.st_mode),uid=st.st_uid,gid=st.st_gid,bytes=st.st_size if p.is_file() else 0,sha256=hashlib.sha256(p.read_bytes()).hexdigest() if p.is_file() else None)
  return result
 before=inventory(source);dest=target/role
 shutil.copytree(source,dest,copy_function=shutil.copy2)
 for p in [dest,*dest.rglob('*')]:
  original=source/p.relative_to(dest);st=original.lstat();os.chown(p,st.st_uid,st.st_gid)
 assert inventory(dest)==before==inventory(source)
 report['volumes'][role]=dict(name=name,files=len(before),inventorySha256=hashlib.sha256(json.dumps(before,sort_keys=True).encode()).hexdigest())
 (target/(role+'-inventory.json')).write_text(json.dumps(before,sort_keys=True));(target/(role+'-inventory.json')).chmod(0o600)
no_consumers();assert sp.read_bytes()==raw
(target/'owner-state.json').write_bytes(raw);(target/'owner-state.json').chmod(0o600)
report.update(status='local-cold-baseline-saved',ownerStateStable=True,consumersAbsentBeforeAndAfter=True)
(target/'receipt.json').write_text(json.dumps(report));(target/'receipt.json').chmod(0o600)
print(json.dumps(report))
'''
r=replica_exec.run(code,timeout=90);(P/'local-fault-cold-baseline.json').write_bytes(r.stdout);(P/'local-fault-cold-baseline.stderr').write_bytes(r.stderr)
assert r.returncode==0,r.stderr.decode(errors='replace')[-1500:]
print(r.stdout.decode())
