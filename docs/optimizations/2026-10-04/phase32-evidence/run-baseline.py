import hashlib
import json
import pathlib
import subprocess
import time

root = pathlib.Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = pathlib.Path(__file__).parent
def execute(name, command):
    started = time.time()
    result = subprocess.run(command, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    (stage / (name + '.log')).write_bytes(result.stdout)
    metadata = {'command': command, 'exitCode': result.returncode, 'elapsedSeconds': round(time.time() - started, 2), 'rawLog': name + '.log', 'sha256': hashlib.sha256(result.stdout).hexdigest()}
    (stage / (name + '.json')).write_text(json.dumps(metadata, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(metadata))
    return result
before = execute('container-before', ['docker', 'inspect', '--format', '{{.Config.Image}} {{.State.Status}}', 'ido-designer-flow-20260924'])
assert before.returncode == 0 and before.stdout.strip() == b'postgres:16 exited'
try:
    assert execute('container-start', ['docker', 'start', 'ido-designer-flow-20260924']).returncode == 0
    assert execute('pg-ready', ['docker', 'exec', 'ido-designer-flow-20260924', 'pg_isready', '-U', 'agent_app_test', '-d', 'agent_app']).returncode == 0
    execute('publication-receipt-baseline', ['node', 'node_modules/vitest/vitest.mjs', 'run', '--config', str(stage / 'baseline.config.ts'), '--reporter=verbose'])
    assert execute('pg-databases-after', ['docker', 'exec', 'ido-designer-flow-20260924', 'psql', '-U', 'agent_app_test', '-d', 'agent_app', '-Atc', "select datname from pg_database where datname like 'phase32_%' order by datname"]).stdout.strip() == b''
finally:
    execute('container-stop', ['docker', 'stop', 'ido-designer-flow-20260924'])
    execute('container-after', ['docker', 'inspect', '--format', '{{.Config.Image}} {{.State.Status}}', 'ido-designer-flow-20260924'])
