# Review source commit: 414ef72d9e0dde475897004c66dd62c6a835d860
"""Versioned HTTP-only ACME bootstrap. No DNS, Certbot, HTTPS, API or DB changes."""
import fcntl
import fnmatch
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import stat
import subprocess
import time

HOST = "ido-staging-app-01"
CONFIG = Path("/etc/nginx/conf.d/ido-production-api.conf")
WEBROOT = Path("/var/lib/letsencrypt/ido-production-api")
OP = Path("/var/lib/ido-api-http-bootstrap-20261111-v1")
NGINX = "/usr/sbin/nginx"
SYSTEMCTL = "/usr/bin/systemctl"
OPERATION = "ido-api-http-bootstrap-20261111-v1"
HTTP_TEMPLATE = b'# Shared HTTP-01 entry for bootstrap and full stages. Include once at http{} level.\n# No certificate, upstream, issuer or business route is required for bootstrap.\nmap $http_host $ido_production_api_http_authority {\n    default 0;\n    "api.fcztcx.com" 1;\n    "api.fcztcx.com:80" 1;\n}\nmap $request_uri $ido_production_api_acme_path {\n    default 0;\n    "~^/\\.well-known/acme-challenge/[A-Za-z0-9_-]{22,256}$" 1;\n}\nlog_format ido_production_api_safe escape=json\n    \'{"time":"$time_iso8601","id":"$request_id","status":$status,\'\n    \'"bytes":$body_bytes_sent,"seconds":"$request_time",\'\n    \'"upstream_status":"$upstream_status","upstream_seconds":"$upstream_response_time"}\';\nserver {\n    listen 80;\n    server_name api.fcztcx.com;\n    access_log /var/log/nginx/ido-production-api.access.log ido_production_api_safe;\n    error_log /var/log/nginx/ido-production-api.error.log error;\n    default_type application/json;\n    add_header Cache-Control no-store always;\n    if ($ido_production_api_http_authority = 0) {\n        return 421 \'{"error":"ENTRY_AUTHORITY_REJECTED"}\';\n    }\n    # Dedicated public challenge files only. Raw-URI validation prevents nginx\n    # normalization from admitting encoded names, traversal or duplicate slashes.\n    location ~ "^/\\.well-known/acme-challenge/[A-Za-z0-9_-]{22,256}$" {\n        if ($ido_production_api_acme_path = 0) { return 404; }\n        if ($request_method !~ "^(GET|HEAD)$") { return 405; }\n        root /var/lib/letsencrypt/ido-production-api;\n        default_type text/plain;\n        autoindex off;\n        disable_symlinks on;\n        open_file_cache off;\n        try_files $uri =404;\n    }\n    location /.well-known/acme-challenge/ { return 404; }\n    location / { return 426 \'{"error":"HTTPS_REQUIRED"}\'; }\n}\n'  # Package builder embeds committed http-entry.conf.in bytes here.
HTTP_TEMPLATE_SHA256 = "060412403a5f50d6f8f0613ed6e9031743f3d22d9addd79193dc6188d063107d"
MAX_CONFIG = 4000000


class Refused(RuntimeError):
    pass


def require(ok, code):
    if not ok:
        raise Refused(code)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def command(argv, timeout=20):
    return subprocess.run(argv, capture_output=True, timeout=timeout)


def checked_dirs(path):
    """New-operation paths never traverse symlinks or writable parent directories."""
    path = Path(path)
    require(path.is_absolute(), "PATH_NOT_ABSOLUTE")
    current = Path("/")
    for part in path.parts[1:]:
        current = current / part
        st = current.lstat()
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and st.st_gid == 0
                and not st.st_mode & 0o022, "DIRECTORY_BOUNDARY_CHANGED")
    return path


def read_regular(path, limit=MAX_CONFIG, owned=False):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)
    try:
        st = os.fstat(fd)
        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_gid == 0
                and not st.st_mode & 0o022 and st.st_size <= limit,
                "FILE_BOUNDARY_CHANGED")
        if owned:
            require(st.st_nlink == 1, "OWNED_FILE_LINK_CHANGED")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            raw = stream.read(limit + 1)
        require(len(raw) <= limit, "FILE_TOO_LARGE")
        return raw, st
    finally:
        os.close(fd)


