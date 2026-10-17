"""Publish the 18 AI-generated back views (labelled "AI生成") next to the existing experience catalog images.

They are the photos the store's back and pendant-back design zones are measured on (design-zones.json pins
each by sha256). Additive only: originals, derivatives and their nginx routes are never changed, and no
product, price or catalog row is touched. The JPEG bytes are embedded in PAYLOAD_B64 by build-back-views-installer.py.
Usage (user-run on the staging host): sudo -n python3 -I -B install-experience-back-views-v1.py preflight|install|rollback
"""
from __future__ import annotations
import argparse
import base64
import hashlib
import http.client
import io
import json
import os
from pathlib import Path
import re
import socket
import ssl
import stat
import subprocess
import tempfile
import time
import zipfile

HOST, DOMAIN = 'ido-staging-app-01', 'staging.fcztcx.com'
VERSION = 'experience-back-views-20261018-v1'
ROOT = Path('/srv/ido-mobile-candidate-v1/static/experience-catalog-v1')
CONF = Path('/etc/nginx/ido-mobile-candidate/experience-20260916-v1.conf')
STATE = Path('/var/backups/ido-experience-back-views-20261018-v1')
BASE = '/mobile-candidate/static/experience-catalog-v1/'
NAME = re.compile(r'(?:(?:tshirt|pants|ski)-0[1-5]|necklace-0[125]-pendant)-back\.jpg')
COUNT = 18
PROBE = 'ski-01-back.jpg'
# Existing behaviour that must not change: the console, the API, an original and its mobile derivative.
REGRESSIONS = ['/', '/manage/', '/mobile-candidate/app-api/api/health/ready', BASE + 'ski-01.png', BASE + 'ski-01.mobile-v1.jpg']
PAYLOAD_B64 = None


def require(ok, code):
    if not ok: raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def payload():
    require(PAYLOAD_B64 is not None, 'PAYLOAD_MISSING')
    raw = base64.b64decode(PAYLOAD_B64, validate=True)
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        manifest = json.loads(archive.read('back-views-manifest.json'))
        require(manifest['version'] == VERSION and manifest['basePath'] == BASE and len(manifest['files']) == COUNT, 'MANIFEST_INVALID')
        require(set(archive.namelist()) == {'back-views-manifest.json'} | {item['name'] for item in manifest['files']}, 'ARCHIVE_MEMBERS_INVALID')
        files = {}
        for item in manifest['files']:
            data = archive.read(item['name'])
            require(NAME.fullmatch(item['name']) is not None and item['source'] == re.sub(r'(-pendant)?-back\.jpg$', '.png', item['name']), 'NAME_INVALID')
            require(data[:3] == b'\xff\xd8\xff' and len(data) == item['bytes'] and sha(data) == item['sha256'], 'BACK_VIEW_BINDING_CHANGED')
            files[item['name']] = (item, data)
    return manifest, files, sha(raw)


def read_regular(path, limit=1 << 20):
    meta = path.lstat()
    require(stat.S_ISREG(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022 and meta.st_size <= limit, 'FILE_NOT_TRUSTED')
    return path.read_bytes(), meta


def command(argv):
    result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=30, check=False)
    require(result.returncode == 0, 'NGINX_COMMAND_FAILED')
    return result.stdout


class LocalTLS(http.client.HTTPSConnection):
    def connect(self):
        self.sock = self._context.wrap_socket(socket.create_connection(('127.0.0.1', 443), timeout=8), server_hostname=self.host)


def probe(path):
    connection = LocalTLS(DOMAIN, timeout=8, context=ssl.create_default_context())
    try:
        connection.request('GET', path, headers={'Host': DOMAIN, 'Accept-Encoding': 'identity', 'Connection': 'close'})
        response = connection.getresponse(); body = response.read(8 * 1024 * 1024)
        return {'status': response.status, 'type': response.getheader('content-type') or '', 'sha256': sha(body)}
    finally: connection.close()


def regressions():
    # Status and content type only for dynamic pages; image bodies are immutable and compared exactly.
    return {path: probe(path) if path.startswith(BASE) else {key: value for key, value in probe(path).items() if key != 'sha256'} for path in REGRESSIONS}


def eventually(check, seconds, code):
    deadline = time.monotonic() + seconds
    while True:
        try:
            if check(): return
        except (OSError, http.client.HTTPException): pass
        require(time.monotonic() < deadline, code)
        time.sleep(0.25)


def block(name):
    return ('\nlocation = ' + BASE + name + ' {\n'
            '    alias ' + str(ROOT / name) + ';\n    disable_symlinks on;\n    types { }\n    default_type image/jpeg;\n'
            '    add_header X-Content-Type-Options nosniff always;\n    add_header Cache-Control "public, max-age=31536000, immutable" always;\n'
            '    limit_except GET { deny all; }\n}\n')


def atomic_replace(path, raw, meta):
    fd, temporary = tempfile.mkstemp(prefix='.ido-back-views-', dir=path.parent)
    try:
        os.fchmod(fd, stat.S_IMODE(meta.st_mode)); os.fchown(fd, meta.st_uid, meta.st_gid)
        with os.fdopen(fd, 'wb') as stream: stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.lexists(temporary): os.unlink(temporary)


def write_new(path, data, mode=0o644):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode), 'wb') as target:
        target.write(data); target.flush(); os.fsync(target.fileno())


