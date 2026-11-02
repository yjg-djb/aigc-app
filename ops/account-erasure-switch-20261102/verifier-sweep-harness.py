import json, subprocess, sys, time, uuid
from pathlib import Path
W = Path(r'C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/tmp/erasure-switch-20261102')
F = W/'fixture' if len(sys.argv) < 2 else Path(sys.argv[1])
IMAGE = 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
DBIMAGE = 'sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
DB = 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
NAME = 'ido-sweep-'+uuid.uuid4().hex[:8]
def call(args, data=None, okay=True):
    r = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=600)
    if okay and r.returncode: raise RuntimeError(r.stderr.decode(errors='replace')[-3000:])
    return r
def q(sql): return call(['exec','-i',NAME,'psql','-X','-U','postgres','-d',DB,'-qAt','-v','ON_ERROR_STOP=1'], sql.encode()).stdout.decode()
def node(path, data=None):
    args = ['run','--rm','-i','--network=container:'+NAME,'--read-only','--user=1000:1000','--workdir=/app']
    for s, t in [(F/'server','/app/server'),(W/'fixture'/'ido-ai-engine','/app/ido-ai-engine'),(W/'fixture'/'ops','/app/ops'),(W/'fixture'/'account-erasure-release-source.json','/app/account-erasure-release-source.json'),(W,'/app/test-install')]:
        args += ['--mount','type=bind,source='+str(s)+',target='+t+',readonly']
    return call([*args,'--entrypoint=node',IMAGE,path], data)
call(['run','-d','--name',NAME,'--network=none','-e','POSTGRES_HOST_AUTH_METHOD=trust','-e','POSTGRES_DB='+DB,DBIMAGE,'postgres','-c','listen_addresses=127.0.0.1'])
try:
    for _ in range(80):
        if call(['exec',NAME,'pg_isready','-U','postgres','-d',DB],okay=False).returncode==0 and call(['exec',NAME,'sh','-c','test "$(cat /proc/1/comm)" = postgres'],okay=False).returncode==0: break
        time.sleep(.5)
    time.sleep(2)
    assert node('/app/test-install/fixture/baseline.mjs').stdout.strip()==b'BASE_READY'
    q("drop schema if exists material_storage cascade;")
    before = json.loads(node('/app/test-install/stage-v3/verifier-sweep.mjs').stdout)
    data = json.dumps(dict(database=DB,password='',scope='rehearsal',systemIdentifier=None,expectedBusinessFingerprint=None)).encode()
    node('/app/test-install/stage-v3/schema-install.mjs', data)
    after = json.loads(node('/app/test-install/stage-v3/verifier-sweep.mjs').stdout)
    print('verifiers', len(before), 'ok-before', sum(v=='ok' for v in before.values()), 'ok-after', sum(v=='ok' for v in after.values()))
    for k in sorted(before):
        if before[k] != after.get(k): print('CHANGED', k, '|', before[k], '->', after.get(k))
finally:
    call(['rm','-f',NAME], okay=False)
