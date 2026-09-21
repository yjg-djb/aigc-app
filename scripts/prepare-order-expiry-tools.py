"""Prepare normalized public tools only; no upload, install or service action."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
OLD = ['entry', 'switch-flow', 'switch-journal', 'service-control', 'unit-switch',
       'proof-window', 'switch-operator', 'runtime-binding', 'host', 'database',
       'transition-worker', 'transition-channel']
NEW = ['entry', 'installation', 'context', 'projection', 'switch', 'switch-journal', 'service-control', 'unit-switch',
       'switch-operator', 'runtime-binding', 'host', 'database', 'backup', 'maintenance',
       'state-transition', 'transition-worker']
FILES = (['mobile-candidate/session-review-' + name + '.py' for name in OLD]
         + ['mobile-candidate/order-expiry-' + name + '.py' for name in NEW]
         + ['mobile-candidate/derive-order-expiry-runtime.py', 'management/cutover-databases.py',
            'management/backup-rehearsal.py', 'management/rehearse-restored-upgrade.py'])


def main():
    if sys.argv[1:] != ['--local-only']:
        raise ValueError('LOCAL_PREPARATION_ONLY')
    files = {}
    for name in FILES:
        raw = (ROOT / 'ops' / name).read_bytes().replace(b'\r\n', b'\n')
        compile(raw, name, 'exec')
        files[name] = raw
    manifest = {'format': 'ido-order-expiry-tools-v1', 'files': {
        name: {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()} for name, raw in sorted(files.items())}}
    raw_manifest = json.dumps(manifest, sort_keys=True, separators=(',', ':')).encode()
    pin = hashlib.sha256(raw_manifest).hexdigest()
    folder = ROOT / '.tmp' / 'business-release' / ('expiry-tools-' + pin[:16])
    folder.mkdir(parents=True, exist_ok=False)
    for name, raw in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(raw)
    (folder / 'order-expiry-tools-manifest.json').write_bytes(raw_manifest)
    print(json.dumps({'directory': str(folder), 'manifestSha256': pin, 'files': len(files),
                      'entrySha256': manifest['files']['mobile-candidate/order-expiry-entry.py']['sha256'],
                      'verifierSha256': manifest['files']['mobile-candidate/order-expiry-installation.py']['sha256'],
                      'uploaded': False, 'explicitMaintenanceEntry': True, 'maintenanceExecuted': False}))


if __name__ == '__main__':
    main()
