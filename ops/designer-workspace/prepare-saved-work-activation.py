"""Generate a copyable, evidence-bound server command. Does not execute it."""
import base64
import hashlib
import importlib.util
import json
import subprocess
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
REVIEW = ROOT / 'docs/optimizations/2026-10-02/saved-work-storage-review.json'
PREPARED = ROOT / '.tmp/saved-work-delivery-579a61deb475/ido-saved-work-prepare-20261002.py'
OWN = ('saved-work-activation.py', 'saved-work-activation-template.py',
       'prepare-saved-work-activation.py', 'test_saved_work_activation.py')


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def assemble():
    activation = load('saved-work-activation.py')
    review = REVIEW.read_bytes()
    activation.evidence(review)
    prepared = PREPARED.read_bytes()
    if pin(prepared)['sha256'] != activation.PARENT_SHA:
        raise ValueError('SAVED_ACTIVATION_PREPARATION_CHANGED')
    parts = {'preparation.py': prepared, 'activation.py': (HERE/'saved-work-activation.py')
             .read_bytes().replace(b'\r\n', b'\n'), 'storage-review.json': review}
    rows = ['SEALED = {']
    for name, raw in sorted(parts.items()):
        encoded = base64.b64encode(zlib.compress(raw, 9)).decode('ascii')
        rows.append(f"    {name!r}: {{'bytes': {len(raw)}, 'sha256': {pin(raw)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(encoded[i:i+120]) for i in range(0, len(encoded), 120))
        rows.append('    )},')
    rows.append('}')
    template = (HERE/'saved-work-activation-template.py').read_text(encoding='utf-8-sig')
    if template.count('SEALED = None') != 1:
        raise ValueError('SAVED_ACTIVATION_TEMPLATE_CHANGED')
    raw = template.replace('SEALED = None', '\n'.join(rows)).encode()
    compile(raw, 'saved-work-activation-sealed', 'exec')
    marker = 'IDO_SAVED_WORK_ACTIVATE'
    command = ("sudo -n python3 -I -B - <<'" + marker + "'\n").encode() + raw + (marker+'\n').encode()
    return raw, command, parts


def main():
    if git('diff', '--name-only', 'HEAD').strip():
        raise ValueError('COMMIT_ACTIVATION_TOOLS_FIRST')
    commit = git('rev-parse', 'HEAD').decode().strip()
    for name in OWN:
        if git('show', commit + ':ops/designer-workspace/' + name) != (
                HERE/name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMITTED_ACTIVATION_REQUIRED')
    if git('show', commit + ':' + REVIEW.relative_to(ROOT).as_posix()) != REVIEW.read_bytes():
        raise ValueError('COMMITTED_REVIEW_REQUIRED')
    raw, command, parts = assemble()
    folder = ROOT / '.tmp' / ('saved-work-activation-' + commit[:12])
    folder.mkdir()
    (folder/'ido-saved-work-activate-20261002.py').write_bytes(raw)
    (folder/'RUN-SAVED-WORK-ACTIVATE.txt').write_bytes(command)
    record = {'status': 'saved-work-activation-ready-not-executed', 'toolCommit': commit,
        'script': pin(raw), 'command': pin(command),
        'parts': {name: pin(value) for name,value in parts.items()},
        'storageEvidenceReceived': True, 'remoteApplied': False, 'serverImageBuilds': 0,
        'mobileBuilds': 0, 'paidCalls': 0, 'historicalImagesRecovered': 0}
    (folder/'delivery.json').write_text(json.dumps(record, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({'folder': str(folder), **record}))


if __name__ == '__main__':
    main()
