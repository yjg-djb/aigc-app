#!/usr/bin/env python3
"""Run with sudo -n python3 update-website-footer.py; no nginx changes/reload."""
import hashlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile

SITE = Path('/srv/ido-website/releases/ido-20261017-6adbab9adf980a9e/site')
HASHES = {
    'index.html': ('a170632fd15f078e33b74db9d5e7ba5bdd72a5deba6205b50fd3911aecf680f2', 'eb23d9ea64912da6839f4733f1842bfe1ad30becfa8a1e9766e7a0b757e23791'),
    'privacy.html': ('f24e7655e2e1a9146add49bb3fa706ea9c1a8d2e7ca3c71b86c7e486e36db455', '01af5bbf6792977971dd5429367adfb7615ce4396fd538df10c12c7a9d527ec0'),
    'styles.css': ('c4b7a8f5cdbceb20ae5c05688b6d04f40aa8c372476027b4fc15dde0bb5e3781', '6549fd4833d06509645ad6c895fe7bb70d996576b70fe17a885f5bd7b62d32d5'),
}
ICP = '  <p class="footer-icp"><a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">粤ICP备2025438621号-1</a></p>\n'.encode('utf-8')
def sha(data):
    return hashlib.sha256(data).hexdigest()

def transform(name, data):
    if name == 'index.html':
        data = b''.join(line for line in data.splitlines(keepends=True) if b'<p class="status">' not in line and b'<p class="status light">' not in line)
    if name.endswith('.html'):
        return data.replace(b'</footer>', ICP + b'</footer>')
    marker = b'.footer a:hover { color: var(--ink); }'
    return data.replace(marker, marker + b'\n.footer .footer-icp { flex-basis: 100%; text-align: center; }')

def atomic_write(path, data, metadata):
    fd, temporary = tempfile.mkstemp(prefix='.' + path.name + '.footer-', dir=SITE)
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
                pending[name] = transform(name, data)
                if sha(pending[name]) != after: raise RuntimeError(name + ': generated content hash mismatch.')
        if pending:
            backup = Path(tempfile.mkdtemp(prefix='ido-website-footer-20261017-', dir='/var/backups'))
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
