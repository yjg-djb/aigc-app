"""Start the 215-table synthetic fixture database (same schema as the live app database) on a local port.

Usage: python fixture-database.py <Codex T directory> <port>   -> prints the connection URL, leaves the container running.
       python fixture-database.py --remove                      -> removes it.
The fixture builder is Codex's T/fixture/baseline.mjs run in the pinned local test image. No production data.
"""
import json, subprocess, sys, time
from pathlib import Path
NAME = 'ido-account-deletion-fixture'
IMAGE = 'sha256:5be3b16df7fda40fab4f9d509ed55b662b88b150aaba006c8085423ebf6e178d'
DBIMAGE = 'sha256:0dd3149a06e4579a0d70d8fef9945636cd514005e7237deb27f9b67886f8dc4f'
DB = 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'

def call(args, data=None, okay=True):
    r = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=600)
    if okay and r.returncode: raise SystemExit(r.stderr.decode(errors='replace')[-2000:])
    return r

if sys.argv[1] == '--remove':
    call(['rm', '-f', NAME], okay=False); raise SystemExit(0)
W, port = Path(sys.argv[1]), sys.argv[2]
F = W/'fixture'
call(['rm', '-f', NAME], okay=False)
call(['run', '-d', '--name', NAME, '-p', '127.0.0.1:'+port+':5432', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB='+DB, DBIMAGE, 'postgres', '-c', 'listen_addresses=*'])
for _ in range(80):
    if call(['exec', NAME, 'pg_isready', '-U', 'postgres', '-d', DB], okay=False).returncode == 0 and call(['exec', NAME, 'sh', '-c', 'test "$(cat /proc/1/comm)" = postgres'], okay=False).returncode == 0: break
    time.sleep(.5)
time.sleep(2)
args = ['run', '--rm', '-i', '--network=container:'+NAME, '--read-only', '--user=1000:1000', '--workdir=/app']
for s, t in [(F/'server', '/app/server'), (F/'ido-ai-engine', '/app/ido-ai-engine'), (F/'ops', '/app/ops'), (F/'account-erasure-release-source.json', '/app/account-erasure-release-source.json'), (W, '/app/test-install')]:
    args += ['--mount', 'type=bind,source='+str(s)+',target='+t+',readonly']
out = call([*args, '--entrypoint=node', IMAGE, '/app/test-install/fixture/baseline.mjs']).stdout.strip()
assert out == b'BASE_READY', out
# The live database has no material_storage schema (it belonged to the shelved erasure install).
call(['exec', '-i', NAME, 'psql', '-X', '-U', 'postgres', '-d', DB, '-qAt', '-v', 'ON_ERROR_STOP=1'], b'drop schema if exists material_storage cascade;')
n = call(['exec', '-i', NAME, 'psql', '-X', '-U', 'postgres', '-d', DB, '-qAt'], b"select count(*) from pg_tables where schemaname not in ('pg_catalog','information_schema');").stdout.strip()
print(json.dumps(dict(url=f'postgresql://postgres@127.0.0.1:{port}/{DB}', tables=int(n))))
