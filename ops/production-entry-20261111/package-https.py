"""Package committed HTTPS installer and tested helpers as one uploadable file."""
import hashlib
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DESTINATION = ROOT / 'deliverables/production-api-https-20261111-v1'
NAME = 'ido-api-https-20261111-v1.py'
SOURCES = ('install-https.py', 'install-http.py', 'render.py', 'http-entry.conf.in', 'entry.conf.in',
           'api-renewal-deploy-hook.sh.in', 'package-https.py')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def standalone(commit):
    source = (HERE / 'install-https.py').read_text(encoding='utf-8')
    base = (HERE / 'install-http.py').read_text(encoding='utf-8')
    assert base.count('HTTP_TEMPLATE = None') == 1
    base = base.replace('HTTP_TEMPLATE = None', 'HTTP_TEMPLATE = ' + repr((HERE / 'http-entry.conf.in').read_bytes()))
    values = {'BASE_SOURCE': base.encode(), 'RENDER_SOURCE': (HERE / 'render.py').read_bytes(),
              'HTTPS_TEMPLATE': (HERE / 'entry.conf.in').read_bytes(),
              'HOOK_TEMPLATE': (HERE / 'api-renewal-deploy-hook.sh.in').read_bytes()}
    for key, value in values.items():
        marker = key + ' = None'
        assert source.count(marker) == 1, 'PACKAGE_MARKER_CHANGED'
        source = source.replace(marker, key + ' = ' + repr(value))
    raw = ('# Review source commit: ' + commit + '\n' + source).encode()
    compile(raw, NAME, 'exec')
    return raw


def package():
    paths = [HERE / name for name in SOURCES]
    relative = [p.relative_to(ROOT).as_posix() for p in paths]
    subprocess.run(['git', 'diff', '--exit-code', 'HEAD', '--', *relative], cwd=ROOT, capture_output=True, check=True)
    for path in relative:
        subprocess.run(['git', 'ls-files', '--error-unmatch', path], cwd=ROOT, capture_output=True, check=True)
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip()
    proof_path = HERE / 'https-install-validation-v1.json'
    proof = json.loads(proof_path.read_bytes())
    assert proof['status'] == 'passed' and proof['skipped'] == 0, 'HTTPS_VALIDATION_REQUIRED'
    assert {'install-https.py', 'install-http.py', 'render.py', 'http-entry.conf.in', 'entry.conf.in',
            'api-renewal-deploy-hook.sh.in', 'test_install_https.py', 'rehearse_install_https.py'} <= set(proof['sourceFiles']), 'VALIDATION_SCOPE_CHANGED'
    for name, value in proof['sourceFiles'].items():
        assert digest((HERE/name).read_bytes()) == value, 'VALIDATION_SOURCE_CHANGED: ' + name
    raw = standalone(commit)
    DESTINATION.mkdir(exist_ok=False)
    (DESTINATION / NAME).write_bytes(raw)
    program = f"""import hashlib, os, stat
from pathlib import Path
p = Path('/home/ecs-user/{NAME}')
fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
with os.fdopen(fd, 'rb') as stream:
    info = os.fstat(stream.fileno())
    if not stat.S_ISREG(info.st_mode) or info.st_size != {len(raw)}:
        raise SystemExit('STOP: wrong file size or type')
    data = stream.read({len(raw)+1})
if hashlib.sha256(data).hexdigest() != '{digest(raw)}':
    raise SystemExit('STOP: uploaded file does not match')
exec(compile(data, str(p), 'exec'), {{'__name__': '__main__', '__file__': str(p)}})
"""
    compile(program, 'command', 'exec')
    command = "sudo -n --preserve-env=IDO_KEYCLOAK_REVOKE_UPSTREAM python3 -I -B - <<'IDO_API_HTTPS'\n" + program + 'IDO_API_HTTPS\n'
    (DESTINATION / '01-install.txt').write_text(command, encoding='utf-8', newline='\n')
    receipt = {'format': 'ido-api-https-package-v1', 'sourceCommit': commit, 'artifact': NAME,
               'bytes': len(raw), 'sha256': digest(raw), 'commandSha256': digest(command.encode()),
               'sources': {p.name: digest(p.read_bytes()) for p in paths},
               'validationSha256': digest(proof_path.read_bytes()),
               'status': 'prepared-not-executed', 'scope': 'append HTTPS; create unbound dedicated renewal hook',
               'serverCommandsByAssistant': 0, 'certificateIssued': False, 'mobileBuilds': 0,
               'businessAccepted': False, 'renewalConfigured': False}
    (DESTINATION / 'package.json').write_text(json.dumps(receipt, indent=2)+'\n', encoding='utf-8', newline='\n')
    print(json.dumps(receipt))
    return receipt


if __name__ == '__main__':
    package()