def atomic_new(path, raw, mode=0o600, on_created=None):
    """Exclusive temp + atomic no-replace hard link; never overwrite an old path."""
    checked_dirs(path.parent)
    temporary = path.parent / (".ido-new-" + secrets.token_hex(12))
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, "wb", closefd=False) as stream:
            stream.write(raw)
            stream.flush()
            os.fchmod(fd, mode)
            os.fsync(fd)
        os.link(temporary, path, follow_symlinks=False)
        if on_created is not None:
            on_created(os.fstat(fd))
    finally:
        os.close(fd)
        temporary.unlink()
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def save_json(name, value):
    raw = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()
    atomic_new(OP / name, raw)
    return digest(raw)


def load_json(name):
    return json.loads(read_regular(OP / name, owned=True)[0])


def template_bytes():
    raw = HTTP_TEMPLATE
    if raw is None:
        raw = Path(__file__).with_name("http-entry.conf.in").read_bytes()
    require(isinstance(raw, bytes) and digest(raw) == HTTP_TEMPLATE_SHA256, "HTTP_TEMPLATE_CHANGED")
    return raw


def tokens(raw):
    """Small nginx lexer for context/include checks; nginx -T remains the syntax authority."""
    text = raw.decode("utf-8")
    result, word, quote, index = [], [], None, 0
    while index < len(text):
        char = text[index]
        if char == "\\":
            require(index + 1 < len(text), "CONFIG_ESCAPE_INVALID")
            word.extend((char, text[index + 1])); index += 2; continue
        if quote:
            if char == quote:
                quote = None
            else:
                word.append(char)
        elif char in ("'", '"'):
            quote = char
        elif char == "#":
            while index < len(text) and text[index] != "\n":
                index += 1
            continue
        elif char == "$" and text[index:index + 2] == "${":
            end = text.find("}", index + 2)
            require(end >= 0, "CONFIG_VARIABLE_INVALID")
            word.append(text[index:end + 1]); index = end + 1; continue
        elif char.isspace() or char in "{};":
            if word:
                result.append("".join(word)); word = []
            if char in "{};":
                result.append(char)
        else:
            word.append(char)
        index += 1
    require(quote is None, "CONFIG_QUOTE_INVALID")
    if word:
        result.append("".join(word))
    return result


def directives(raw):
    stack, words, output = [], [], []
    for token in tokens(raw):
        if token == "{":
            require(bool(words), "CONFIG_BLOCK_INVALID")
            output.append((tuple(stack), words, True))
            stack.append(words[0]); words = []
        elif token == "}":
            require(bool(stack) and not words, "CONFIG_BLOCK_INVALID")
            stack.pop()
        elif token == ";":
            require(bool(words), "CONFIG_DIRECTIVE_INVALID")
            output.append((tuple(stack), words, False)); words = []
        else:
            words.append(token)
    require(not stack and not words, "CONFIG_PARSE_INCOMPLETE")
    return output


def config_snapshot(raw):
    paths = re.findall(rb"^# configuration file (/[^\r\n]+):$", raw, re.M)
    require(1 <= len(paths) <= 128 and len(paths) == len(set(paths)), "CONFIG_FILES_INVALID")
    snapshot, source = {}, {}
    for encoded in paths:
        path = Path(encoded.decode("utf-8"))
        require(path.is_absolute() and ".." not in path.parts, "CONFIG_FILE_PATH_INVALID")
        # Existing sites-enabled/module symlinks are allowed only if root-owned.
        current = Path("/")
        for part in path.parts[1:]:
            current = current / part
            st = current.lstat()
            require(st.st_uid == 0 and st.st_gid == 0, "OLD_CONFIG_OWNER_CHANGED")
            require(stat.S_ISLNK(st.st_mode) or not st.st_mode & 0o022, "OLD_CONFIG_WRITABLE")
        target = path.resolve(strict=True)
        checked_dirs(target.parent)
        content, st = read_regular(target)
        snapshot[str(path)] = dict(target=str(target), sha256=digest(content),
                                   mode=stat.S_IMODE(st.st_mode), uid=st.st_uid, gid=st.st_gid)
        source[str(path)] = content
    require("/etc/nginx/nginx.conf" in source, "NGINX_MAIN_CONFIG_NOT_OBSERVED")
    return snapshot, source


