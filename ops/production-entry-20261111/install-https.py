"""Add a last-loaded HTTPS entry; keep HTTP/old sites and certificate files intact."""
import fcntl
import fnmatch
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import stat
import time
import types

BASE_SOURCE = None
RENDER_SOURCE = None
HTTPS_TEMPLATE = None
HOOK_TEMPLATE = None
HERE = Path(__file__).resolve().parent
b = types.ModuleType('ido_https_base')
b.__file__ = str(HERE / 'install-http.py')
exec(compile(BASE_SOURCE if BASE_SOURCE is not None else (HERE / 'install-http.py').read_bytes(),
             b.__file__, 'exec'), b.__dict__)
renderer = types.ModuleType('ido_https_renderer')
renderer.__file__ = str(HERE / 'render.py')
exec(compile(RENDER_SOURCE if RENDER_SOURCE is not None else (HERE / 'render.py').read_bytes(),
             renderer.__file__, 'exec'), renderer.__dict__)
CONFIG = Path('/etc/nginx/sites-enabled/zz-ido-production-api-https.conf')
HTTP_CONFIG = Path('/etc/nginx/conf.d/ido-production-api.conf')
OP = Path('/var/lib/ido-api-https-20261111-v1')
BOOT_OP = Path('/var/lib/ido-api-http-bootstrap-20261111-v1')
HOOK = Path('/etc/nginx/ido-production-api/renew-api-certificate.sh')
LINEAGE = Path('/etc/letsencrypt/live/ido-production-api')
ARCHIVE = Path('/etc/letsencrypt/archive/ido-production-api')
CA = Path('/etc/nginx/ido-mobile-candidate/authority.pem')
OPERATION = 'ido-api-https-20261111-v1'
b.OP = OP
b.CONFIG = CONFIG
require, Refused = b.require, b.Refused


def templates():
    raw = HTTPS_TEMPLATE if HTTPS_TEMPLATE is not None else (HERE / 'entry.conf.in').read_bytes()
    try:
        raw = renderer.render_https(raw.decode('utf-8'), str(LINEAGE / 'fullchain.pem'),
                                    str(LINEAGE / 'privkey.pem'), str(CA)).encode('utf-8')
    except ValueError as error:
        raise Refused(str(error)) from None
    hook = HOOK_TEMPLATE if HOOK_TEMPLATE is not None else (HERE / 'api-renewal-deploy-hook.sh.in').read_bytes()
    hook = hook.replace(b'@@EXPECTED_HOST@@', b.HOST.encode())
    require(b'@@' not in raw and b'@@' not in hook, 'UNBOUND_TEMPLATE')
    return raw, hook


def certificate():
    b.checked_dirs(LINEAGE)
    b.checked_dirs(ARCHIVE)
    resolved = {}
    for name in ('fullchain.pem', 'privkey.pem'):
        path = LINEAGE / name
        info = path.lstat()
        require(stat.S_ISLNK(info.st_mode) and info.st_uid == 0 and info.st_gid == 0,
                'CERTIFICATE_LINK_CHANGED')
        target = path.resolve(strict=True)
        require(target.parent == ARCHIVE and re.fullmatch(name[:-4]+r'[0-9]+\.pem', target.name),
                'CERTIFICATE_ARCHIVE_CHANGED')
        info = target.lstat()
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_gid == 0
                and not info.st_mode & 0o022, 'CERTIFICATE_OWNER_CHANGED')
        if name == 'privkey.pem':
            require(not info.st_mode & 0o077, 'PRIVATE_KEY_PERMISSIONS_CHANGED')
        resolved[name] = target
    result = b.command(['/usr/bin/openssl', 'x509', '-in', str(LINEAGE / 'fullchain.pem'),
                        '-noout', '-dates', '-ext', 'subjectAltName'])
    require(result.returncode == 0, 'CERTIFICATE_READ_FAILED')
    text = result.stdout.decode('ascii')
    san = text.split('X509v3 Subject Alternative Name:', 1)
    require(len(san) == 2 and san[1].strip() == 'DNS:api.fcztcx.com', 'CERTIFICATE_DOMAIN_CHANGED')
    require(b.command(['/usr/bin/openssl', 'x509', '-in', str(LINEAGE / 'fullchain.pem'),
                       '-noout', '-checkend', '86400']).returncode == 0, 'CERTIFICATE_EXPIRY_TOO_CLOSE')
    public = b.read_regular(resolved['fullchain.pem'], limit=65536)[0].decode('ascii')
    leaf = public.split('-----END CERTIFICATE-----', 1)[0] + '-----END CERTIFICATE-----'
    return {'leafSha256': b.digest(ssl.PEM_cert_to_DER_cert(leaf)), 'description': text.strip()}


