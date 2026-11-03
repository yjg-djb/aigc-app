"""Add `proxy_set_header X-Real-IP $remote_addr;` to nginx's `location ^~ /mobile-candidate/` (exactly once).

Today that location passes the client's own request headers to the edge and sets no client address, so the edge (and
the API behind it) only ever sees 127.0.0.1. With this line nginx overwrites any client-sent X-Real-IP with the real
peer address; creation-review-18's edge forwards it to the API for per-network SMS and sign-in limits.

Run as root. Read the active configuration with `nginx -T`, change only the one file holding that location, keep a
root-only backup, check with `nginx -t`, reload, re-read; on any failure the original file is put back and nginx is
checked and reloaded again. Re-running after success changes nothing. Never touches certificates or other locations.
"""
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

NGINX = '/usr/sbin/nginx'
LOCATION = 'location ^~ /mobile-candidate/ {'
ANCHOR = 'proxy_set_header Upgrade "";'
LINE = 'proxy_set_header X-Real-IP $remote_addr;'
BACKUPS = Path('/var/backups/ido-nginx-real-ip')
ENV = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LANG': 'C', 'LC_ALL': 'C'}


def fail(code):
    raise SystemExit(json.dumps(dict(status='nginx-real-ip-refused', code=code)))


def run(*args, check=True):
    result = subprocess.run(list(args), capture_output=True, text=True, env=ENV, timeout=60)
    if check and result.returncode != 0: fail('COMMAND_FAILED_' + Path(args[0]).name.upper())
    return result


def configuration():
    """{path: text} of every file in the active configuration, from `nginx -T` (stdout only)."""
    dump = run(NGINX, '-T').stdout
    parts = re.split(r'^# configuration file (/[^\n:]+):\n', dump, flags=re.M)
    return {parts[i]: parts[i + 1] for i in range(1, len(parts) - 1, 2)}


def block(text):
    """(start, end) of the mobile-candidate location body; refuses anything but exactly one such block."""
    if text.count(LOCATION) != 1: return None
    start = text.index(LOCATION) + len(LOCATION)
    depth, i = 1, start
    while depth and i < len(text):
        depth += {'{': 1, '}': -1}.get(text[i], 0); i += 1
    if depth: fail('LOCATION_UNCLOSED')
    return start, i - 1


def plan(text):
    span = block(text)
    if span is None: return None
    body = text[span[0]:span[1]]
    lines = [line.strip() for line in body.split('\n')]
    if LINE in lines: return 'present'
    if any(line.lower().startswith('proxy_set_header x-real-ip') for line in lines): fail('OTHER_X_REAL_IP_PRESENT')
    if lines.count(ANCHOR) != 1: fail('ANCHOR_NOT_UNIQUE')
    at = body.index(ANCHOR) + len(ANCHOR)
    indent = re.search(r'\n([ \t]*)' + re.escape(ANCHOR), body).group(1)
    return text[:span[0] + at] + '\n' + indent + LINE + text[span[0] + at:]


def main():
    if os.geteuid() != 0: fail('ROOT_REQUIRED')
    files = configuration()
    targets = [(path, plan(text)) for path, text in files.items() if plan(text) is not None]
    if len(targets) != 1: fail('LOCATION_NOT_UNIQUE')
    path, changed = targets[0]
    if changed == 'present':
        print(json.dumps(dict(status='nginx-real-ip-already-present', file=path))); return
    file = Path(path)
    original = file.read_bytes()
    # nginx -T prints the file as nginx read it; refuse if the file on disk differs (an unreloaded edit).
    if original.decode().rstrip('\n') != files[path].rstrip('\n'): fail('FILE_DIFFERS_FROM_ACTIVE_CONFIGURATION')
    changed = plan(original.decode())
    stat = file.stat()
    BACKUPS.mkdir(mode=0o700, parents=True, exist_ok=True)
    backup = BACKUPS / (time.strftime('%Y%m%dT%H%M%S') + '-' + file.name)
    backup.write_bytes(original); os.chmod(backup, 0o400)
    temporary = file.with_name('.' + file.name + '.ido-real-ip')
    temporary.write_text(changed)
    os.chown(temporary, stat.st_uid, stat.st_gid); os.chmod(temporary, stat.st_mode & 0o7777)
    os.replace(temporary, file)
    try:
        if run(NGINX, '-t', check=False).returncode != 0: raise RuntimeError('TEST')
        run('/usr/bin/systemctl', 'reload', 'nginx')
        after = configuration()
        if plan(after.get(path, '')) != 'present': raise RuntimeError('VERIFY')
    except (RuntimeError, SystemExit, subprocess.SubprocessError) as error:
        file.write_bytes(original)
        tested = run(NGINX, '-t', check=False).returncode == 0
        if tested: run('/usr/bin/systemctl', 'reload', 'nginx', check=False)
        print(json.dumps(dict(status='nginx-real-ip-restored', file=path, reason=str(error) or type(error).__name__, originalRestored=True, originalTested=tested)))
        sys.exit(1)
    print(json.dumps(dict(status='nginx-real-ip-applied', file=path, backup=str(backup),
                          beforeSha256=hashlib.sha256(original).hexdigest(), afterSha256=hashlib.sha256(changed.encode()).hexdigest())))


if __name__ == '__main__':
    main()
