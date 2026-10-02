"""Assemble local source-pinned recovery delivery; never connect to or mutate a server."""
import base64
import hashlib
import json
import textwrap
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCES = {
    'D': 'ops/designer-workspace/inspect-startup-tls.py',
    'S': 'ops/designer-workspace/tls-renewal-stage.py',
    'H': 'ops/mobile-candidate/session-review-health.py',
    'U': 'ops/mobile-candidate/session-review-unit-switch.py',
    'B': 'ops/mobile-candidate/session-review-runtime-binding.py',
    'DB': 'ops/mobile-candidate/session-review-database.py',
    'W': 'ops/designer-workspace/rollout-database.py',
    'FLOW': 'ops/designer-workspace/rollout-switch.py',
    'R': 'ops/designer-workspace/tls-recovery.py',
}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def assemble():
    parts = {}
    rows = ['import base64, hashlib, types, zlib\nPARTS = {\n']
    for key, path in SOURCES.items():
        raw = (ROOT / path).read_bytes()
        compile(raw, path, 'exec')
        parts[key] = {'source': path, 'bytes': len(raw), 'sha256': digest(raw)}
        encoded = base64.b85encode(zlib.compress(raw, 9)).decode('ascii')
        rows.append(repr(key) + ': ' + repr({k: parts[key][k] for k in ('bytes', 'sha256')})[:-1] + ', "data": (\n')
        rows.extend(repr(line) + '\n' for line in textwrap.wrap(encoded, 120, break_on_hyphens=False))
        rows.append(')},\n')
    rows.append("""}
def load_modules():
    modules = {}
    for name, part in PARTS.items():
        raw = zlib.decompress(base64.b85decode(part['data']))
        if len(raw) != part['bytes'] or hashlib.sha256(raw).hexdigest() != part['sha256']:
            raise ValueError('TLS_RECOVERY_SOURCE_MISMATCH')
        module = types.ModuleType(name)
        module.__file__ = '/verified-memory/' + name + '.py'
        exec(compile(raw, module.__file__, 'exec'), module.__dict__)
        modules[name] = module
    modules['S'].D = modules['D']
    for name in ('D','S','H','U','B','DB','W','FLOW'):
        setattr(modules['R'], name, modules[name])
    return modules
if __name__ == '__main__':
    raise SystemExit(load_modules()['R'].main())
""")
    raw = ''.join(rows).encode('ascii')
    compile(raw, 'sealed-tls-recovery.py', 'exec')
    return raw, parts


def main():
    raw, parts = assemble()
    folder = ROOT / '.tmp/tls-recovery-delivery-20261002'
    folder.mkdir(parents=True, exist_ok=True)
    artifact = folder / 'ido-tls-recovery-20261002.py'
    artifact.write_bytes(raw)
    docs = ROOT / 'docs/optimizations/2026-10-02'
    command = b"sudo -n python3 -I -B - <<'IDO_TLS_RECOVER'\n" + raw + b'IDO_TLS_RECOVER\n'
    command_file = docs / 'confirmed-work-tls-recover-command.txt'
    command_file.write_bytes(command)
    record = {'artifact': str(artifact.relative_to(ROOT)), 'bytes': len(raw), 'sha256': digest(raw),
              'command': command_file.name, 'commandSha256': digest(command), 'parts': parts,
              'status': 'recovery-command-prepared-not-executed', 'mobileBuilds': 0,
              'authorityPin': '646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946',
              'stageReceiptSha256': 'c7b442f431341b98d48c3d20c7d6cdc0a56fa468011b98c9e0bb531dc0d83414',
              'checkpoint': 'checkpoint/tls-recovery-before-20261002-b0ea93e71',
              'remoteRecoveryExecuted': False, 'servicesRecovered': False,
              'maximumStartAttempts': 1, 'restoreDatabase': False, 'schemaChanges': False,
              'rollback': 'Close admission, stop owned services, verify retained volumes, restore old config and trust while stopped; never restart automatically.'}
    (docs / 'confirmed-work-tls-recovery.json').write_text(json.dumps(record, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(json.dumps({k: record[k] for k in ('bytes', 'sha256', 'command', 'status')}, sort_keys=True))


if __name__ == '__main__':
    main()
