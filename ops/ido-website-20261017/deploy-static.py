"""IDO /ido/ deployment engine; the delivered plan pins the current site and release.
No remote connections are made except local TLS probes to 127.0.0.1:443.
A deploy plan inserts the first /ido/ include; an update plan swaps the include line of the
previous verified release for a new release, leaving the previous release files and fragment intact.
Usage: sudo python3 -I -B deploy-static.py {preflight|install|rollback} plan.json package.tar.gz
"""
from __future__ import annotations
import argparse
import fcntl
import fnmatch
import gzip
import hashlib
import http.client
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import socket
import ssl
import stat
import subprocess
import tarfile
import tempfile
import time
from types import SimpleNamespace

STATIC_ROOT = Path('/srv/ido-website/releases')
FRAGMENT_ROOT = Path('/etc/nginx/ido-website')
STATE_ROOT = Path('/var/lib/ido-website-deploy')
MAX_ARCHIVE = 50 * 1024 * 1024
MAX_EXPANDED = 48 * 1024 * 1024
EXTENSIONS = {'.html','.css','.js','.mjs','.json','.txt','.xml','.svg','.png','.jpg','.jpeg','.webp','.avif','.ico','.woff','.woff2','.ttf','.otf'}
REGRESSIONS = {'/', '/manage/', '/auth/', '/app-api/health', '/mobile-candidate/app-api/api/health/ready'}
KNOWN_CANDIDATE_HTTP_CONFIG = '/srv/ido-mobile-candidate-v1/nginx/nginx-candidate.http.conf.example'
DEPLOY_FORMAT, UPDATE_FORMAT = 'ido-static-deploy-plan-v1', 'ido-static-update-plan-v1'
RELEASE_PATTERN = r'ido-20261017-[a-f0-9]{16}'


def require(ok, code):
    if not ok:
        raise ValueError(code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def read_file(path, limit, root_owned=False):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    try:
        meta = os.fstat(fd)
        require(stat.S_ISREG(meta.st_mode) and meta.st_nlink == 1 and 0 < meta.st_size <= limit, 'FILE_METADATA_INVALID')
        require(not root_owned or (meta.st_uid == 0 and not (meta.st_mode & 0o022)), 'FILE_OWNERSHIP_INVALID')
        with os.fdopen(fd, 'rb', closefd=False) as stream:
            raw = stream.read(limit + 1)
        require(len(raw) == meta.st_size, 'FILE_CHANGED')
        return raw, meta
    finally:
        os.close(fd)


def trusted_directory(path, create=False, mode=0o755):
    require(path.is_absolute(), 'DIRECTORY_ABSOLUTE_REQUIRED')
    parts = [Path('/')] + list(reversed(path.parents))[1:] + [path]
    for current in dict.fromkeys(parts):
        if not current.exists() and create:
            current.mkdir(mode=mode if current == path else 0o755)
        item = current.lstat()
        require(stat.S_ISDIR(item.st_mode) and item.st_uid == 0 and not (item.st_mode & 0o022), 'DIRECTORY_NOT_TRUSTED')


def immutable_write(path, raw, mode=0o644):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, mode)
    with os.fdopen(fd, 'wb') as stream:
        stream.write(raw); stream.flush(); os.fsync(stream.fileno())


