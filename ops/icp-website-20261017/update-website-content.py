#!/usr/bin/env python3
"""Run with sudo -n python3 update-website-content.py; no nginx changes/reload."""
import base64
import zlib
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile

SITE = Path('/srv/ido-website/releases/ido-20261017-6adbab9adf980a9e/site')
HASHES = {
    'index.html': ('eb23d9ea64912da6839f4733f1842bfe1ad30becfa8a1e9766e7a0b757e23791', 'e28e9fa2bb9eff2961ff1bcaaa36b85df6f2fadbdfe54cc44787442f246308f4'),
    'styles.css': ('6549fd4833d06509645ad6c895fe7bb70d996576b70fe17a885f5bd7b62d32d5', '936402d0e1de7370b8914cc2ad2c133d3f8463fda2ce671be52d5a4bc94bbaf4'),
}
PAYLOADS = {'index.html': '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', 'styles.css': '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'}

def sha(data):
    return hashlib.sha256(data).hexdigest()

def payload(name):
    return zlib.decompress(base64.b64decode(PAYLOADS[name], validate=True))

def atomic_write(path, data, metadata):
    fd, temporary = tempfile.mkstemp(prefix='.' + path.name + '.content-', dir=SITE)
    try:
        with os.fdopen(fd, 'wb') as output:
            os.fchown(output.fileno(), metadata.st_uid, metadata.st_gid)
            os.fchmod(output.fileno(), stat.S_IMODE(metadata.st_mode))
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary): os.unlink(temporary)

def main():
    original, pending, changed, backup = {}, {}, [], None
    try:
        if os.geteuid() != 0: raise RuntimeError('Run with sudo -n python3.')
        if SITE.resolve(strict=True) != SITE: raise RuntimeError('Site path contains a symlink.')
        for name, (before, after) in HASHES.items():
            path = SITE / name
            metadata = path.lstat()
            if not stat.S_ISREG(metadata.st_mode): raise RuntimeError(name + ': not a regular file.')
            data = path.read_bytes()
            digest = sha(data)
            if digest not in (before, after): raise RuntimeError(name + ': unexpected SHA-256; no update applied.')
            original[name] = (data, metadata)
            if digest == before:
                pending[name] = payload(name)
                if sha(pending[name]) != after: raise RuntimeError(name + ': embedded content hash mismatch.')
        if pending:
            backup = Path(tempfile.mkdtemp(prefix='ido-website-content-20261017-', dir='/var/backups'))
            for name, (data, _) in original.items():
                with (backup / name).open('xb') as output:
                    output.write(data); output.flush(); os.fsync(output.fileno())
            for name, data in pending.items():
                path = SITE / name
                if path.is_symlink() or path.read_bytes() != original[name][0]: raise RuntimeError(name + ': changed concurrently.')
                atomic_write(path, data, original[name][1])
                changed.append(name)
            for name, (_, after) in HASHES.items():
                if sha((SITE / name).read_bytes()) != after: raise RuntimeError(name + ': final verification failed.')
        print(json.dumps({'status': 'updated' if pending else 'already-current', 'backup': str(backup) if backup else None, 'sha256': {name: pair[1] for name, pair in HASHES.items()}}, ensure_ascii=False))
        return 0
    except BaseException as error:
        rollback_errors = []
        for name in reversed(changed):
            try:
                atomic_write(SITE / name, original[name][0], original[name][1])
                if (SITE / name).read_bytes() != original[name][0]: raise RuntimeError('rollback verification failed')
            except BaseException as rollback_error: rollback_errors.append(name + ': ' + str(rollback_error))
        print(json.dumps({'status': 'rollback-failed' if rollback_errors else ('rolled-back' if changed else 'refused-no-content-changes'), 'error': str(error), 'backup': str(backup) if backup else None, 'rollbackErrors': rollback_errors}, ensure_ascii=False), file=sys.stderr)
        return 1

if __name__ == '__main__':
    sys.exit(main())
