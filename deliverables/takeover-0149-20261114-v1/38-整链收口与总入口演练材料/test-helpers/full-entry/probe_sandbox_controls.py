import pathlib,ast,json,replica_exec
P=pathlib.Path(__file__).resolve().parent
tree=ast.parse((P/'probe_entry_controls.py').read_text());code=ast.literal_eval(next(n.value for n in tree.body if isinstance(n,ast.Assign) and n.targets[0].id=='code'))
inner='source='+repr(code)+'\n'+r'''
import pathlib,subprocess,json,uuid
folder=pathlib.Path('/opt/full-entry-fixture');assert (folder/'.owner').read_text()=='0149-full-entry-local-only'
script=folder/('sandbox-controls-probe-'+uuid.uuid4().hex+'.py')
with script.open('x') as f:f.write(source)
script.chmod(0o400)
unit='ido-local-controls-probe-'+uuid.uuid4().hex
args=['systemd-run','--quiet','--wait','--pipe','--collect','--unit='+unit]
for value in ('User=root','Group=root','NoNewPrivileges=yes','PrivateTmp=yes','ProtectHome=yes','ProtectSystem=strict','BindReadOnlyPaths=/var/tmp/ido-unified-images-e6a90734c394-r2 /var/tmp/ido-ai-quota-api-20261110-v1 /var/tmp/ido-creation-display-api-20261111-v1','ReadWritePaths=/var/lib /srv/ido-mobile-candidate-v1 /etc/systemd/system /etc/ido-account-deletion /run'):
 args+=['--property='+value]
r=subprocess.run(args+['/usr/bin/python3','-I','-B',str(script)],capture_output=True,timeout=120)
print(json.dumps(dict(exitCode=r.returncode,result=json.loads(r.stdout) if r.stdout else None)))
'''
r=replica_exec.run(inner,timeout=150);(P/'entry-sandbox-controls-fixed.json').write_bytes(r.stdout);print(r.stdout.decode(errors='replace'));assert r.returncode==0,r.stderr.decode(errors='replace')[-1000:]