def atomic_replace(path, raw, meta):
    fd, temporary = tempfile.mkstemp(prefix='.ido-website-', dir=path.parent)
    try:
        os.fchmod(fd, stat.S_IMODE(meta.st_mode)); os.fchown(fd, meta.st_uid, meta.st_gid)
        with os.fdopen(fd, 'wb') as stream:
            stream.write(raw); stream.flush(); os.fsync(stream.fileno())
        os.replace(temporary, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(directory)
        finally: os.close(directory)
    finally:
        if os.path.lexists(temporary): os.unlink(temporary)


def tokens(text):
    # Parse syntax only; nginx -t remains the semantic authority.
    output, index = [], 0
    while index < len(text):
        char = text[index]
        if char.isspace(): index += 1; continue
        if char == '#':
            end = text.find('\n', index); index = len(text) if end < 0 else end + 1; continue
        start = index
        if char in '{};': output.append((char, start)); index += 1; continue
        value, quote = '', None
        while index < len(text):
            char = text[index]
            if quote is None and (char.isspace() or char in '{};#'): break
            if char == '\\':
                require(index + 1 < len(text), 'NGINX_ESCAPE_INVALID')
                value += text[index + 1]; index += 2; continue
            if char in ('"', "'"):
                if quote is None: quote = char
                elif quote == char: quote = None
                else: value += char
                index += 1; continue
            value += char; index += 1
        # Empty quoted arguments are valid nginx tokens; require consumed syntax,
        # rather than a nonempty decoded value. Unclosed quotes still fail.
        require(quote is None and index > start, 'NGINX_TOKEN_INVALID')
        output.append((value, start))
        require(len(output) <= 20000, 'NGINX_TOKEN_LIMIT')
    return output


def parse_nginx(text):
    stream, index = tokens(text), 0
    def parse(depth=0, nested=False):
        nonlocal index
        require(depth < 20, 'NGINX_DEPTH_LIMIT')
        nodes = []
        while index < len(stream):
            value, position = stream[index]
            if value == '}':
                require(nested, 'NGINX_BRACE_INVALID'); index += 1; return nodes, position
            require(value not in ('{', ';'), 'NGINX_DIRECTIVE_INVALID')
            name, args = value, []; index += 1
            while index < len(stream) and stream[index][0] not in ('{', '}', ';'):
                args.append(stream[index][0]); index += 1
            require(index < len(stream) and stream[index][0] in ('{', ';'), 'NGINX_TERMINATOR_INVALID')
            marker = stream[index][0]; index += 1
            children, close = parse(depth + 1, True) if marker == '{' else (None, None)
            nodes.append({'name': name, 'args': args, 'children': children, 'close': close, 'start': position})
        require(not nested, 'NGINX_UNCLOSED_BLOCK'); return nodes, None
    nodes, _ = parse()
    return nodes


def location_overlaps_ido(args):
    """True only for a location that could own or shadow the website's own routes.

    The website installs `location = /ido` and `location ^~ /ido/`. An exact match wins over every other
    location, and a ^~ longest-prefix match stops nginx from evaluating regex locations, so regex
    locations cannot take /ido or /ido/... away. Conflicts are therefore an existing /ido exact or prefix
    location, any prefix/exact location under /ido/, or the website's named 404 location. A URI that
    merely contains "/ido" elsewhere (for example /mobile-candidate/static/ido-test-cover.png),
    /ido-assets/ or /idolatry is not a conflict."""
    require(bool(args), 'NGINX_LOCATION_INVALID')
    if args[0] in ('~', '~*'): return False
    if args[0].startswith('@'): return args[0] == '@ido_website_not_found'
    if args[0] in ('=', '^~'):
        require(len(args) == 2, 'NGINX_LOCATION_INVALID')
        uri = args[1]
    else:
        require(len(args) == 1, 'NGINX_LOCATION_INVALID')
        uri = args[0]
    return uri == '/ido' or uri.startswith('/ido/')


def no_ido_locations(nodes):
    for node in nodes:
        if node['name'] == 'location':
            require(not location_overlaps_ido(node['args']), 'IDO_LOCATION_ALREADY_PRESENT')
        if node['children'] is not None: no_ido_locations(node['children'])


def https_server(nodes, domain):
    servers = []
    def walk(items):
        for node in items:
            if node['name'] == 'server' and node['children'] is not None:
                children = node['children']
                names = [arg for item in children if item['name'] == 'server_name' for arg in item['args']]
                listens = [item['args'] for item in children if item['name'] == 'listen']
                is_https = any(args and ('ssl' in args) and (args[0] == '443' or args[0].endswith(':443')) for args in listens)
                if domain in names and is_https: servers.append(node)
            if node['children'] is not None: walk(node['children'])
    walk(nodes)
    require(len(servers) == 1, 'HTTPS_SERVER_NOT_UNIQUE')
    return servers[0]


def server_insert(raw, domain):
    text = raw.decode('utf-8')
    require(not text.startswith('\ufeff'), 'NGINX_BOM_REJECTED')
    target = https_server(parse_nginx(text), domain)
    no_ido_locations(target['children'])
    roots = [node for node in target['children'] if node['name'] == 'location' and node['args'] == ['/'] and node['children'] is not None]
    require(len(roots) == 1, 'ROOT_LOCATION_NOT_UNIQUE')
    offset = text.rfind('\n', 0, roots[0]['start']) + 1
    require(text[offset:roots[0]['start']].strip() == '', 'ROOT_LOCATION_NOT_ON_OWN_LINE')
    return len(text[:offset].encode('utf-8'))


def server_replace(raw, domain, include_path):
    # The update owns exactly the one include line the verified previous install wrote.
    text = raw.decode('utf-8')
    require(not text.startswith('﻿'), 'NGINX_BOM_REJECTED')
    target = https_server(parse_nginx(text), domain)
    no_ido_locations(target['children'])
    includes = [node for node in target['children'] if node['name'] == 'include' and node['args'] == [include_path]]
    require(len(includes) == 1 and text.count(str(FRAGMENT_ROOT) + '/') == 1, 'PREVIOUS_INCLUDE_NOT_UNIQUE')
    start = text.rfind('\n', 0, includes[0]['start']) + 1
    end = text.find('\n', includes[0]['start']) + 1
    require(end > 0 and text[start:end] == f'    include {include_path};\n', 'PREVIOUS_INCLUDE_CHANGED')
    return len(text[:start].encode('utf-8')), len(text[:end].encode('utf-8'))


def package(path, plan):
    raw, _ = read_file(path, MAX_ARCHIVE)
    require(len(raw) == plan['archiveBytes'] and sha(raw) == plan['archiveSha256'], 'ARCHIVE_BINDING_CHANGED')
    with gzip.GzipFile(fileobj=io.BytesIO(raw)) as compressed:
        expanded = compressed.read(MAX_EXPANDED + 1)
    require(len(expanded) <= MAX_EXPANDED, 'ARCHIVE_EXPANSION_LIMIT')
    contents = {}
    with tarfile.open(fileobj=io.BytesIO(expanded), mode='r:') as archive:
        for member in archive:
            require(member.isfile() and member.name not in contents and len(contents) <= 500 and member.mode == 0o644 and member.uid == member.gid == 0, 'ARCHIVE_MEMBER_INVALID')
            path_parts = PurePosixPath(member.name).parts
            require(member.name == PurePosixPath(member.name).as_posix() and not member.name.startswith('/') and all(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]*', part) for part in path_parts), 'ARCHIVE_PATH_INVALID')
            require(0 <= member.size <= 10 * 1024 * 1024, 'ARCHIVE_MEMBER_LIMIT')
            source = archive.extractfile(member)
            require(source is not None, 'ARCHIVE_MEMBER_MISSING')
            contents[member.name] = source.read(member.size + 1)
            require(len(contents[member.name]) == member.size, 'ARCHIVE_MEMBER_CHANGED')
    manifest_raw = contents.get('manifest.json', b'')
    require(sha(manifest_raw) == plan['manifestSha256'], 'MANIFEST_BINDING_CHANGED')
    manifest = json.loads(manifest_raw)
    require(manifest['format'] == 'ido-independent-website-v1' and manifest['basePath'] == '/ido/' and manifest['releaseId'] == plan['releaseId'], 'MANIFEST_SCOPE_INVALID')
    pins = manifest['files']
    require(type(pins) is dict and 1 <= len(pins) <= 500 and 'index.html' in pins, 'MANIFEST_FILES_INVALID')
    require(sha(canonical(pins)) == manifest['contentSha256'] and plan['releaseId'].endswith(manifest['contentSha256'][:16]), 'CONTENT_BINDING_CHANGED')
    require(set(contents) == {'manifest.json', *('site/' + name for name in pins)}, 'ARCHIVE_EXTRA_FILES')
    for name, pin in pins.items():
        require(PurePosixPath(name).suffix.lower() in EXTENSIONS, 'STATIC_EXTENSION_INVALID')
        body = contents['site/' + name]
        require(pin == {'bytes': len(body), 'sha256': sha(body)}, 'STATIC_FILE_BINDING_CHANGED')
    return manifest, contents


def command(argv):
    result = subprocess.run(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, check=False)
    require(result.returncode == 0, 'NGINX_COMMAND_FAILED')


def scope_constant(variable, maps, stack=()):
    # Symbolic proof for a constant map output over every /ido-prefixed request.
    # Unknown regexes/variables are never assumed safe.
    if variable in ('$request_uri', '$uri'): return ('prefix', '/ido')
    if variable in stack or variable not in maps: return None
    source, entries = maps[variable]
    prefix, exact = '', True
    for part in re.split(r'(\$[A-Za-z_][A-Za-z0-9_]*)', source):
        if not part: continue
        value = scope_constant(part, maps, stack + (variable,)) if part.startswith('$') else ('exact', part)
        if value is None: exact = False; break
        prefix += value[1]
        if value[0] != 'exact': exact = False; break
    if not prefix: return None
    fallback = None
    for entry in entries:
        if entry['children'] is not None or len(entry['args']) != 1: return None
        key, output = entry['name'], entry['args'][0]
        if '$' in output: return None
        if key == 'default': fallback = ('exact', output); continue
        if key.startswith('~'):
            matched = re.match(r'^~\*?\^([A-Za-z0-9/_:-]+)', key)
            if not matched: return None
            suffix = key[matched.end():]
            # A quantifier may make the last literal optional (e.g. /x*ido).
            # Accept only an intact literal prefix, optionally followed by a group.
            if suffix not in ('', '$') and not suffix.startswith('(?:'): return None
            depth, escaped, character_class = 0, False, False
            for char in key:
                if escaped: escaped = False; continue
                if char == '\\': escaped = True; continue
                if char == '[': character_class = True; continue
                if char == ']': character_class = False; continue
                if character_class: continue
                if char == '(': depth += 1
                if char == ')': depth -= 1
                if char == '|' and depth == 0: return None
                if depth < 0: return None
            if depth != 0 or escaped or character_class: return None
            key_prefix = matched[1]
            request_prefix = prefix.lower() if key.startswith('~*') else prefix
            key_prefix = key_prefix.lower() if key.startswith('~*') else key_prefix
            if request_prefix.startswith(key_prefix) or key_prefix.startswith(request_prefix): return None
        elif any(char in key for char in '*$'):
            return None
        elif exact and key.lower() == prefix.lower():
            return ('exact', output)
        elif key.lower().startswith(prefix.lower()) or prefix.lower().startswith(key.lower()):
            return None
    return fallback


def current_nginx_scope(plan, owned=None):
    # Never print or save the dump: it may contain unrelated environment-specific values.
    # `owned` maps the previous release's fragment path to its exact bytes; only that file may hold /ido routes.
    owned = owned or {}
    result = subprocess.run(['/usr/sbin/nginx', '-T'], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, check=False)
    require(result.returncode == 0 and 0 < len(result.stdout) <= 2 * 1024 * 1024, 'NGINX_DUMP_UNAVAILABLE')
    dump = result.stdout.decode('utf-8')
    filenames = re.findall(r'^# configuration file ([^\r\n]+):$', dump, re.MULTILINE)
    require(filenames and len(filenames) <= 200, 'NGINX_GRAPH_UNAVAILABLE')
    files, graph = {}, {}
    for name in filenames:
        require(name.startswith('/etc/nginx/') or name in {'/etc/letsencrypt/options-ssl-nginx.conf', KNOWN_CANDIDATE_HTTP_CONFIG}, 'NGINX_GRAPH_PATH_UNSUPPORTED')
        path = Path(name).resolve(strict=True)
        if name == KNOWN_CANDIDATE_HTTP_CONFIG:
            require(path == Path(name), 'CANDIDATE_HTTP_CONFIG_LINK_REJECTED')
        body, _ = read_file(path, 131072, root_owned=True)
        nodes = parse_nginx(body.decode('utf-8'))
        if name in owned: require(path == Path(name) and body == owned[name], 'PREVIOUS_FRAGMENT_CHANGED')
        else: no_ido_locations(nodes)
        files[name] = nodes
        graph[name] = {'resolvedPath': str(path), 'bytes': len(body), 'sha256': sha(body)}
    require(set(owned) <= set(files), 'PREVIOUS_FRAGMENT_NOT_ACTIVE')
    site_names = [name for name in files if graph[name]['resolvedPath'] == plan['sitePath']]
    require(len(site_names) == 1, 'ACTIVE_SITE_NOT_UNIQUE')
    target = https_server(files[site_names[0]], plan['domain'])
    maps = {}
    def collect(nodes):
        for node in nodes:
            if node['name'] == 'map' and len(node['args']) == 2:
                require(node['args'][1] not in maps, 'MAP_NOT_UNIQUE')
                maps[node['args'][1]] = (node['args'][0], node['children'])
            if node['children'] is not None: collect(node['children'])
    for nodes in files.values(): collect(nodes)
    def expand(nodes, ancestry=()):
        require(len(ancestry) < 20, 'INCLUDE_DEPTH_LIMIT')
        for node in nodes:
            if node['name'] != 'include': yield node; continue
            require(len(node['args']) == 1 and node['args'][0].startswith('/'), 'INCLUDE_SCOPE_UNSUPPORTED')
            pattern = node['args'][0]
            matched = [name for name in files if fnmatch.fnmatchcase(name, pattern)]
            if not matched and not any(char in pattern for char in '*?['):
                resolved = str(Path(pattern).resolve(strict=True))
                matched = [name for name in files if graph[name]['resolvedPath'] == resolved]
            require(matched and not set(matched).intersection(ancestry), 'INCLUDE_GRAPH_UNRESOLVED')
            for name in sorted(matched): yield from expand(files[name], ancestry + (name,))
    allowed = {'listen', 'server_name', 'server_tokens', 'root', 'index', 'autoindex', 'charset', 'access_log', 'error_log', 'location', 'add_header', 'expires', 'sendfile', 'tcp_nopush', 'tcp_nodelay', 'send_timeout', 'keepalive_timeout', 'keepalive_requests', 'reset_timedout_connection', 'gzip', 'error_page', 'resolver', 'resolver_timeout'}
    for node in expand(target['children']):
        if node['name'] == 'if':
            condition = ''.join(node['args'])
            match = re.fullmatch(r'\((\$[A-Za-z_][A-Za-z0-9_]*)\)', condition)
            require(match is not None and scope_constant(match[1], maps) == ('exact', '0'), 'SERVER_IF_CANNOT_PROVE_IDO_UNAFFECTED')
        else:
            # Name only (sanitized), never the directive's arguments, so a refusal is diagnosable in one run.
            name_code = re.sub(r'[^A-Z0-9]+', '_', node['name'].upper())[:40].strip('_') or 'UNKNOWN'
            require(node['name'] in allowed or node['name'].startswith(('ssl_', 'client_', 'proxy_', 'gzip_')), 'SERVER_DIRECTIVE_SCOPE_UNSUPPORTED_' + name_code)
    return graph


class LocalTLS(http.client.HTTPSConnection):
    def connect(self):
        sock = socket.create_connection(('127.0.0.1', 443), timeout=8)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def probe(domain, path, limit=10 * 1024 * 1024):
    connection = LocalTLS(domain, timeout=8, context=ssl.create_default_context())
    try:
        connection.request('GET', path, headers={'Host': domain, 'Accept-Encoding': 'identity', 'Connection': 'close'})
        response = connection.getresponse(); body = response.read(limit + 1)
        require(len(body) <= limit, 'PROBE_BODY_LIMIT')
        return {'status': response.status, 'locationSha256': sha((response.getheader('location') or '').encode()), 'bodySha256': sha(body)}
    finally: connection.close()


def regressions(plan):
    return {path: {k: v for k, v in probe(plan['domain'], path).items() if k != 'bodySha256'} for path in plan['regressionPaths']}


def eventually(check, deadline, code):
    # nginx reload returns before all workers necessarily observe the new config.
    while True:
        try:
            if check(): return
        except (OSError, http.client.HTTPException):
            pass
        require(time.monotonic() < deadline, code)
        time.sleep(0.25)


def load_plan(path):
    raw, _ = read_file(path, 65536)
    value = json.loads(raw)
    require(value['format'] in (DEPLOY_FORMAT, UPDATE_FORMAT) and value.get('reviewed') is True, 'PLAN_NOT_REVIEWED')
    require(re.fullmatch(r'[a-z0-9][a-z0-9.-]{1,252}', value['domain']) is not None, 'DOMAIN_INVALID')
    require(re.fullmatch(RELEASE_PATTERN, value['releaseId']) is not None, 'RELEASE_INVALID')
    if value['format'] == UPDATE_FORMAT:
        previous = value.get('previousReleaseId')
        require(type(previous) is str and re.fullmatch(RELEASE_PATTERN, previous) is not None and previous != value['releaseId'], 'PREVIOUS_RELEASE_INVALID')
    else: require('previousReleaseId' not in value, 'PREVIOUS_RELEASE_INVALID')
    site = Path(value['sitePath']); enabled = Path(value['enabledLink'])
    require(site.parent == Path('/etc/nginx/sites-available') and enabled.parent == Path('/etc/nginx/sites-enabled'), 'SITE_SCOPE_INVALID')
    require(site.name == enabled.name and re.fullmatch(r'[A-Za-z0-9_-]+', site.name), 'SITE_NAME_INVALID')
    require(value['regressionPaths'] and set(value['regressionPaths']) <= REGRESSIONS and '/' in value['regressionPaths'], 'REGRESSION_SCOPE_INVALID')
    require(type(value['configurationFiles']) is dict and value['sitePath'] in value['configurationFiles'], 'CONFIGURATION_GRAPH_REQUIRED')
    require(value.get('runtimeNginxScopeCheckRequired') is True, 'NGINX_SCOPE_CHECK_REQUIRED')
    return value, raw


def check_configuration_pins(plan):
    for name, pin in plan['configurationFiles'].items():
        candidate = Path(name)
        require(candidate.is_absolute() and candidate.is_relative_to('/etc/nginx') and candidate.suffix not in {'.pem', '.key'}, 'CONFIGURATION_PATH_INVALID')
        body, _ = read_file(candidate, 131072, root_owned=True)
        require(type(pin) is dict and set(pin) <= {'bytes', 'sha256'} and pin.get('sha256') == sha(body) and (pin.get('bytes') is None or pin['bytes'] == len(body)), 'CURRENT_CONFIGURATION_CHANGED')


def owned_fragments(plan):
    # The previous release's fragment, which only an update plan may find active.
    if plan['format'] != UPDATE_FORMAT: return {}
    return {str(FRAGMENT_ROOT / (plan['previousReleaseId'] + '.conf')): fragment(plan['previousReleaseId'])}


def preflight(plan, archive):
    """Read-only. Returns the replaced byte span: empty at the insertion point for a deploy plan,
    the previous include line for an update plan."""
    require(os.geteuid() == 0 and os.uname().sysname == 'Linux' and socket.gethostname().split('.')[0] == plan['hostname'], 'WRONG_TARGET')
    trusted_directory(Path(plan['sitePath']).parent)
    enabled = Path(plan['enabledLink'])
    trusted_directory(enabled.parent)
    require(enabled.is_symlink() and enabled.lstat().st_uid == 0 and os.readlink(enabled) == plan['sitePath'] and enabled.resolve(strict=True) == Path(plan['sitePath']), 'ENABLED_SITE_CHANGED')
    check_configuration_pins(plan)
    manifest, contents = package(archive, plan)
    original, metadata = read_file(Path(plan['sitePath']), 131072, root_owned=True)
    owned = owned_fragments(plan)
    if owned:
        previous = plan['previousReleaseId']
        (include_path, previous_body), = owned.items()
        require(read_file(Path(include_path), 65536, root_owned=True)[0] == previous_body, 'PREVIOUS_FRAGMENT_CHANGED')
        trusted_directory(STATIC_ROOT / previous / 'site')
        trusted_directory(STATE_ROOT / previous)
        receipt = json.loads(read_file(STATE_ROOT / previous / 'receipt.json', 4096, root_owned=True)[0])
        require(receipt.get('status') == 'local-tls-verified' and receipt.get('releaseId') == previous and receipt.get('afterSha256') == sha(original), 'PREVIOUS_INSTALL_RECEIPT_MISMATCH')
        span = server_replace(original, plan['domain'], include_path)
    else:
        offset = server_insert(original, plan['domain'])
        span = (offset, offset)
    command(['/usr/sbin/nginx', '-t'])
    graph = current_nginx_scope(plan, owned)
    baseline = regressions(plan)
    require(all(200 <= value['status'] < 500 and (path not in plan.get('expectedStatuses', {}) or value['status'] == plan['expectedStatuses'][path]) for path, value in baseline.items()), 'BASELINE_ROUTE_CHANGED')
    if owned: require(probe(plan['domain'], '/ido/')['status'] == 200, 'PREVIOUS_WEBSITE_NOT_SERVED')
    return manifest, contents, original, metadata, span, baseline, graph


def fragment(release):
    # Keep inherited parent security headers: adding add_header here would replace inheritance.
    return (f'location = /ido {{ return 308 /ido/; }}\nlocation ^~ /ido/ {{\n'
            f'    alias {STATIC_ROOT / release / "site"}/;\n'
            '    index index.html; autoindex off; disable_symlinks on; expires -1;\n'
            '    default_type application/octet-stream;\n'
            '    types { text/html html; text/css css; application/javascript js mjs; application/json json; text/plain txt; application/xml xml; image/svg+xml svg; image/png png; image/jpeg jpg jpeg; image/webp webp; image/avif avif; image/x-icon ico; font/woff woff; font/woff2 woff2; font/ttf ttf; font/otf otf; }\n'
            '    limit_except GET HEAD { deny all; }\n'
            '    error_page 404 = @ido_website_not_found;\n}\n'
            'location @ido_website_not_found { default_type text/plain; return 404 "Not found\\n"; }\n').encode()


def restore(plan, state, expected_after):
    site = Path(plan['sitePath'])
    current, _ = read_file(site, 131072, root_owned=True)
    require(sha(current) == expected_after, 'ROLLBACK_REFUSED_CONCURRENT_CONFIGURATION_CHANGE')
    before, _ = read_file(state / 'before.conf', 131072, root_owned=True)
    require(sha(before) == plan['configurationFiles'][str(site)]['sha256'], 'BACKUP_CHANGED')
    metadata = json.loads(read_file(state / 'before.metadata.json', 4096, root_owned=True)[0])
    require(metadata['sha256'] == sha(before) and metadata['bytes'] == len(before) and metadata['uid'] == 0 and type(metadata['gid']) is int and metadata['gid'] >= 0 and type(metadata['mode']) is int and 0 < metadata['mode'] <= 0o777 and not metadata['mode'] & 0o022, 'BACKUP_METADATA_CHANGED')
    atomic_replace(site, before, SimpleNamespace(st_uid=metadata['uid'], st_gid=metadata['gid'], st_mode=metadata['mode']))
    command(['/usr/sbin/nginx', '-t']); command(['/usr/bin/systemctl', 'reload', 'nginx'])
    require(sha(read_file(site, 131072, True)[0]) == sha(before), 'ROLLBACK_SOURCE_MISMATCH')


def install(plan, archive, plan_raw):
    manifest, contents, original, metadata, span, baseline, graph = preflight(plan, archive)
    owned = owned_fragments(plan)
    os.umask(0o022)
    for directory in (STATIC_ROOT, FRAGMENT_ROOT): trusted_directory(directory, create=True)
    trusted_directory(STATE_ROOT, create=True, mode=0o700)
    lock = os.open(STATE_ROOT / 'lock', os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Configuration is rechecked after obtaining the lock and before installing any served file.
        check_configuration_pins(plan)
        require(current_nginx_scope(plan, owned) == graph, 'NGINX_GRAPH_CHANGED_BEFORE_INSTALL')
        require(read_file(Path(plan['sitePath']), 131072, True)[0] == original, 'CONFIGURATION_CHANGED_BEFORE_INSTALL')
        state, release = STATE_ROOT / plan['releaseId'], STATIC_ROOT / plan['releaseId']
        require(not state.exists() and not release.exists(), 'RELEASE_ALREADY_EXISTS_REVIEW_PREVIOUS_RESULT')
        state.mkdir(mode=0o700); release.mkdir(mode=0o755)
        immutable_write(state / 'before.conf', original, 0o600)
        immutable_write(state / 'before.metadata.json', canonical({'sha256': sha(original), 'bytes': len(original), 'uid': metadata.st_uid, 'gid': metadata.st_gid, 'mode': stat.S_IMODE(metadata.st_mode), 'capturedAtUnix': int(time.time())}), 0o600)
        immutable_write(state / 'plan.json', plan_raw, 0o600)
        immutable_write(state / 'baseline.json', canonical(baseline), 0o600)
        immutable_write(state / 'nginx-graph-before.json', canonical(graph), 0o600)
        for name, body in sorted(contents.items()):
            target = release / name; target.parent.mkdir(parents=True, mode=0o755, exist_ok=True)
            immutable_write(target, body, 0o644)
        fragment_path = FRAGMENT_ROOT / (plan['releaseId'] + '.conf')
        immutable_write(fragment_path, fragment(plan['releaseId']))
        insertion = f'    include {fragment_path};\n'.encode()
        after = original[:span[0]] + insertion + original[span[1]:]
        immutable_write(state / 'after.sha256', sha(after).encode(), 0o600)
        # Immutable records precede the single atomic change to the live configuration.
        check_configuration_pins(plan)
        require(current_nginx_scope(plan, owned) == graph, 'NGINX_GRAPH_CHANGED_BEFORE_REPLACE')
        require(read_file(Path(plan['sitePath']), 131072, True)[0] == original, 'CONFIGURATION_CHANGED_BEFORE_REPLACE')
        try:
            atomic_replace(Path(plan['sitePath']), after, metadata)
            command(['/usr/sbin/nginx', '-t']); command(['/usr/bin/systemctl', 'reload', 'nginx'])
            deadline = time.monotonic() + 60
            for name, pin in manifest['files'].items():
                require(time.monotonic() <= deadline, 'POSTFLIGHT_DEADLINE')
                def served():
                    result = probe(plan['domain'], '/ido/' if name == 'index.html' else '/ido/' + name)
                    return result['status'] == 200 and result['bodySha256'] == pin['sha256']
                eventually(served, deadline, 'PUBLIC_STATIC_BODY_CHANGED')
            redirect = probe(plan['domain'], '/ido')
            require(redirect['status'] == 308 and redirect['locationSha256'] in {sha(b'/ido/'), sha(('https://' + plan['domain'] + '/ido/').encode())}, 'IDO_REDIRECT_INVALID')
            require(probe(plan['domain'], '/ido/__missing_' + plan['releaseId'])['status'] == 404, 'IDO_404_INVALID')
            eventually(lambda: regressions(plan) == baseline, deadline, 'EXISTING_ROUTES_CHANGED')
            receipt = {'status': 'local-tls-verified', 'releaseId': plan['releaseId'], 'url': 'https://' + plan['domain'] + '/ido/', 'afterSha256': sha(after), 'files': len(manifest['files']), 'externalInternetVerified': False}
            immutable_write(state / 'receipt.json', canonical(receipt), 0o600)
            return receipt
        except BaseException:
            current, _ = read_file(Path(plan['sitePath']), 131072, root_owned=True)
            if sha(current) != sha(original): restore(plan, state, sha(after))
            eventually(lambda: regressions(plan) == baseline, time.monotonic() + 30, 'ROLLBACK_ROUTE_VERIFICATION_FAILED')
            if owned: eventually(lambda: probe(plan['domain'], '/ido/')['status'] == 200, time.monotonic() + 30, 'ROLLBACK_PREVIOUS_WEBSITE_NOT_SERVED')
            immutable_write(state / 'failure.json', canonical({'status': 'restored-original-configuration', 'releaseId': plan['releaseId']}), 0o600)
            raise ValueError('INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED') from None
    finally:
        os.close(lock)


def rollback(plan):
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == plan['hostname'], 'WRONG_TARGET')
    trusted_directory(STATE_ROOT)
    state = STATE_ROOT / plan['releaseId']; trusted_directory(state)
    stored_plan = json.loads(read_file(state / 'plan.json', 65536, True)[0])
    require(stored_plan == plan, 'ROLLBACK_PLAN_CHANGED')
    expected_after = read_file(state / 'after.sha256', 128, True)[0].decode()
    baseline = json.loads(read_file(state / 'baseline.json', 65536, True)[0])
    lock = os.open(STATE_ROOT / 'lock', os.O_WRONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        restore(plan, state, expected_after)
        eventually(lambda: regressions(plan) == baseline, time.monotonic() + 30, 'ROLLBACK_ROUTE_VERIFICATION_FAILED')
        if plan['format'] == UPDATE_FORMAT:
            eventually(lambda: probe(plan['domain'], '/ido/')['status'] == 200, time.monotonic() + 30, 'ROLLBACK_PREVIOUS_WEBSITE_NOT_SERVED')
            return {'status': 'previous-release-restored', 'releaseId': plan['releaseId'], 'servedReleaseId': plan['previousReleaseId'], 'releaseFilesRetained': True}
        return {'status': 'original-configuration-restored', 'releaseId': plan['releaseId'], 'releaseFilesRetained': True}
    finally: os.close(lock)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['preflight', 'install', 'rollback']); parser.add_argument('plan', type=Path); parser.add_argument('archive', type=Path)
    args = parser.parse_args()
    try:
        plan, raw = load_plan(args.plan)
        if args.action == 'preflight':
            result = preflight(plan, args.archive)
            output = {'status': 'preflight-passed', 'files': len(result[0]['files']), 'filesWritten': 0, 'serviceReloaded': False}
        elif args.action == 'install': output = install(plan, args.archive, raw)
        else: output = rollback(plan)
        print(json.dumps(output, sort_keys=True))
    except BaseException as error:
        code = str(error) if re.fullmatch(r'[A-Z][A-Z0-9_]{1,100}', str(error)) else type(error).__name__
        print(json.dumps({'status': 'refused-or-failed', 'code': code})); raise SystemExit(1)
