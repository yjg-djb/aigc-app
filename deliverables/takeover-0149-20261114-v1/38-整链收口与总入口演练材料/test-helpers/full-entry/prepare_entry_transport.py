import json,pathlib,sys,replica_exec
P=pathlib.Path(__file__).resolve().parent
r=replica_exec.run(r'''
import pathlib,json,subprocess
root=pathlib.Path('/opt/full-entry-fixture');assert (root/'.owner').read_text()=='0149-full-entry-local-only'
q=subprocess.run(['/usr/local/bin/node','--input-type=module','-e',"import * as t from 'node:tls';if(typeof t.getCACertificates!=='function'||typeof t.setDefaultCACertificates!=='function')process.exit(1);console.log('supported')"],capture_output=True,check=True)
print(json.dumps(dict(ca=(root/'public/ca.pem').read_text(),dns=(root/'public/fixture-dns.cjs').read_text(),localTrustApi=q.stdout.decode().strip())))
''');assert r.returncode==0
value=json.loads(r.stdout);assert value['localTrustApi']=='supported'
(P/'entry-transport-public.json').write_bytes(r.stdout)
sys.path.insert(0,str(P/'candidate-api-sibling/bundle'));import recovery_recipient as RR
directory=P/'full-entry-temporary-recipient';assert not directory.exists();result=RR.initialize(directory)
(P/'entry-recipient-initialized.json').write_text(json.dumps(result)+'\n')
print(json.dumps(dict(status='public-transport-and-local-recipient-ready',serverActions=0,privateKeyPrinted=False)))