def probe(host, path, verify=True, port=443, cafile=None):
    # Unverified TLS is used only to compare an unknown-SNI default BEFORE/AFTER.
    # Every real API/website check verifies the public chain and hostname.
    context = ssl.create_default_context(cafile=cafile) if verify else ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    if not verify:
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=8)
    transport = socket.create_connection(('127.0.0.1', port), timeout=8)
    try:
        connection.sock = context.wrap_socket(transport, server_hostname=host)
        leaf = b.digest(connection.sock.getpeercert(binary_form=True))
        connection.request('GET', path, headers={'Host': host, 'Connection': 'close'})
        try:
            response = connection.getresponse()
        except http.client.RemoteDisconnected:
            return {'status': 0, 'leafSha256': leaf, 'location': None, 'contentType': None, 'bodySha256': b.digest(b'')}
        body = response.read(262145)
        require(len(body) <= 262144, 'PROBE_RESPONSE_TOO_LARGE')
        return {'status': response.status, 'leafSha256': leaf, 'location': response.getheader('Location'),
                'contentType': response.getheader('Content-Type'), 'bodySha256': b.digest(body)}
    finally:
        connection.close()
        transport.close()


def verify_inputs():
    b.checked_dirs(BOOT_OP)
    receipt = json.loads(b.read_regular(BOOT_OP / 'complete.json', owned=True)[0])
    require(receipt.get('status') == 'http-bootstrap-installed' and receipt.get('challengeReadback') is True
            and receipt.get('challengeRemoved') is True and receipt.get('oldPublicRoutesUnchanged') is True
            and receipt.get('templateSha256') == b.digest(b.template_bytes()), 'HTTP_BOOTSTRAP_NOT_VERIFIED')
    require(b.read_regular(HTTP_CONFIG, owned=True)[0] == b.template_bytes(), 'HTTP_BOOTSTRAP_CONFIG_CHANGED')
    b.checked_dirs(b.WEBROOT / '.well-known/acme-challenge')
    b.checked_dirs(CA.parent)
    b.read_regular(CA, limit=65536)
    upstream = probe('staging.fcztcx.com', '/mobile-candidate/app-api/api/health/ready',
                     port=18443, cafile=str(CA))
    require(upstream['status'] == 200, 'UPSTREAM_NOT_READY')
    return certificate()


def preflight_config(source):
    includes = 0
    wildcard_tls = False
    for filename, raw in source.items():
        for context, words, block in b.directives(raw):
            if words[0] == 'include':
                require(len(words) == 2 and '$' not in words[1], 'INCLUDE_UNEXPECTED')
                pattern = words[1] if words[1].startswith('/') else '/etc/nginx/' + words[1]
                if fnmatch.fnmatchcase(str(CONFIG), pattern):
                    require(filename == '/etc/nginx/nginx.conf' and context == ('http',)
                            and pattern == '/etc/nginx/sites-enabled/*', 'HTTPS_INCLUDE_SCOPE_INVALID')
                    includes += 1
            if filename == str(HTTP_CONFIG):
                continue
            require(not any('ido_production_api_' in word for word in words), 'HTTPS_SYMBOL_CONFLICT')
            if words[0] == 'server_name':
                for host in words[1:]:
                    require(not(host == '.fcztcx.com' or host.startswith('~') or
                                fnmatch.fnmatchcase('api.fcztcx.com', host)), 'HTTPS_HOST_CONFLICT')
            if words[0] == 'listen' and len(words) > 1:
                if words[1] in ('443', '0.0.0.0:443', '*:443') and 'ssl' in words[2:]:
                    require(Path(filename).parent == CONFIG.parent and filename < str(CONFIG),
                            'LEGACY_TLS_LOAD_ORDER_UNSUPPORTED')
                    wildcard_tls = True
    require(includes == 1 and wildcard_tls, 'EXISTING_TLS_AND_UNIQUE_INCLUDE_REQUIRED')
    # This exact include is glob-expanded in order. Refuse unsupported later entries.
    require(all(str(p) < str(CONFIG) for p in CONFIG.parent.iterdir()), 'HTTPS_NOT_LAST_SITE')


def verify_order(source):
    names = list(source)
    require(str(CONFIG) in names, 'HTTPS_CONFIG_NOT_INCLUDED')
    position = names.index(str(CONFIG))
    tls_sources = [name for name, raw in source.items() if name != str(CONFIG) and
                   any(words[0] == 'listen' and len(words) > 1 and
                       words[1] in ('443', '0.0.0.0:443', '*:443') and 'ssl' in words[2:]
                       for _, words, _ in b.directives(raw))]
    # nginx -T prints files, not the full include-expanded instruction sequence.
    # Only earlier direct members of the single sites-enabled glob are supported.
    require(tls_sources and all(Path(name).parent == CONFIG.parent and name < str(CONFIG)
                                and names.index(name) < position for name in tls_sources),
            'HTTPS_LOAD_ORDER_CHANGED')