def nginx_snapshot():
    result = command([NGINX, "-T"])
    require(result.returncode == 0 and len(result.stdout) <= MAX_CONFIG, "NGINX_T_FAILED")
    snapshot, source = config_snapshot(result.stdout)
    return result, snapshot, source


def preflight_config(source):
    expected_include = 0
    explicit_default = False
    for filename, raw in source.items():
        for context, words, block in directives(raw):
            require(not any("ido_production_api" in word for word in words), "ENTRY_SYMBOL_CONFLICT")
            if words[0] == "server_name":
                for host in words[1:]:
                    require(not (host == "api.fcztcx.com" or host == ".fcztcx.com"
                                 or fnmatch.fnmatchcase("api.fcztcx.com", host)
                                 or host.startswith("~")), "ENTRY_HOST_CONFLICT")
            if words[0] == "listen" and len(words) > 1:
                if words[1] in ("80", "0.0.0.0:80", "*:80") and "default_server" in words[2:]:
                    explicit_default = True
            if words[0] == "include":
                require(len(words) == 2 and "$" not in words[1], "INCLUDE_UNEXPECTED")
                pattern = words[1] if words[1].startswith("/") else "/etc/nginx/" + words[1]
                if fnmatch.fnmatchcase(str(CONFIG), pattern):
                    require(filename == "/etc/nginx/nginx.conf" and context == ("http",)
                            and pattern == "/etc/nginx/conf.d/*.conf", "ENTRY_INCLUDE_SCOPE_INVALID")
                    expected_include += 1
    require(expected_include == 1, "HTTP_INCLUDE_NOT_UNIQUE")
    require(explicit_default, "EXISTING_HTTP_DEFAULT_REQUIRED")


def http_probe(host, path, port=443, tls=True, method="GET"):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    if tls:
        transport = socket.create_connection(("127.0.0.1", port), timeout=8)
        try:
            connection.sock = ssl.create_default_context().wrap_socket(transport, server_hostname=host)
        except BaseException:
            transport.close(); raise
    try:
        connection.request(method, path, headers={"Host": host, "Connection": "close"})
        try:
            response = connection.getresponse()
        except http.client.RemoteDisconnected:
            return dict(status=0, location=None, contentType=None, bodySha256=digest(b""),
                        body=b"", bounded=True)
        # Public responses only; bounded bytes support random challenge verification.
        body = response.read(262145)
        return dict(status=response.status, location=response.getheader("Location"),
                    contentType=response.getheader("Content-Type"), bodySha256=digest(body),
                    body=body, bounded=len(body) <= 262144)
    finally:
        connection.close()


def route_probes(unmatched):
    routes = [("fcztcx.com", "/", 80, False), ("www.fcztcx.com", "/", 80, False),
              (unmatched, "/", 80, False), ("127.0.0.1", "/", 80, False),
              ("fcztcx.com", "/", 443, True),
              ("staging.fcztcx.com", "/mobile-candidate/app-api/api/health/ready", 443, True)]
    results = []
    for host, path, port, tls in routes:
        result = http_probe(host, path, port, tls)
        if host in (unmatched, "127.0.0.1"):
            require(result["status"] == 0 or 200 <= result["status"] < 500, "OLD_DEFAULT_ROUTE_UNHEALTHY")
        else:
            require(200 <= result["status"] < 400, "OLD_PUBLIC_ROUTE_UNHEALTHY")
        if host == "staging.fcztcx.com" and tls:
            require(result["status"] == 200, "OLD_HEALTH_ROUTE_NOT_READY")
        results.append(dict(host=host, path=path, port=port, tls=tls,
                            status=result["status"], location=result["location"],
                            contentType=result["contentType"]))
    return results


