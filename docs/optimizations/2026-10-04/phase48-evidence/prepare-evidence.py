import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess

root = Path('C:/Users/pp/.codex/worktrees/ce29/app-ui-opt')
stage = Path(__file__).resolve().parent
old = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
current = 'a1fdd76d22c39ff1bfbdce997f487d1ccc6e7e6c'
path = root / 'ops/designer-orders/purchase-environment-readonly.py'
spec = importlib.util.spec_from_file_location('probe', path)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)
rows = []
for source in (old, current):
    subprocess.run(['git', 'cat-file', '-e', source], cwd=root, check=True, capture_output=True)
    for relative in probe.SOURCE_PATHS:
        result = subprocess.run(['git', 'show', source + ':' + relative], cwd=root, capture_output=True)
        if result.returncode and b'does not exist' not in result.stderr and b'exists on disk, but not in' not in result.stderr:
            raise RuntimeError('GIT_SOURCE_READ_FAILED')
        rows.append({'sourceCommit': source, 'path': relative, 'present': result.returncode == 0,
                     'normalizedLfSha256': hashlib.sha256(result.stdout.replace(b'\r\n', b'\n')).hexdigest() if result.returncode == 0 else None})
(stage / 'source-comparison.json').write_text(json.dumps({'scope': 'local_git_reference_only_not_live_proof', 'files': rows}, indent=2)+'\n', encoding='utf-8')
old_health = (root / 'docs/optimizations/2026-10-04/phase25-evidence/observe-public-health.mjs.txt').read_text(encoding='utf-8')
(stage / 'observe-public-health.mjs').write_text(old_health.replace('phase25_anonymous_public_health_observation', 'phase48_anonymous_public_health_observation'), encoding='utf-8')
(stage / 'ssh-observation.json').write_text(json.dumps({
    'scope': 'tool_result_transcription_not_raw_capture',
    'date': '2026-10-05', 'timezone': 'Asia/Shanghai',
    'host': '47.115.73.81', 'port': 22, 'command': 'hostname',
    'attempts': [{'sandbox': 'default', 'result': 'connection_timed_out', 'exitCode': 1},
                 {'sandbox': 'escalated_auto_review_approved', 'result': 'connection_timed_out', 'exitCode': 1}],
    'remoteCommandExecuted': False, 'hostIdentityVerifiedThisTurn': False,
    'purchaseSchemaVerified': False, 'businessWrites': 0,
    'note': 'Both used existing fixed SSH host key and identity with strict host-key checking; failure was connection timeout, not an auto-review rejection.'
}, indent=2)+'\n', encoding='utf-8')
print('Source references and read-only observation script prepared.')
