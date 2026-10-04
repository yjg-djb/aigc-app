import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import uuid

sys.stdout.reconfigure(encoding='utf-8', errors='replace')
stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
node = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
docker = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
container = 'ido-designer-flow-20260924'
label = sys.argv[1]
steps = []
owned_databases = []

def execute(name, argv, env=None):
    raw = stage / (label + '-' + name + '.log')
    assert not raw.exists(), 'Never overwrite evidence'
    started = time.monotonic()
    result = subprocess.run(argv, cwd=actual, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    raw.write_bytes(result.stdout)
    record = {'name': name, 'argv': argv, 'cwd': str(actual), 'exitCode': result.returncode,
              'elapsedSeconds': round(time.monotonic()-started, 3), 'rawLog': raw.name, 'sha256': hashlib.sha256(result.stdout).hexdigest()}
    steps.append(record); print(json.dumps(record), flush=True)
    return result

def psql(sql):
    return [docker, 'exec', container, 'psql', '-U', 'agent_app_test', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', sql]

before = execute('container-before', [docker, 'inspect', '--format', '{{.Config.Image}} {{.State.Status}}', container])
assert before.returncode == 0 and before.stdout.strip() == b'postgres:16 exited'
ok = False
restored = False
try:
    assert execute('container-start', [docker, 'start', container]).returncode == 0
    for attempt in range(20):
        ready = execute('ready-' + str(attempt), [docker, 'exec', container, 'pg_isready', '-U', 'agent_app_test', '-d', 'postgres'])
        if ready.returncode == 0: break
        time.sleep(0.25)
    assert ready.returncode == 0
    catalog_before = execute('catalog-before', psql('select datname from pg_database order by datname'))
    assert catalog_before.returncode == 0
    runs = [('staged', 'community', []), ('staged', 'receipts', [])]
    run_results = []
    for implementation, suffix, extra in runs:
        name = 'phase40_' + uuid.uuid4().hex
        owned_databases.append(name)
        env = os.environ.copy()
        if suffix == 'community':
            assert execute('create-' + suffix, psql('create database ' + name)).returncode == 0
        env.update({'PHASE40_IMPL': implementation,
                    'TEST_DATABASE_URL': 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/' + name,
                    'CONTENT_RECEIPT_TEST_DATABASE_URL': 'postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/postgres',
                    'PHASE40_REGRESSION_DATABASE_NAME': name, 'PHASE40_REGRESSION_SUITE': suffix})
        argv = [node, 'node_modules/vitest/vitest.mjs', 'run', '--config', str(stage / 'video-regression.config.mts'), '--reporter=verbose', *extra]
        result = execute(suffix, argv, env)
        steps[-1]['environmentOverride'] = {'PHASE40_IMPL': implementation, 'PHASE40_REGRESSION_SUITE': suffix, 'PHASE40_REGRESSION_DATABASE_NAME': name, 'adminDatabase': 'postgres', 'adminEndpoint': '127.0.0.1:56437', 'credentials': 'synthetic test values omitted'}
        run_results.append({'implementation': implementation, 'exitCode': result.returncode})
    ok = all(row['exitCode'] == (1 if row['implementation'] == 'baseline' else 0) for row in run_results)
finally:
    for name in owned_databases:
        assert name.startswith('phase40_') and len(name) == 40
        result = execute('cleanup-' + name, psql("select pg_terminate_backend(pid) from pg_stat_activity where datname='" + name + "' and pid<>pg_backend_pid()"))
        if result.returncode != 0: ok = False
        if execute('drop-' + name, psql('drop database if exists ' + name)).returncode != 0: ok = False
    catalog_after = execute('catalog-after', psql('select datname from pg_database order by datname'))
    no_residual = catalog_after.returncode == 0 and all(name.encode() not in catalog_after.stdout for name in owned_databases)
    catalog_unchanged = catalog_after.returncode == 0 and 'catalog_before' in globals() and catalog_after.stdout == catalog_before.stdout
    stopped = execute('container-stop', [docker, 'stop', container])
    after = execute('container-after', [docker, 'inspect', '--format', '{{.Config.Image}} {{.State.Status}}', container])
    restored = stopped.returncode == 0 and after.returncode == 0 and after.stdout.strip() == b'postgres:16 exited'
    source = stage / 'server/storage/postgres/content-community-repository.ts'
    meta = {'scope': 'stage-only unchanged existing content community and receipt PG business assertions; admin database replaced with postgres and unique database name pinned for cleanup', 'passed': ok,
            'sourceSha256': hashlib.sha256(source.read_bytes()).hexdigest(), 'ownedDatabases': owned_databases,
            'containerRestoredStopped': restored, 'noOwnedDatabaseResidual': no_residual, 'catalogUnchanged': catalog_unchanged,
            'agentAppDatabaseTouched': False, 'steps': steps}
    (stage / (label + '-verification.json')).write_text(json.dumps(meta, indent=2)+'\n', encoding='utf-8')
sys.exit(0 if ok and restored and no_residual and catalog_unchanged else 1)
