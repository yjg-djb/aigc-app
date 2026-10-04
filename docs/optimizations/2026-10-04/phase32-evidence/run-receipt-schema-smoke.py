"""Start only the known stopped local test container; always restore it."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

stage = Path(__file__).resolve().parent
actual = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
node = 'C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe'
docker = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
version = sys.argv[1] if len(sys.argv) > 1 else 'first'
assert version.replace('-', '').isalnum()
prefix = 'receipt-schema-smoke-' + version
steps = []


def execute(label, argv):
    start = time.monotonic()
    result = subprocess.run(argv, cwd=actual, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    raw = stage / f'{prefix}-{label}.log'
    raw.write_bytes(result.stdout)
    record = {'label': label, 'argv': argv, 'cwd': str(actual), 'exitCode': result.returncode,
              'elapsedSeconds': round(time.monotonic() - start, 3), 'rawLog': raw.name,
              'sha256': hashlib.sha256(result.stdout).hexdigest()}
    steps.append(record)
    print(json.dumps(record), flush=True)
    return result


before = execute('container-before', [docker, 'inspect', '--format', '{{.Config.Image}} {{.State.Status}}', 'ido-designer-flow-20260924'])
assert before.returncode == 0 and before.stdout.strip() == b'postgres:16 exited'
passed = False
try:
    assert execute('container-start', [docker, 'start', 'ido-designer-flow-20260924']).returncode == 0
    for attempt in range(20):
        ready = execute(f'ready-{attempt}', [docker, 'exec', 'ido-designer-flow-20260924', 'pg_isready', '-U', 'agent_app_test', '-d', 'agent_app'])
        if ready.returncode == 0:
            break
        time.sleep(0.25)
    assert ready.returncode == 0
    smoke = execute('run', [node, str(stage / 'receipt-schema-smoke.mjs'), version])
    catalog = execute('remaining-databases', [docker, 'exec', 'ido-designer-flow-20260924', 'psql', '-U', 'agent_app_test', '-d', 'agent_app', '-Atc', "select datname from pg_database where datname like 'phase32_smoke_%' order by datname"])
    passed = smoke.returncode == 0 and catalog.returncode == 0 and not catalog.stdout.strip()
finally:
    stopped = execute('container-stop', [docker, 'stop', 'ido-designer-flow-20260924'])
    after = execute('container-after', [docker, 'inspect', '--format', '{{.Config.Image}} {{.State.Status}}', 'ido-designer-flow-20260924'])
    restored = stopped.returncode == 0 and after.returncode == 0 and after.stdout.strip() == b'postgres:16 exited'
    source_hashes = {str(p.relative_to(stage)): hashlib.sha256(p.read_bytes()).hexdigest() for p in [stage / 'server/storage/postgres/content-mutation-receipt-schema.ts', stage / 'server/context/content-community.ts']}
    (stage / f'{prefix}-verification.json').write_text(json.dumps({'scope': 'schema smoke, not new business test cases', 'passed': passed, 'containerRestoredStopped': restored, 'sourceSha256': source_hashes, 'steps': steps}, indent=2) + '\n', encoding='utf-8')
sys.exit(0 if passed and restored else 1)