def verify_challenge(token, value, unmatched, check_write=True):
    path = "/.well-known/acme-challenge/" + token
    response = http_probe("api.fcztcx.com", path, 80, False)
    require(response["status"] == 200 and response["body"] == value, "CHALLENGE_READBACK_FAILED")
    for host in (unmatched, "127.0.0.1"):
        response = http_probe(host, path, 80, False)
        require(value not in response["body"], "CHALLENGE_WRONG_HOST_EXPOSED")
    for invalid in ("/.well-known/acme-challenge/", path + "?invalid=1",
                    "/.well-known/acme-challenge/%" + format(ord(token[0]), "02x") + token[1:],
                    "/x/../.well-known/acme-challenge/" + token, "/api/health"):
        response = http_probe("api.fcztcx.com", invalid, 80, False)
        require(response["status"] in (400, 403, 404, 426) and value not in response["body"],
                "CHALLENGE_INVALID_PATH_ADMITTED")
    if check_write:
        require(http_probe("api.fcztcx.com", path, 80, False, "POST")["status"] == 405,
                "CHALLENGE_WRITE_ADMITTED")
    require(http_probe("api.fcztcx.com", "/api/health", 80, False)["status"] == 426,
            "HTTP_BUSINESS_ROUTE_OPENED")


def wait_for_challenge(token, value, unmatched):
    # A graceful reload briefly serves both old and new workers. Observe the full
    # new route contract three times in a row; never issue another reload here.
    transient = {"CHALLENGE_READBACK_FAILED", "CHALLENGE_INVALID_PATH_ADMITTED",
                 "HTTP_BUSINESS_ROUTE_OPENED"}
    started = time.monotonic()
    stable, last = 0, "NO_OBSERVATION"
    for attempt in range(1, 31):
        try:
            verify_challenge(token, value, unmatched, False)
        except Refused as error:
            if str(error) not in transient:
                raise  # Wrong-Host disclosure and unknown failures are immediate.
            stable, last = 0, str(error)
        except (OSError, http.client.HTTPException) as error:
            stable, last = 0, type(error).__name__
        else:
            stable += 1
            if stable == 3:
                return dict(attempts=attempt, consecutivePasses=stable,
                            elapsedSeconds=round(time.monotonic() - started, 3), reloads=1)
        if time.monotonic() - started >= 5:
            break
        time.sleep(0.15)
    raise Refused("ENTRY_STABLE_READINESS_FAILED:" + last)


def verify_existing(snapshot, current):
    require(set(current) == set(snapshot) | {str(CONFIG)}, "NGINX_CONFIG_SET_CHANGED")
    require(all(current[name] == value for name, value in snapshot.items()), "OLD_CONFIG_CHANGED")


def verify_owned(template):
    checked_dirs(CONFIG.parent)
    content, st = read_regular(CONFIG, owned=True)
    require(content == template and stat.S_IMODE(st.st_mode) == 0o444, "INSTALLED_CONFIG_CHANGED")
    for path in (WEBROOT, WEBROOT / ".well-known", WEBROOT / ".well-known/acme-challenge"):
        checked_dirs(path)
        require(stat.S_IMODE(path.stat().st_mode) == 0o755, "WEBROOT_MODE_CHANGED")


def verify_complete(template):
    receipt = load_json("complete.json")
    require(receipt.get("operation") == OPERATION and receipt.get("templateSha256") == digest(template),
            "COMPLETION_BINDING_CHANGED")
    verify_owned(template)
    _, current, _ = nginx_snapshot()
    verify_existing(load_json("before-configs.json"), current)
    require(route_probes(receipt["unmatchedHost"]) == load_json("before-routes.json"),
            "OLD_PUBLIC_ROUTES_CHANGED")
    missing = "/.well-known/acme-challenge/" + receipt["challengeToken"]
    require(http_probe("api.fcztcx.com", missing, 80, False)["status"] == 404,
            "OLD_CHALLENGE_TOKEN_REAPPEARED")
    require(http_probe("api.fcztcx.com", "/api/health", 80, False)["status"] == 426,
            "HTTP_BUSINESS_ROUTE_OPENED")
    return dict(status="http-bootstrap-already-verified", operation=OPERATION,
                readonly=True, reloads=0, servicesChanged=False, receiptSha256=digest(read_regular(OP / "complete.json")[0]))