def preflight():
    """Read-only. Returns the payload, the current configuration and the baseline of existing routes."""
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == HOST, 'WRONG_TARGET')
    manifest, files, archive_sha = payload()
    require(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.resolve() == ROOT, 'IMAGE_ROOT_CHANGED')
    before, meta = read_regular(CONF)
    require(b'.mobile-v1.jpg' in before and b'-back.jpg' not in before, 'IMAGE_CONFIG_UNEXPECTED')
    require(('# configuration file ' + str(CONF) + ':').encode() in command(['/usr/sbin/nginx', '-T']), 'IMAGE_CONFIG_NOT_ACTIVE')
    require(not (STATE / 'receipt.json').exists(), 'ALREADY_INSTALLED')
    for name, (item, data) in files.items():
        source = ROOT / item['source']
        require(source.is_file() and not source.is_symlink() and sha(source.read_bytes()) == item['sourceSha256'], 'ORIGINAL_CHANGED:' + item['source'])
        target = ROOT / name
        # A file left by an earlier failed attempt is reused only if it is byte-identical; it is not routed yet.
        require(not target.exists() or (not target.is_symlink() and target.read_bytes() == data), 'TARGET_EXISTS_DIFFERENT:' + name)
    command(['/usr/sbin/nginx', '-t'])
    baseline = regressions()
    require(all(value['status'] < 500 for value in baseline.values()) and baseline[BASE + 'ski-01.png']['status'] == 200, 'BASELINE_UNHEALTHY')
    require(probe(BASE + PROBE)['status'] == 404, 'BACK_VIEW_ROUTE_ALREADY_SERVED')
    return manifest, files, archive_sha, before, meta, baseline


def restore(before, meta, after):
    current, _ = read_regular(CONF)
    require(sha(current) == sha(after), 'ROLLBACK_REFUSED_CONCURRENT_CONFIGURATION_CHANGE')
    atomic_replace(CONF, before, meta)
    command(['/usr/sbin/nginx', '-t']); command(['/usr/bin/systemctl', 'reload', 'nginx.service'])


def install():
    manifest, files, archive_sha, before, meta, baseline = preflight()
    os.umask(0o022)
    STATE.mkdir(mode=0o700, exist_ok=True)
    require(STATE.lstat().st_uid == 0 and not STATE.is_symlink(), 'STATE_NOT_TRUSTED')
    attempt = STATE / ('attempt-%d' % time.time_ns()); attempt.mkdir(mode=0o700)
    write_new(attempt / 'before.conf', before, 0o600)
    write_new(attempt / 'baseline.json', json.dumps(baseline, sort_keys=True).encode(), 0o600)
    for name, (_, data) in sorted(files.items()):
        if not (ROOT / name).exists(): write_new(ROOT / name, data)
    after = before + ''.join(block(name) for name in sorted(files)).encode()
    write_new(attempt / 'after.sha256', sha(after).encode(), 0o600)
    require(read_regular(CONF)[0] == before, 'CONFIGURATION_CHANGED_BEFORE_REPLACE')
    atomic_replace(CONF, after, meta)
    try:
        command(['/usr/sbin/nginx', '-t']); command(['/usr/bin/systemctl', 'reload', 'nginx.service'])
        for name, (item, _) in sorted(files.items()):
            eventually(lambda: (lambda result: result['status'] == 200 and result['type'] == 'image/jpeg' and result['sha256'] == item['sha256'])(probe(BASE + name)), 60, 'BACK_VIEW_NOT_SERVED')
        eventually(lambda: regressions() == baseline, 60, 'EXISTING_ROUTES_CHANGED')
        receipt = {'status': 'back-views-verified', 'version': VERSION, 'files': len(files), 'bytes': manifest['bytes'],
                   'archiveSha256': archive_sha, 'configBeforeSha256': sha(before), 'configAfterSha256': sha(after),
                   'attempt': attempt.name, 'originalsPreserved': True, 'catalogRowsChanged': 0}
        write_new(STATE / 'receipt.json', json.dumps(receipt, sort_keys=True).encode(), 0o600)
        return receipt
    except BaseException:
        restore(before, meta, after)
        eventually(lambda: regressions() == baseline, 30, 'ROLLBACK_ROUTE_VERIFICATION_FAILED')
        write_new(attempt / 'failure.json', b'{"status":"restored-original-configuration"}', 0o600)
        raise ValueError('INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED') from None


def rollback():
    """Unroutes the back views; their files stay on disk unreferenced. Originals are untouched."""
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == HOST, 'WRONG_TARGET')
    receipt = json.loads(read_regular(STATE / 'receipt.json')[0])
    attempt = STATE / receipt['attempt']
    before, _ = read_regular(attempt / 'before.conf')
    require(sha(before) == receipt['configBeforeSha256'], 'BACKUP_CHANGED')
    baseline = json.loads(read_regular(attempt / 'baseline.json')[0])
    current, meta = read_regular(CONF)
    restore(before, meta, current if sha(current) == receipt['configAfterSha256'] else b'')
    eventually(lambda: regressions() == baseline and probe(BASE + PROBE)['status'] == 404, 30, 'ROLLBACK_ROUTE_VERIFICATION_FAILED')
    os.replace(STATE / 'receipt.json', attempt / 'rolled-back-receipt.json')
    return {'status': 'back-views-unrouted', 'version': VERSION, 'originalsPreserved': True}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['preflight', 'install', 'rollback'])
    action = parser.parse_args().action
    try:
        if action == 'preflight':
            result = preflight()
            output = {'status': 'preflight-passed', 'version': VERSION, 'files': len(result[1]), 'filesWritten': 0, 'nginxReloaded': False}
        elif action == 'install': output = install()
        else: output = rollback()
        print(json.dumps(output, sort_keys=True))
    except BaseException as error:
        code = str(error) if re.fullmatch(r'[A-Z][A-Z0-9_]{1,100}(:[A-Za-z0-9._-]+)?', str(error)) else type(error).__name__
        print(json.dumps({'status': 'refused-or-failed', 'code': code})); raise SystemExit(1)
