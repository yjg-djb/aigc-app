import pathlib,replica_exec
P=pathlib.Path(__file__).resolve().parent
code=r'''
import pathlib,json,subprocess,uuid,os
root=pathlib.Path('/opt/full-entry-fixture');assert (root/'.owner').read_text()=='0149-full-entry-local-only'
state=json.loads(pathlib.Path('/var/lib/ido-mobile-candidate-v1/state.json').read_bytes());assert state['status']=='stopped' and not state['resources']['container'] and not state['resources']['network']
assert subprocess.check_output(['systemctl','show','ido-mobile-candidate-v1.service','--property=MainPID','--value']).strip()==b'0'
links=[];directory=pathlib.Path('/etc/alternatives');directory.mkdir(mode=0o755,exist_ok=True)
for name in ('iptables','ip6tables','iptables-save','ip6tables-save','iptables-restore','ip6tables-restore'):
 command=pathlib.Path('/usr/sbin')/name;link=directory/name
 if not os.path.lexists(command):command.symlink_to(link)
 assert command.is_symlink() and command.readlink()==link
 target=pathlib.Path('/usr/sbin')/(name.replace('tables','tables-nft'))
 assert target.is_file() and not link.exists() and not link.is_symlink()
 link.symlink_to(target);links.append(dict(link=str(link),target=str(target)))
version=subprocess.check_output(['/usr/sbin/iptables','--version']).decode().strip()
subprocess.run(['systemctl','stop','ido-alipay-signer.service'],check=True,capture_output=True,timeout=60)
subprocess.run(['systemctl','restart','docker.service'],check=True,capture_output=True,timeout=120)
name='fixture-dns-'+uuid.uuid4().hex;label='io.ido.local-dns-probe='+name;network=None;containers=[];proof=None
def docker(args):return subprocess.check_output(['docker',*args],stderr=subprocess.PIPE,timeout=40)
try:
 network=docker(['network','create','--internal','--label',label,name]).decode().strip()
 image='sha256:80e35be3545ec8d2be27de90ead44b31a1f2a93958ff381d482d45639b5c3cea'
 cid=docker(['run','--pull=never','-d','--name',name+'-peer','--network',name,'--network-alias','database-probe','--label',label,'--read-only','--cap-drop','ALL','--entrypoint','node',image,'-e','setTimeout(()=>{},120000)']).decode().strip();containers.append(cid)
 raw=docker(['run','--pull=never','--rm','--network',name,'--read-only','--cap-drop','ALL','--entrypoint','node',image,'-e',"require('node:dns').lookup('database-probe',(e,a)=>{if(e){console.log(e.code);process.exit(1)}console.log(JSON.stringify({resolved:!!a}))})"])
 assert json.loads(raw)['resolved'] is True
 proof=dict(status='local-docker-dns-repaired',version=version,privateAlternativeLinks=links,internalPeerResolved=True,serverActions=0)
finally:
 for cid in containers:
  row=json.loads(docker(['inspect',cid]))[0];assert row['Config']['Labels']['io.ido.local-dns-probe']==name
  docker(['stop','--time','2',cid]);docker(['rm',cid])
 if network:
  row=json.loads(docker(['network','inspect',network]))[0];assert row['Labels']['io.ido.local-dns-probe']==name and not row['Containers'];docker(['network','rm',network])
assert proof is not None;proof['probeCleanupConfirmed']=True;(root/'dns-repair.json').write_text(json.dumps(proof));print(json.dumps(proof))
subprocess.run(['systemctl','start','--no-block','ido-mobile-candidate-v1.service'],check=True,capture_output=True)
'''
r=replica_exec.run(code,timeout=220);(P/'entry-dns-repair.json').write_bytes(r.stdout);(P/'entry-dns-repair.stderr').write_bytes(r.stderr);print(r.stdout.decode(errors='replace'))
if r.returncode:print(r.stderr.decode(errors='replace')[-1800:])
raise SystemExit(r.returncode)
