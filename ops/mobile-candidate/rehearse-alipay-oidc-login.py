"""Local Chromium protocol check; child emits only a public boolean receipt."""
import json
from pathlib import Path
import subprocess

class LoginCheckFailed(ValueError):
    def __init__(self, check):
        super().__init__('SYNTHETIC_BROWSER_LOGIN_FAILED')
        self.check = check

def verify(origin, password, expected_subject):
    result = subprocess.run(['node', str(Path(__file__).with_suffix('.mjs')), '--local-synthetic'],
        input=json.dumps({'origin': origin, 'password': password, 'subject': expected_subject}).encode('utf8'),
        capture_output=True, timeout=70)
    if len(result.stdout) > 8192:
        raise LoginCheckFailed('OUTPUT_LIMIT')
    value = json.loads(result.stdout)
    if result.returncode != 0 or value.get('status') != 'synthetic-browser-login-verified':
        raise LoginCheckFailed(value.get('failedCheck', 'CHROMIUM_LOGIN'))
    return value
