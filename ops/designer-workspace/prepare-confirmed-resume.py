"""Seal the continuation from committed sources; no server access or image build."""
import base64
import hashlib
import json
import subprocess
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
GUARD_COMMIT = '9e816a16f1b084efd7679dd3e1715705a21e3f33'
GUARD_FILE = 'ops/designer-workspace/rollout-switch.py'
TEMPLATE = 'ops/designer-workspace/confirmed-resume-template.py'


def git(*args):
    return subprocess.run(['git', *args], cwd=ROOT, check=True, capture_output=True).stdout


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def assemble(template, guard):
    if template.count(b'GUARD = None') != 1:
        raise ValueError('RESUME_TEMPLATE_CHANGED')
    encoded = base64.b85encode(zlib.compress(guard, 9)).decode('ascii')
    rows = repr({'bytes': len(guard), 'sha256': sha(guard)})[:-1] + ', "data": (\n'
    rows += ''.join(repr(encoded[i:i+100]) + '\n' for i in range(0, len(encoded), 100)) + ')}'
    raw = template.replace(b'GUARD = None', ('GUARD = ' + rows).encode('ascii'))
    compile(raw, 'sealed-confirmed-resume', 'exec')
    command = b"sudo -n python3 -I -B - <<'IDO_CONFIRMED_RESUME'\n" + raw + b'IDO_CONFIRMED_RESUME\n'
    return raw, command


def main():
    if git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_RESUME_TOOLS_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    template = git('show', commit + ':' + TEMPLATE)
    guard = git('show', GUARD_COMMIT + ':' + GUARD_FILE)
    for name, expected in ((TEMPLATE, template), (GUARD_FILE, guard)):
        if (ROOT / name).read_bytes().replace(b'\r\n', b'\n') != expected:
            raise ValueError('COMMITTED_RESUME_SOURCES_REQUIRED')
    raw, command = assemble(template, guard)
    folder = ROOT / '.tmp' / ('confirmed-resume-delivery-' + commit[:12])
    folder.mkdir()
    path = folder / 'ido-workspace-confirmed-resume-20261002.py'
    path.write_bytes(raw)
    docs = ROOT / 'docs/optimizations/2026-10-02'
    command_file = docs / 'confirmed-work-resume-command.txt'
    command_file.write_bytes(command)
    record = {'status': 'prepared-not-executed', 'toolCommit': commit,
        'checkpoint': 'checkpoint/confirmed-resume-before-20261002-7259e2857',
        'sourceCommit': '2973b4a52b3dea32933df93b2e985b5130a0ecee',
        'guardCommit': GUARD_COMMIT, 'guardSha256': sha(guard),
        'artifact': str(path.relative_to(ROOT)), 'bytes': len(raw), 'sha256': sha(raw),
        'command': command_file.name, 'commandSha256': sha(command),
        'operation': 'workspace-confirmed-resume-20261002-v1',
        'apiImage': 'sha256:2479ad753d5d2b08b59fe4923f5414d6465d77e6d41a1ad5f03b38cf49231d40',
        'authorityPin': '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946',
        'remoteApplied': False, 'mobileBuilds': 0, 'serverImageBuilds': 0,
        'schemaChanges': False, 'databaseBackup': True, 'automaticDatabaseRestore': False,
        'maximumNewStarts': 1, 'maximumRecoveryStarts': 1, 'paidCalls': 0,
        'requiredExistingFile': '/home/ecs-user/ido-workspace-confirmed-update-20261001.py'}
    (docs / 'confirmed-work-resume-delivery.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(record, sort_keys=True))


if __name__ == '__main__':
    main()