def install():
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == HOST, "WRONG_HOST_OR_USER")
    require(not os.environ.get("NGINX"), "UNEXPECTED_NGINX_ENVIRONMENT")
    template = template_bytes()
    for parent in (CONFIG.parent, WEBROOT.parent, OP.parent):
        checked_dirs(parent)
    new_operation = False
    try:
        OP.mkdir(mode=0o700)
        new_operation = True
    except FileExistsError:
        checked_dirs(OP)
        require(stat.S_IMODE(OP.stat().st_mode) == 0o700, "OPERATION_MODE_CHANGED")
    lock_path = OP / "lock"
    flags = (os.O_RDWR | os.O_CREAT | os.O_EXCL) if new_operation else os.O_RDONLY
    lock = os.open(lock_path, flags | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, 0o600)
    st = os.fstat(lock)
    if not (stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_gid == 0
            and stat.S_IMODE(st.st_mode) == 0o600 and st.st_nlink == 1):
        os.close(lock); raise Refused("OPERATION_LOCK_CHANGED")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        os.close(lock); raise Refused("OPERATION_BUSY")
    phase, config_created, reload_issued = "preflight", False, False
    config_identity = None
    def mark_config_created(st):
        nonlocal config_created, config_identity
        config_created, config_identity = True, (st.st_dev, st.st_ino)
    def remove_created_config():
        nonlocal config_created
        content, st = read_regular(CONFIG, owned=True)
        require(content == template and (st.st_dev, st.st_ino) == config_identity, "NEW_CONFIG_CHANGED_NO_REMOVAL")
        CONFIG.unlink()
        config_created = False
        directory = os.open(CONFIG.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    def progress(name):
        nonlocal phase
        phase = name
        fd = os.open(OP / "progress.jsonl", os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        try:
            os.write(fd, (json.dumps(dict(phase=name, at=time.time())) + "\n").encode()); os.fsync(fd)
        finally:
            os.close(fd)
    try:
        if not new_operation:
            require(not (OP / "failure.json").exists(), "PRIOR_FAILURE_REQUIRES_REVIEW")
            require((OP / "complete.json").exists(), "PRIOR_INCOMPLETE_REQUIRES_REVIEW")
            return verify_complete(template)
        progress("preflight")
        require(command([SYSTEMCTL, "is-active", "nginx"]).returncode == 0, "NGINX_NOT_ACTIVE")
        for path in (CONFIG, WEBROOT, Path("/etc/nginx/ido-production-api"),
                     Path("/etc/letsencrypt/live/ido-production-api"),
                     Path("/etc/letsencrypt/renewal/ido-production-api.conf")):
            require(not os.path.lexists(path), "NEW_ENTRY_PATH_EXISTS")
        before, snapshot, source = nginx_snapshot()
        atomic_new(OP / "before-nginx-T.txt", before.stdout)
        atomic_new(OP / "before-nginx-T.stderr.txt", before.stderr)
        save_json("before-configs.json", snapshot)
        preflight_config(source)
        unmatched = "ido-http-" + secrets.token_hex(8) + ".invalid"
        routes = route_probes(unmatched)
        save_json("before-routes.json", routes)
        # Recheck disk input immediately before additive mutation.
        repeat, repeated, _ = nginx_snapshot()
        require(repeated == snapshot and repeat.stdout == before.stdout, "PREFLIGHT_CONFIG_CHANGED")
        progress("prepared")
        for path in (WEBROOT, WEBROOT / ".well-known", WEBROOT / ".well-known/acme-challenge"):
            path.mkdir(mode=0o755)
            checked_dirs(path)
            os.chmod(path, 0o755)
        token, value = secrets.token_urlsafe(32), secrets.token_urlsafe(48).encode()
        token_path = WEBROOT / ".well-known/acme-challenge" / token
        atomic_new(token_path, value, 0o644)
        atomic_new(CONFIG, template, 0o444, on_created=mark_config_created)
        progress("config-created")
        tested = command([NGINX, "-t"])
        atomic_new(OP / "nginx-t.stdout.txt", tested.stdout)
        atomic_new(OP / "nginx-t.stderr.txt", tested.stderr)
        if tested.returncode != 0:
            remove_created_config()
            progress("unloaded-config-removed")
            raise Refused("NGINX_TEST_FAILED_UNLOADED_CONFIG_REMOVED")
        after_test, current, _ = nginx_snapshot()
        verify_existing(snapshot, current)
        verify_owned(template)
        progress("reload-issued")
        reload_issued = True
        reloaded = command([SYSTEMCTL, "reload", "nginx"])
        atomic_new(OP / "reload.stdout.txt", reloaded.stdout)
        atomic_new(OP / "reload.stderr.txt", reloaded.stderr)
        require(reloaded.returncode == 0, "RELOAD_FAILED_OR_UNKNOWN")
        progress("readiness")
        readiness = wait_for_challenge(token, value, unmatched)
        progress("postcheck")
        require(http_probe("api.fcztcx.com", "/.well-known/acme-challenge/" + token,
                           80, False, "POST")["status"] == 405, "CHALLENGE_WRITE_ADMITTED")
        require(route_probes(unmatched) == routes, "OLD_PUBLIC_ROUTES_CHANGED")
        final, current, _ = nginx_snapshot()
        verify_existing(snapshot, current)
        verify_owned(template)
        require(command([SYSTEMCTL, "is-active", "nginx"]).returncode == 0, "NGINX_NOT_ACTIVE_AFTER_RELOAD")
        require(read_regular(token_path, owned=True)[0] == value, "CHALLENGE_FILE_CHANGED")
        token_path.unlink()
        require(http_probe("api.fcztcx.com", "/.well-known/acme-challenge/" + token, 80, False)["status"] == 404,
                "CHALLENGE_REMOVAL_NOT_OBSERVED")
        atomic_new(OP / "after-nginx-T.txt", final.stdout)
        receipt = dict(status="http-bootstrap-installed", operation=OPERATION,
                       templateSha256=digest(template), beforeConfigSha256=digest(before.stdout),
                       afterConfigSha256=digest(final.stdout), configSnapshotKind="nginx-T-disk-config",
                       runningConfigInMemoryExtracted=False, oldConfigFilesUnchanged=True,
                       oldPublicRoutesUnchanged=True, challengeReadback=True, readiness=readiness,
                       challengeToken=token, challengeRemoved=True, unmatchedHost=unmatched,
                       httpOnly=True, httpsEnabled=False, apiEnabled=False, dnsChanged=False,
                       certificateIssued=False, databaseChanged=False, mobileBuilds=0, reloads=1)
        receipt_sha = save_json("complete.json", receipt)
        return dict(receipt, receiptSha256=receipt_sha)
    except BaseException as error:
        if new_operation:
            cleanup_error = None
            if config_created and not reload_issued:
                try:
                    remove_created_config()
                except BaseException as cleanup:
                    cleanup_error = str(cleanup) if isinstance(cleanup, Refused) else type(cleanup).__name__
            failure = dict(status="http-bootstrap-failed", operation=OPERATION, phase=phase,
                           code=str(error) if isinstance(error, Refused) else type(error).__name__,
                           configCreated=config_created, reloadIssued=reload_issued, cleanupError=cleanup_error,
                           effectiveState="unknown-requires-review" if reload_issued else "no-reload-issued-by-this-operation",
                           automaticRetry=False, oldServicesStopped=False, databaseChanged=False)
            save_json("failure.json", failure)
        raise
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
        os.close(lock)


def main():
    import sys
    try:
        require(len(sys.argv) == 1, "NO_ARGUMENTS_ACCEPTED")
        print(json.dumps(install(), sort_keys=True))
    except BaseException as error:
        print(json.dumps(dict(status="http-bootstrap-stopped", code=str(error) if isinstance(error, Refused)
                              else type(error).__name__, automaticRetry=False)))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
