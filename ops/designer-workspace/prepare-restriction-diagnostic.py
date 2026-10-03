"""Seal a check-only diagnostic from the exact previously delivered activation."""
import ast
import base64
import hashlib
import json
import subprocess
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PREVIOUS = ROOT / '.tmp/restriction-activation-a4d2cb3a381e/ido-restriction-activate-20261003.py'
PREVIOUS_SHA = '57075216bc7cf9bb0cdb20db8fb342cf908bd7b9460435ee78ee27032327bb80'
OWN = ('prepare-restriction-diagnostic.py', 'restriction-diagnostic.py', 'restriction-diagnostic-trace.py',
       'test_restriction_diagnostic.py', 'test_restriction_diagnostic_trace.py')


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


def assemble():
    previous = PREVIOUS.read_bytes()
    if pin(previous)['sha256'] != PREVIOUS_SHA:
        raise ValueError('PREVIOUS_DELIVERY_CHANGED')
    tree = ast.parse(previous)
    sealed = ast.literal_eval(next(n.value for n in tree.body if isinstance(n, ast.Assign)
        and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED'))
    parts = {}
    for name, item in sealed.items():
        content = zlib.decompress(base64.b64decode(item['data'], validate=True))
        if pin(content) != {'bytes': item['bytes'], 'sha256': item['sha256']}:
            raise ValueError('PREVIOUS_PART_CHANGED')
        parts[name] = content
    if len(parts) != 16:
        raise ValueError('PREVIOUS_PARTS_CHANGED')
    for name, path in (('diagnostic.py', 'restriction-diagnostic.py'),
                       ('diagnostic-trace.py', 'restriction-diagnostic-trace.py')):
        parts[name] = (HERE / path).read_bytes().replace(b'\r\n', b'\n')
    # Retain the exact old protection/unpack code, replacing only its entrypoint.
    main_node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'main')
    sealed_node = next(n for n in tree.body if isinstance(n, ast.Assign)
                       and isinstance(n.targets[0], ast.Name) and n.targets[0].id == 'SEALED')
    lines = previous.decode().splitlines()
    template = lines[:]
    main = """def main():
    try:
        require(sys.platform == 'linux' and os.geteuid() == 0
            and socket.gethostname().split('.')[0] == 'ido-staging-app-01', 'DIAGNOSTIC_WRONG_HOST')
        import resource
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        require(ctypes.CDLL(None).prctl(4, 0, 0, 0, 0) == 0, 'DIAGNOSTIC_PROTECTION')
        def interrupted(_number, _frame):
            raise InterruptedError()
        for number in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(number, interrupted)
        parts = unpack()
        value = types.ModuleType('restriction_diagnostic')
        value.__file__ = '/verified-memory/diagnostic.py'
        exec(compile(parts['diagnostic.py'], value.__file__, 'exec'), value.__dict__)  # noqa: S102 - sealed owned source
        return value.main(parts)
    except BaseException:  # noqa: BLE001 - fixed diagnostic output only
        print(json.dumps({'status': 'restriction-diagnostic-stopped',
            'code': 'DIAGNOSTIC_WRAPPER_REFUSED', 'automaticRetry': False,
            'preserveEvidence': True}), flush=True)
        return 1"""
    template[main_node.lineno - 1:main_node.end_lineno] = main.splitlines()
    rows = ['SEALED = {']
    for name, content in sorted(parts.items()):
        data = base64.b64encode(zlib.compress(content, 9)).decode()
        rows.append(f"    {name!r}: {{'bytes': {len(content)}, 'sha256': {pin(content)['sha256']!r}, 'data': (")
        rows.extend('        ' + repr(data[i:i+120]) for i in range(0, len(data), 120))
        rows.append('    )},')
    rows.append('}')
    template[sealed_node.lineno - 1:sealed_node.end_lineno] = rows
    template[0] = '"""Check existing staged restriction delivery. No stage, apply or build."""'
    raw = ('\n'.join(template) + '\n').encode()
    compile(raw, 'restriction-diagnostic-sealed', 'exec')
    command = b"sudo -n python3 -I -B - <<'IDO_RESTRICTION_DIAGNOSTIC'\n" + raw + b'IDO_RESTRICTION_DIAGNOSTIC\n'
    return raw, command, parts


def main():
    commit = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT).decode().strip()
    for name in OWN:
        committed = subprocess.check_output(['git', 'show', commit + ':ops/designer-workspace/' + name], cwd=ROOT)
        if committed != (HERE / name).read_bytes().replace(b'\r\n', b'\n'):
            raise ValueError('COMMIT_DIAGNOSTIC_TOOLS_FIRST')
    raw, command, parts = assemble()
    destination = ROOT / '.tmp' / ('restriction-diagnostic-' + commit[:12])
    destination.mkdir()
    (destination / 'ido-restriction-diagnostic-20261003.py').write_bytes(raw)
    (destination / 'RUN-RESTRICTION-DIAGNOSTIC.txt').write_bytes(command)
    proof = {'sourceCommit': commit, 'previousDelivery': pin(PREVIOUS.read_bytes()),
             'script': pin(raw), 'command': pin(command),
             'parts': {name: pin(data) for name, data in parts.items()},
             'mode': 'check-only', 'serverExecuted': False}
    (destination / 'delivery.json').write_text(json.dumps(proof, indent=2, sort_keys=True) + '\n', encoding='utf-8')
    print(json.dumps({'destination': str(destination), 'command': pin(command), 'sourceCommit': commit}))


if __name__ == '__main__':
    main()
