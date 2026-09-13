"""Add only /manage routing to the verified staging vhost under the switch lease."""
import hashlib
import json
import os
from pathlib import Path
import re
import types

CONTROL = Path('/srv/ido-mobile-candidate-v1/management-switch-20260913-v2/switch-management-runtime.py')
PIN = '546197ecc00b05110d8942b5a98b7799cffb50f887e007515b5d8ff8494b4d0d'
SITE = Path('/etc/nginx/sites-available/ido-staging')
SITE_SHA = 'a281a700c9815ce02d1f9a5d33338a032f79f88132a286301da9d0912b16b8df'
LOCATIONS = Path('/etc/nginx/ido-mobile-candidate/nginx-candidate.locations.34bcd68236c945dcaa6c181b1d505867.logs-v4.conf')
LOCATION_SHA = 'fadece310e99f58c8567c86dcb9a90a0977c095b6a9f9f99de39822d457a0447'
FRAGMENT = Path('/etc/nginx/ido-mobile-candidate/management-20260914-v1.conf')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def require(value):
    if not value:
        raise ValueError('MANAGEMENT_ROUTING_REFUSED')


def derive(site, locations):
    require(digest(site) == SITE_SHA and digest(locations) == LOCATION_SHA)
    start = locations.index(b'location ^~ /mobile-candidate/ {')
    end = locations.index(b'\nlocation @ido_mobile_candidate_unavailable', start)
    block = locations[start:end]
    guard_start = block.index(b'    # Encoded aliases')
    guard_end = block.index(b'    # No URI suffix', guard_start)
    block = block[:guard_start] + b'    # The management edge validates the unchanged raw request URI.\n' + block[guard_end:]
    # Retain verified TLS upstream, body bounds, no retries and query-free logs.
    fragment = (block.replace(b'location ^~ /mobile-candidate/ {', b'location = /manage {', 1)
                + b'\n' + block.replace(b'location ^~ /mobile-candidate/ {', b'location ^~ /manage/ {', 1))
    anchor = b'    location / {\n'
    require(site.count(anchor) == 1)
    updated = site.replace(anchor, b'    include ' + str(FRAGMENT).encode() + b';\n\n' + anchor, 1)
    return updated, fragment


def atomic(C, raw):
    temp = SITE.with_name('ido-staging.management-20260914.new')
    require(not temp.exists() and not temp.is_symlink())
    C.write_new(temp, raw)
    os.replace(temp, SITE)
    C.fsync_directory(SITE.parent)


def run():
    # Bootstrap root public-file verification without reading any credential.
    import stat
    for path in (CONTROL.parent, *CONTROL.parent.parents):
        meta = path.lstat()
        require(stat.S_ISDIR(meta.st_mode) and meta.st_uid == 0 and not meta.st_mode & 0o022)
    descriptor = (CONTROL.parent / 'delivery.json').read_bytes()
    require(digest(descriptor) == PIN)
    raw = CONTROL.read_bytes()
    require(json.loads(descriptor)['files'][CONTROL.name] == {'bytes': len(raw), 'sha256': digest(raw)})
    module = types.ModuleType('management_route_parent')
    module.__file__ = str(CONTROL)
    exec(compile(raw, str(CONTROL), 'exec'), module.__dict__)
    op = module.operator(PIN)
    try:
        op.acquire()
        require(op.progress.value['revision'] == 211 and op.progress.value['managementActivation']['stage'] == 'repair-required')
        require(op.state()[1] == op.after and op.state()[0]['status'] == 'ready')
        require(not op.C.module(op.after / 'runtime/linux-admission.py').verify())
        before = op.C.read(SITE)
        after, fragment = derive(before, op.C.read(LOCATIONS))
        op.C.command(['/usr/sbin/nginx', '-t'])
        op.C.write_new(CONTROL.parent / 'nginx-site-before.conf', before)
        op.C.write_new(FRAGMENT, fragment)
        op.assert_lease()
        require(op.C.read(SITE) == before)
        atomic(op.C, after)
        try:
            op.C.command(['/usr/sbin/nginx', '-t'])
            op.C.command(['/usr/bin/systemctl', 'reload', 'nginx'])
            op.management_ready()
        except Exception:
            require(op.C.read(SITE) == after)
            atomic(op.C, before)
            op.C.command(['/usr/sbin/nginx', '-t'])
            op.C.command(['/usr/bin/systemctl', 'reload', 'nginx'])
            raise
        receipt = {'siteBeforeSha256': digest(before), 'siteAfterSha256': digest(after),
                   'fragment': str(FRAGMENT), 'fragmentSha256': digest(fragment), 'nginxValidated': True}
        op.update('routing-installed', routing=receipt)
        return receipt
    finally:
        if op.progress:
            op.progress.close()


if __name__ == '__main__':
    try:
        print(json.dumps(run()))
    except Exception as error:
        code = str(error)
        print(json.dumps({'status': 'routing-stopped', 'code': code if re.fullmatch('[A-Z][A-Z0-9_]{1,100}', code) else 'MANAGEMENT_ROUTING_FAILED'}))
        raise SystemExit(1)
