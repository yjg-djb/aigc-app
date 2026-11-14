import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import uuid

ROOT = Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
BASE = Path('C:/Users/pp/Documents/Codex/2026-07-08/new-chat/work/app-ui-opt/.tmp')
OPS = ROOT / 'ops/launch-release-20261112'
OUT = BASE / 'writer-control-20261114-v2' / ('formal-path-' + uuid.uuid4().hex)
OUT.mkdir()
pin = lambda raw: dict(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
spec = json.loads((BASE / 'h01/writer-control-reviewed-sources.json').read_bytes())
sources = {item['name']: item['pin'] for item in spec['sources']}
for name, expected in sources.items():
    assert pin((OPS / name).read_bytes()) == expected, name
for name, expected in spec['unchangedSourcePins'].items():
    assert pin((OPS / name).read_bytes()) == expected, name
env = dict(os.environ)
env['PYTHONDONTWRITEBYTECODE'] = '1'
results = []
report = dict(format='ido-cooperative-control-formal-validation-v1',
              sourcePins=sources, unchangedSourcePins=spec['unchangedSourcePins'],
              commands=results, serverActions=0, deploymentReady=False)
commands = [
    ('prepare', [sys.executable, '-B', str(OPS / 'run_cooperative_unit_control_tests.py'), '--prepare-only']),
    ('local', [sys.executable, '-B', str(OPS / 'run_cooperative_unit_control_tests.py'), '--local']),
    ('independent', [sys.executable, '-B', str(OPS / 'test_cooperative_authorization_independent.py')]),
]
for name, command in commands:
    with (OUT / (name + '.stdout.bin')).open('xb') as stdout, (OUT / (name + '.stderr.bin')).open('xb') as stderr:
        run = subprocess.run(command, cwd=ROOT, env=env, stdout=stdout, stderr=stderr, timeout=300)
    result = dict(name=name, command=command, exitCode=run.returncode,
                  stdout=pin((OUT / (name + '.stdout.bin')).read_bytes()),
                  stderr=pin((OUT / (name + '.stderr.bin')).read_bytes()))
    results.append(result)
    for filename, expected in sources.items():
        assert pin((OPS / filename).read_bytes()) == expected, filename
    report['passed'] = all(row['exitCode'] == 0 for row in results)
    (OUT / 'evidence.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf8', newline='\n')
    print(json.dumps(dict(name=name, exitCode=run.returncode, evidence=str(OUT / 'evidence.json'))), flush=True)
    if run.returncode:
        raise SystemExit(run.returncode)
print(json.dumps(dict(status='formal-cooperative-control-validation-passed', evidence=str(OUT / 'evidence.json'))))