def verify_new(cert):
    ready = probe('api.fcztcx.com', '/api/health/ready')
    require(ready['status'] == 200 and ready['leafSha256'] == cert['leafSha256'], 'HTTPS_NOT_READY')
    for path in ('/', '/auth/', '/api/agent-runtime/', '/mobile-candidate/app-api/api/health/ready'):
        require(probe('api.fcztcx.com', path)['status'] == 404, 'HTTPS_UNEXPECTED_PUBLIC_ROUTE')
    require(b.http_probe('api.fcztcx.com', '/api/health', 80, False)['status'] == 426, 'HTTP_BUSINESS_CHANGED')
    return ready


def wait_ready(cert):
    stable, last = 0, 'NO_OBSERVATION'
    started = time.monotonic()
    for attempt in range(1, 31):
        try:
            verify_new(cert)
            stable += 1
            if stable == 3:
                return {'attempts': attempt, 'consecutivePasses': stable}
        except (OSError, http.client.HTTPException, Refused) as error:
            stable = 0
            last = str(error) if isinstance(error, Refused) else type(error).__name__
        if time.monotonic() - started > 8:
            break
        time.sleep(.15)
    raise Refused('HTTPS_STABLE_READINESS_FAILED:' + last)


def verify_files(config, hook):
    for path, content, mode in ((CONFIG, config, 0o444), (HOOK, hook, 0o700)):
        raw, info = b.read_regular(path, owned=True)
        require(raw == content and stat.S_IMODE(info.st_mode) == mode, 'INSTALLED_HTTPS_FILE_CHANGED')


def repeat(config, hook):
    receipt = b.load_json('complete.json')
    require(receipt.get('operation') == OPERATION and receipt.get('configSha256') == b.digest(config)
            and receipt.get('hookSha256') == b.digest(hook), 'HTTPS_COMPLETION_CHANGED')
    cert = verify_inputs()
    verify_files(config, hook)
    _, snapshot, source = b.nginx_snapshot()
    b.verify_existing(b.load_json('before-configs.json'), snapshot)
    verify_order(source)
    verify_new(cert)
    require(b.route_probes(receipt['unmatchedHost']) == b.load_json('before-routes.json'), 'OLD_ROUTES_CHANGED')
    require(probe(receipt['unmatchedHost'], '/', False) == b.load_json('before-default-tls.json'), 'OLD_DEFAULT_TLS_CHANGED')
    return {'status': 'https-entry-already-verified', 'readonly': True, 'reloads': 0,
            'receiptSha256': b.digest(b.read_regular(OP / 'complete.json')[0])}


