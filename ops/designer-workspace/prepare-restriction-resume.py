"""Seal a one-attempt continuation of the staged restriction release."""
import ast
import base64
import hashlib
import json
import subprocess
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREVIOUS = ROOT / '.tmp/restriction-diagnostic-b5581a4ca157/ido-restriction-diagnostic-20261003.py'
PREVIOUS_SHA = '871cb1fae3ca331a48ecb3eaff6fa8e4bd57325dd01a47d40a8d657d7dcead5f'
OWN = ('prepare-restriction-resume.py', 'restriction-resume.py', 'output-review-maintenance.py',
       'test_restriction_resume.py', 'test_output_review_maintenance.py')


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def assemble():
    previous = PREVIOUS.read_bytes()
    if pin(previous)['sha256'] != PREVIOUS_SHA:
        raise ValueError('PREVIOUS_DIAGNOSTIC_CHANGED')
    tree = ast.parse(previous)
    sealed_node = next(n for n in tree.body if isinstance(n, ast.Assign)
                       and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED')
    sealed = ast.literal_eval(sealed_node.value)
    parts = {}
    for name, item in sealed.items():
        raw = zlib.decompress(base64.b64decode(item['data'], validate=True))
        if pin(raw) != {'bytes': item['bytes'], 'sha256': item['sha256']}:
            raise ValueError('PREVIOUS_PART_CHANGED')
        parts[name] = raw
    if len(parts) != 18:
        raise ValueError('PREVIOUS_PARTS_CHANGED')
    original = parts.copy()
    parts['output-review-maintenance.py'] = (HERE / 'output-review-maintenance.py').read_bytes().replace(b'\r\n', b'\n')
    parts['resume.py'] = (HERE / 'restriction-resume.py').read_bytes().replace(b'\r\n', b'\n')
    if parts['output-review-maintenance.py'] == original['output-review-maintenance.py']:
        raise ValueError('LABEL_FIX_REQUIRED')
    main_node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'main')
    main = ast.get_source_segment(previous.decode(), main_node)
    changes = {
        "types.ModuleType('restriction_diagnostic')": "types.ModuleType('restriction_resume')",
        "'/verified-memory/diagnostic.py'": "'/verified-memory/resume.py'",
        "parts['diagnostic.py']": "parts['resume.py']",
        "'restriction-diagnostic-stopped'": "'restriction-resume-not-completed'",
        "'DIAGNOSTIC_WRAPPER_REFUSED'": "'RESTRICTION_RESUME_WRAPPER_REFUSED'",
    }
    for old, new in changes.items():
        if main.count(old) != 1:
            raise ValueError('PREVIOUS_MAIN_CHANGED')
        main = main.replace(old, new)
    lines = previous.decode().splitlines()
    lines[main_node.lineno - 1:main_node.end_lineno] = main.splitlines()
    rows = ['SEALED = {']
    for name, content in sorted(parts.items()):
        data = base64.b64encode(zlib.compress(content, 9)).decode()
        rows.append(f"    {name!r}: {{'bytes': {len(content)}, 'sha256': {pin(content)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i+120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    lines[sealed_node.lineno - 1:sealed_node.end_lineno] = rows
    lines[0] = '"""Resume existing staged release after full checks. No builds or restaging."""'
    script = ('\n'.join(lines) + '\n').encode()
    compile(script, 'restriction-resume-sealed', 'exec')
    command = b"sudo -n python3 -I -B - <<'IDO_RESTRICTION_RESUME'\n" + script + b'IDO_RESTRICTION_RESUME\n'
    changes = sorted(name for name, content in original.items() if parts[name] != content)
    if changes != ['output-review-maintenance.py'] or len(parts) != 19:
        raise ValueError('UNEXPECTED_RESUME_SOURCE_DRIFT')
    return script, command, parts


def main():
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip()
    for name in OWN:
        committed = subprocess.check_output(['git', 'show', commit + ':ops/designer-workspace/' + name], cwd=ROOT)
        if committed != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMIT_RESUME_TOOLS_FIRST')
    script, command, parts = assemble()
    destination = ROOT / '.tmp' / ('restriction-resume-' + commit[:12])
    destination.mkdir()
    (destination / 'ido-restriction-resume-20261003.py').write_bytes(script)
    (destination / 'RUN-RESTRICTION-RESUME.txt').write_bytes(command)
    receipt = {'sourceCommit': commit, 'previousDiagnostic': pin(PREVIOUS.read_bytes()),
        'script': pin(script), 'command': pin(command), 'parts': {k: pin(v) for k, v in parts.items()},
        'mode': 'resume-existing-stage', 'restage': False, 'serverImageBuilds': 0,
        'mobileBuilds': 0, 'serverExecuted': False}
    (destination / 'delivery.json').write_text(json.dumps(receipt, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    print(json.dumps({'destination': str(destination), 'command': pin(command), 'sourceCommit': commit}))


if __name__ == '__main__':
    main()