def install():
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == b.HOST, 'WRONG_HOST_OR_USER')
    config, hook = templates()
    for parent in (CONFIG.parent, OP.parent, HOOK.parent.parent):
        b.checked_dirs(parent)
    fresh = not os.path.lexists(OP)
    if fresh:
        OP.mkdir(mode=0o700)
    b.checked_dirs(OP)
    require(stat.S_IMODE(OP.stat().st_mode) == 0o700, 'OPERATION_MODE_CHANGED')
    lock = os.open(OP / 'lock', (os.O_RDWR | os.O_CREAT | os.O_EXCL if fresh else os.O_RDONLY)
                   | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        info = os.fstat(lock)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == info.st_gid == 0
                and stat.S_IMODE(info.st_mode) == 0o600 and info.st_nlink == 1, 'LOCK_CHANGED')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BaseException:
        os.close(lock)
        raise
    created, reload_issued, phase = {}, False, 'preflight'
    hook_dir_identity = None
    try:
        if not fresh:
            require(not (OP / 'failure.json').exists(), 'PRIOR_FAILURE_REQUIRES_REVIEW')
            require((OP / 'complete.json').exists(), 'PRIOR_INCOMPLETE_REQUIRES_REVIEW')
            return repeat(config, hook)
        require(b.command([b.SYSTEMCTL, 'is-active', 'nginx']).returncode == 0, 'NGINX_NOT_ACTIVE')
        require(not os.path.lexists(CONFIG) and not os.path.lexists(HOOK.parent), 'HTTPS_PATH_EXISTS')
        cert = verify_inputs()
        before, snapshot, source = b.nginx_snapshot()
        preflight_config(source)
        b.atomic_new(OP / 'before-nginx-T.txt', before.stdout)
        b.save_json('before-configs.json', snapshot)
        unmatched = 'ido-https-' + secrets.token_hex(8) + '.invalid'
        routes, default = b.route_probes(unmatched), probe(unmatched, '/', False)
        b.save_json('before-routes.json', routes)
        b.save_json('before-default-tls.json', default)
        again, current, _ = b.nginx_snapshot()
        require(current == snapshot and again.stdout == before.stdout, 'PREFLIGHT_CONFIG_CHANGED')
        phase = 'prepare'
        HOOK.parent.mkdir(mode=0o700)
        info = HOOK.parent.lstat()
        hook_dir_identity = (info.st_dev, info.st_ino)
        for path, content, mode in ((HOOK, hook, 0o700), (CONFIG, config, 0o444)):
            def marked(info, path=path, content=content):
                created[path] = (info.st_dev, info.st_ino, content)
            b.atomic_new(path, content, mode, on_created=marked)
        phase = 'nginx-test'
        test = b.command([b.NGINX, '-t'])
        b.atomic_new(OP / 'nginx-t.stderr.txt', test.stderr)
        require(test.returncode == 0, 'NGINX_TEST_FAILED')
        _, current, after_source = b.nginx_snapshot()
        b.verify_existing(snapshot, current)
        verify_order(after_source)
        verify_files(config, hook)
        phase, reload_issued = 'reload-issued', True
        reload_result = b.command([b.SYSTEMCTL, 'reload', 'nginx'])
        b.atomic_new(OP / 'reload.stderr.txt', reload_result.stderr)
        require(reload_result.returncode == 0, 'RELOAD_FAILED_OR_UNKNOWN')
        phase = 'postcheck'
        readiness = wait_ready(cert)
        require(b.route_probes(unmatched) == routes, 'OLD_ROUTES_CHANGED')
        require(probe(unmatched, '/', False) == default, 'OLD_DEFAULT_TLS_CHANGED')
        token, value = secrets.token_urlsafe(32), secrets.token_urlsafe(48).encode()
        token_path = b.WEBROOT / '.well-known/acme-challenge' / token
        b.atomic_new(token_path, value, 0o644)
        try:
            b.verify_challenge(token, value, unmatched)
        finally:
            require(b.read_regular(token_path, owned=True)[0] == value, 'CHALLENGE_CHANGED')
            token_path.unlink()
        final, current, after_source = b.nginx_snapshot()
        b.verify_existing(snapshot, current)
        verify_order(after_source)
        verify_files(config, hook)
        require(b.command([b.SYSTEMCTL, 'is-active', 'nginx']).returncode == 0, 'NGINX_NOT_ACTIVE_AFTER_RELOAD')
        require(certificate() == cert, 'CERTIFICATE_CHANGED_DURING_INSTALL')
        b.atomic_new(OP / 'after-nginx-T.txt', final.stdout)
        receipt = {'status': 'https-entry-installed', 'operation': OPERATION, 'configSha256': b.digest(config),
                   'hookSha256': b.digest(hook), 'certificate': cert, 'unmatchedHost': unmatched,
                   'readiness': readiness, 'oldConfigFilesUnchanged': True, 'oldDefaultTlsUnchanged': True,
                   'oldPublicRoutesUnchanged': True, 'httpChallengeVerified': True, 'httpsEnabled': True,
                   'apiReady': True, 'renewalConfigured': False, 'renewalHookInstalled': True,
                   'businessAccepted': False, 'databaseChanged': False, 'mobileBuilds': 0, 'reloads': 1}
        receipt_sha = b.save_json('complete.json', receipt)
        return dict(receipt, receiptSha256=receipt_sha)
    except BaseException as error:
        if fresh:
            cleanup = None
            if not reload_issued:
                try:
                    for path, (dev, ino, content) in reversed(list(created.items())):
                        raw, info = b.read_regular(path, owned=True)
                        require(raw == content and (info.st_dev, info.st_ino) == (dev, ino), 'CREATED_FILE_CHANGED')
                        path.unlink()
                    if hook_dir_identity is not None:
                        info = HOOK.parent.lstat()
                        require(stat.S_ISDIR(info.st_mode) and
                                (info.st_dev, info.st_ino) == hook_dir_identity, 'CREATED_HOOK_DIRECTORY_CHANGED')
                        HOOK.parent.rmdir()
                except BaseException as cleanup_error:
                    cleanup = type(cleanup_error).__name__
            b.save_json('failure.json', {'phase': phase, 'code': str(error) if isinstance(error, Refused) else type(error).__name__,
                        'reloadIssued': reload_issued, 'automaticRetry': False, 'cleanupError': cleanup,
                        'effectiveState': 'unknown-requires-review' if reload_issued else 'no-reload-issued'})
        raise
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
        os.close(lock)


if __name__ == '__main__':
    import sys
    try:
        require(len(sys.argv) == 1, 'NO_ARGUMENTS_ACCEPTED')
        print(json.dumps(install(), sort_keys=True))
    except BaseException as error:
        print(json.dumps({'status': 'https-entry-stopped', 'code': str(error) if isinstance(error, Refused)
                          else type(error).__name__, 'automaticRetry': False}))
        raise SystemExit(1)
