# Review source commit: 430f8deb398fce8252d051ab750d6c7f11fda1b8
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

BASE_SOURCE = b'"""Versioned HTTP-only ACME bootstrap. No DNS, Certbot, HTTPS, API or DB changes."""\nimport fcntl\nimport fnmatch\nimport hashlib\nimport http.client\nimport json\nimport os\nfrom pathlib import Path\nimport re\nimport secrets\nimport socket\nimport ssl\nimport stat\nimport subprocess\nimport time\n\nHOST = "ido-staging-app-01"\nCONFIG = Path("/etc/nginx/conf.d/ido-production-api.conf")\nWEBROOT = Path("/var/lib/letsencrypt/ido-production-api")\nOP = Path("/var/lib/ido-api-http-bootstrap-20261111-v1")\nNGINX = "/usr/sbin/nginx"\nSYSTEMCTL = "/usr/bin/systemctl"\nOPERATION = "ido-api-http-bootstrap-20261111-v1"\nHTTP_TEMPLATE = b\'# Shared HTTP-01 entry for bootstrap and full stages. Include once at http{} level.\\n# No certificate, upstream, issuer or business route is required for bootstrap.\\nmap $http_host $ido_production_api_http_authority {\\n    default 0;\\n    "api.fcztcx.com" 1;\\n    "api.fcztcx.com:80" 1;\\n}\\nmap $request_uri $ido_production_api_acme_path {\\n    default 0;\\n    "~^/\\\\.well-known/acme-challenge/[A-Za-z0-9_-]{22,256}$" 1;\\n}\\nlog_format ido_production_api_safe escape=json\\n    \\\'{"time":"$time_iso8601","id":"$request_id","status":$status,\\\'\\n    \\\'"bytes":$body_bytes_sent,"seconds":"$request_time",\\\'\\n    \\\'"upstream_status":"$upstream_status","upstream_seconds":"$upstream_response_time"}\\\';\\nserver {\\n    listen 80;\\n    server_name api.fcztcx.com;\\n    access_log /var/log/nginx/ido-production-api.access.log ido_production_api_safe;\\n    error_log /var/log/nginx/ido-production-api.error.log error;\\n    default_type application/json;\\n    add_header Cache-Control no-store always;\\n    if ($ido_production_api_http_authority = 0) {\\n        return 421 \\\'{"error":"ENTRY_AUTHORITY_REJECTED"}\\\';\\n    }\\n    # Dedicated public challenge files only. Raw-URI validation prevents nginx\\n    # normalization from admitting encoded names, traversal or duplicate slashes.\\n    location ~ "^/\\\\.well-known/acme-challenge/[A-Za-z0-9_-]{22,256}$" {\\n        if ($ido_production_api_acme_path = 0) { return 404; }\\n        if ($request_method !~ "^(GET|HEAD)$") { return 405; }\\n        root /var/lib/letsencrypt/ido-production-api;\\n        default_type text/plain;\\n        autoindex off;\\n        disable_symlinks on;\\n        open_file_cache off;\\n        try_files $uri =404;\\n    }\\n    location /.well-known/acme-challenge/ { return 404; }\\n    location / { return 426 \\\'{"error":"HTTPS_REQUIRED"}\\\'; }\\n}\\n\'  # Package builder embeds committed http-entry.conf.in bytes here.\nHTTP_TEMPLATE_SHA256 = "060412403a5f50d6f8f0613ed6e9031743f3d22d9addd79193dc6188d063107d"\nMAX_CONFIG = 4000000\n\n\nclass Refused(RuntimeError):\n    pass\n\n\ndef require(ok, code):\n    if not ok:\n        raise Refused(code)\n\n\ndef digest(raw):\n    return hashlib.sha256(raw).hexdigest()\n\n\ndef command(argv, timeout=20):\n    return subprocess.run(argv, capture_output=True, timeout=timeout)\n\n\ndef checked_dirs(path):\n    """New-operation paths never traverse symlinks or writable parent directories."""\n    path = Path(path)\n    require(path.is_absolute(), "PATH_NOT_ABSOLUTE")\n    current = Path("/")\n    for part in path.parts[1:]:\n        current = current / part\n        st = current.lstat()\n        require(stat.S_ISDIR(st.st_mode) and st.st_uid == 0 and st.st_gid == 0\n                and not st.st_mode & 0o022, "DIRECTORY_BOUNDARY_CHANGED")\n    return path\n\n\ndef read_regular(path, limit=MAX_CONFIG, owned=False):\n    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK)\n    try:\n        st = os.fstat(fd)\n        require(stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_gid == 0\n                and not st.st_mode & 0o022 and st.st_size <= limit,\n                "FILE_BOUNDARY_CHANGED")\n        if owned:\n            require(st.st_nlink == 1, "OWNED_FILE_LINK_CHANGED")\n        with os.fdopen(fd, "rb", closefd=False) as stream:\n            raw = stream.read(limit + 1)\n        require(len(raw) <= limit, "FILE_TOO_LARGE")\n        return raw, st\n    finally:\n        os.close(fd)\n\n\ndef atomic_new(path, raw, mode=0o600, on_created=None):\n    """Exclusive temp + atomic no-replace hard link; never overwrite an old path."""\n    checked_dirs(path.parent)\n    temporary = path.parent / (".ido-new-" + secrets.token_hex(12))\n    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)\n    try:\n        with os.fdopen(fd, "wb", closefd=False) as stream:\n            stream.write(raw)\n            stream.flush()\n            os.fchmod(fd, mode)\n            os.fsync(fd)\n        os.link(temporary, path, follow_symlinks=False)\n        if on_created is not None:\n            on_created(os.fstat(fd))\n    finally:\n        os.close(fd)\n        temporary.unlink()\n    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)\n    try:\n        os.fsync(directory)\n    finally:\n        os.close(directory)\n\n\ndef save_json(name, value):\n    raw = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\\n").encode()\n    atomic_new(OP / name, raw)\n    return digest(raw)\n\n\ndef load_json(name):\n    return json.loads(read_regular(OP / name, owned=True)[0])\n\n\ndef template_bytes():\n    raw = HTTP_TEMPLATE\n    if raw is None:\n        raw = Path(__file__).with_name("http-entry.conf.in").read_bytes()\n    require(isinstance(raw, bytes) and digest(raw) == HTTP_TEMPLATE_SHA256, "HTTP_TEMPLATE_CHANGED")\n    return raw\n\n\ndef tokens(raw):\n    """Small nginx lexer for context/include checks; nginx -T remains the syntax authority."""\n    text = raw.decode("utf-8")\n    result, word, quote, index = [], [], None, 0\n    while index < len(text):\n        char = text[index]\n        if char == "\\\\":\n            require(index + 1 < len(text), "CONFIG_ESCAPE_INVALID")\n            word.extend((char, text[index + 1])); index += 2; continue\n        if quote:\n            if char == quote:\n                quote = None\n            else:\n                word.append(char)\n        elif char in ("\'", \'"\'):\n            quote = char\n        elif char == "#":\n            while index < len(text) and text[index] != "\\n":\n                index += 1\n            continue\n        elif char == "$" and text[index:index + 2] == "${":\n            end = text.find("}", index + 2)\n            require(end >= 0, "CONFIG_VARIABLE_INVALID")\n            word.append(text[index:end + 1]); index = end + 1; continue\n        elif char.isspace() or char in "{};":\n            if word:\n                result.append("".join(word)); word = []\n            if char in "{};":\n                result.append(char)\n        else:\n            word.append(char)\n        index += 1\n    require(quote is None, "CONFIG_QUOTE_INVALID")\n    if word:\n        result.append("".join(word))\n    return result\n\n\ndef directives(raw):\n    stack, words, output = [], [], []\n    for token in tokens(raw):\n        if token == "{":\n            require(bool(words), "CONFIG_BLOCK_INVALID")\n            output.append((tuple(stack), words, True))\n            stack.append(words[0]); words = []\n        elif token == "}":\n            require(bool(stack) and not words, "CONFIG_BLOCK_INVALID")\n            stack.pop()\n        elif token == ";":\n            require(bool(words), "CONFIG_DIRECTIVE_INVALID")\n            output.append((tuple(stack), words, False)); words = []\n        else:\n            words.append(token)\n    require(not stack and not words, "CONFIG_PARSE_INCOMPLETE")\n    return output\n\n\ndef config_snapshot(raw):\n    paths = re.findall(rb"^# configuration file (/[^\\r\\n]+):$", raw, re.M)\n    require(1 <= len(paths) <= 128 and len(paths) == len(set(paths)), "CONFIG_FILES_INVALID")\n    snapshot, source = {}, {}\n    for encoded in paths:\n        path = Path(encoded.decode("utf-8"))\n        require(path.is_absolute() and ".." not in path.parts, "CONFIG_FILE_PATH_INVALID")\n        # Existing sites-enabled/module symlinks are allowed only if root-owned.\n        current = Path("/")\n        for part in path.parts[1:]:\n            current = current / part\n            st = current.lstat()\n            require(st.st_uid == 0 and st.st_gid == 0, "OLD_CONFIG_OWNER_CHANGED")\n            require(stat.S_ISLNK(st.st_mode) or not st.st_mode & 0o022, "OLD_CONFIG_WRITABLE")\n        target = path.resolve(strict=True)\n        checked_dirs(target.parent)\n        content, st = read_regular(target)\n        snapshot[str(path)] = dict(target=str(target), sha256=digest(content),\n                                   mode=stat.S_IMODE(st.st_mode), uid=st.st_uid, gid=st.st_gid)\n        source[str(path)] = content\n    require("/etc/nginx/nginx.conf" in source, "NGINX_MAIN_CONFIG_NOT_OBSERVED")\n    return snapshot, source\n\n\ndef nginx_snapshot():\n    result = command([NGINX, "-T"])\n    require(result.returncode == 0 and len(result.stdout) <= MAX_CONFIG, "NGINX_T_FAILED")\n    snapshot, source = config_snapshot(result.stdout)\n    return result, snapshot, source\n\n\ndef preflight_config(source):\n    expected_include = 0\n    explicit_default = False\n    for filename, raw in source.items():\n        for context, words, block in directives(raw):\n            require(not any("ido_production_api" in word for word in words), "ENTRY_SYMBOL_CONFLICT")\n            if words[0] == "server_name":\n                for host in words[1:]:\n                    require(not (host == "api.fcztcx.com" or host == ".fcztcx.com"\n                                 or fnmatch.fnmatchcase("api.fcztcx.com", host)\n                                 or host.startswith("~")), "ENTRY_HOST_CONFLICT")\n            if words[0] == "listen" and len(words) > 1:\n                if words[1] in ("80", "0.0.0.0:80", "*:80") and "default_server" in words[2:]:\n                    explicit_default = True\n            if words[0] == "include":\n                require(len(words) == 2 and "$" not in words[1], "INCLUDE_UNEXPECTED")\n                pattern = words[1] if words[1].startswith("/") else "/etc/nginx/" + words[1]\n                if fnmatch.fnmatchcase(str(CONFIG), pattern):\n                    require(filename == "/etc/nginx/nginx.conf" and context == ("http",)\n                            and pattern == "/etc/nginx/conf.d/*.conf", "ENTRY_INCLUDE_SCOPE_INVALID")\n                    expected_include += 1\n    require(expected_include == 1, "HTTP_INCLUDE_NOT_UNIQUE")\n    require(explicit_default, "EXISTING_HTTP_DEFAULT_REQUIRED")\n\n\ndef http_probe(host, path, port=443, tls=True, method="GET"):\n    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=8)\n    if tls:\n        transport = socket.create_connection(("127.0.0.1", port), timeout=8)\n        try:\n            connection.sock = ssl.create_default_context().wrap_socket(transport, server_hostname=host)\n        except BaseException:\n            transport.close(); raise\n    try:\n        connection.request(method, path, headers={"Host": host, "Connection": "close"})\n        try:\n            response = connection.getresponse()\n        except http.client.RemoteDisconnected:\n            return dict(status=0, location=None, contentType=None, bodySha256=digest(b""),\n                        body=b"", bounded=True)\n        # Public responses only; bounded bytes support random challenge verification.\n        body = response.read(262145)\n        return dict(status=response.status, location=response.getheader("Location"),\n                    contentType=response.getheader("Content-Type"), bodySha256=digest(body),\n                    body=body, bounded=len(body) <= 262144)\n    finally:\n        connection.close()\n\n\ndef route_probes(unmatched):\n    routes = [("fcztcx.com", "/", 80, False), ("www.fcztcx.com", "/", 80, False),\n              (unmatched, "/", 80, False), ("127.0.0.1", "/", 80, False),\n              ("fcztcx.com", "/", 443, True),\n              ("staging.fcztcx.com", "/mobile-candidate/app-api/api/health/ready", 443, True)]\n    results = []\n    for host, path, port, tls in routes:\n        result = http_probe(host, path, port, tls)\n        if host in (unmatched, "127.0.0.1"):\n            require(result["status"] == 0 or 200 <= result["status"] < 500, "OLD_DEFAULT_ROUTE_UNHEALTHY")\n        else:\n            require(200 <= result["status"] < 400, "OLD_PUBLIC_ROUTE_UNHEALTHY")\n        if host == "staging.fcztcx.com" and tls:\n            require(result["status"] == 200, "OLD_HEALTH_ROUTE_NOT_READY")\n        results.append(dict(host=host, path=path, port=port, tls=tls,\n                            status=result["status"], location=result["location"],\n                            contentType=result["contentType"]))\n    return results\n\n\ndef verify_challenge(token, value, unmatched, check_write=True):\n    path = "/.well-known/acme-challenge/" + token\n    response = http_probe("api.fcztcx.com", path, 80, False)\n    require(response["status"] == 200 and response["body"] == value, "CHALLENGE_READBACK_FAILED")\n    for host in (unmatched, "127.0.0.1"):\n        response = http_probe(host, path, 80, False)\n        require(value not in response["body"], "CHALLENGE_WRONG_HOST_EXPOSED")\n    for invalid in ("/.well-known/acme-challenge/", path + "?invalid=1",\n                    "/.well-known/acme-challenge/%" + format(ord(token[0]), "02x") + token[1:],\n                    "/x/../.well-known/acme-challenge/" + token, "/api/health"):\n        response = http_probe("api.fcztcx.com", invalid, 80, False)\n        require(response["status"] in (400, 403, 404, 426) and value not in response["body"],\n                "CHALLENGE_INVALID_PATH_ADMITTED")\n    if check_write:\n        require(http_probe("api.fcztcx.com", path, 80, False, "POST")["status"] == 405,\n                "CHALLENGE_WRITE_ADMITTED")\n    require(http_probe("api.fcztcx.com", "/api/health", 80, False)["status"] == 426,\n            "HTTP_BUSINESS_ROUTE_OPENED")\n\n\ndef wait_for_challenge(token, value, unmatched):\n    # A graceful reload briefly serves both old and new workers. Observe the full\n    # new route contract three times in a row; never issue another reload here.\n    transient = {"CHALLENGE_READBACK_FAILED", "CHALLENGE_INVALID_PATH_ADMITTED",\n                 "HTTP_BUSINESS_ROUTE_OPENED"}\n    started = time.monotonic()\n    stable, last = 0, "NO_OBSERVATION"\n    for attempt in range(1, 31):\n        try:\n            verify_challenge(token, value, unmatched, False)\n        except Refused as error:\n            if str(error) not in transient:\n                raise  # Wrong-Host disclosure and unknown failures are immediate.\n            stable, last = 0, str(error)\n        except (OSError, http.client.HTTPException) as error:\n            stable, last = 0, type(error).__name__\n        else:\n            stable += 1\n            if stable == 3:\n                return dict(attempts=attempt, consecutivePasses=stable,\n                            elapsedSeconds=round(time.monotonic() - started, 3), reloads=1)\n        if time.monotonic() - started >= 5:\n            break\n        time.sleep(0.15)\n    raise Refused("ENTRY_STABLE_READINESS_FAILED:" + last)\n\n\ndef verify_existing(snapshot, current):\n    require(set(current) == set(snapshot) | {str(CONFIG)}, "NGINX_CONFIG_SET_CHANGED")\n    require(all(current[name] == value for name, value in snapshot.items()), "OLD_CONFIG_CHANGED")\n\n\ndef verify_owned(template):\n    checked_dirs(CONFIG.parent)\n    content, st = read_regular(CONFIG, owned=True)\n    require(content == template and stat.S_IMODE(st.st_mode) == 0o444, "INSTALLED_CONFIG_CHANGED")\n    for path in (WEBROOT, WEBROOT / ".well-known", WEBROOT / ".well-known/acme-challenge"):\n        checked_dirs(path)\n        require(stat.S_IMODE(path.stat().st_mode) == 0o755, "WEBROOT_MODE_CHANGED")\n\n\ndef verify_complete(template):\n    receipt = load_json("complete.json")\n    require(receipt.get("operation") == OPERATION and receipt.get("templateSha256") == digest(template),\n            "COMPLETION_BINDING_CHANGED")\n    verify_owned(template)\n    _, current, _ = nginx_snapshot()\n    verify_existing(load_json("before-configs.json"), current)\n    require(route_probes(receipt["unmatchedHost"]) == load_json("before-routes.json"),\n            "OLD_PUBLIC_ROUTES_CHANGED")\n    missing = "/.well-known/acme-challenge/" + receipt["challengeToken"]\n    require(http_probe("api.fcztcx.com", missing, 80, False)["status"] == 404,\n            "OLD_CHALLENGE_TOKEN_REAPPEARED")\n    require(http_probe("api.fcztcx.com", "/api/health", 80, False)["status"] == 426,\n            "HTTP_BUSINESS_ROUTE_OPENED")\n    return dict(status="http-bootstrap-already-verified", operation=OPERATION,\n                readonly=True, reloads=0, servicesChanged=False, receiptSha256=digest(read_regular(OP / "complete.json")[0]))\n\n\ndef install():\n    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == HOST, "WRONG_HOST_OR_USER")\n    require(not os.environ.get("NGINX"), "UNEXPECTED_NGINX_ENVIRONMENT")\n    template = template_bytes()\n    for parent in (CONFIG.parent, WEBROOT.parent, OP.parent):\n        checked_dirs(parent)\n    new_operation = False\n    try:\n        OP.mkdir(mode=0o700)\n        new_operation = True\n    except FileExistsError:\n        checked_dirs(OP)\n        require(stat.S_IMODE(OP.stat().st_mode) == 0o700, "OPERATION_MODE_CHANGED")\n    lock_path = OP / "lock"\n    flags = (os.O_RDWR | os.O_CREAT | os.O_EXCL) if new_operation else os.O_RDONLY\n    lock = os.open(lock_path, flags | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, 0o600)\n    st = os.fstat(lock)\n    if not (stat.S_ISREG(st.st_mode) and st.st_uid == 0 and st.st_gid == 0\n            and stat.S_IMODE(st.st_mode) == 0o600 and st.st_nlink == 1):\n        os.close(lock); raise Refused("OPERATION_LOCK_CHANGED")\n    try:\n        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)\n    except BlockingIOError:\n        os.close(lock); raise Refused("OPERATION_BUSY")\n    phase, config_created, reload_issued = "preflight", False, False\n    config_identity = None\n    def mark_config_created(st):\n        nonlocal config_created, config_identity\n        config_created, config_identity = True, (st.st_dev, st.st_ino)\n    def remove_created_config():\n        nonlocal config_created\n        content, st = read_regular(CONFIG, owned=True)\n        require(content == template and (st.st_dev, st.st_ino) == config_identity, "NEW_CONFIG_CHANGED_NO_REMOVAL")\n        CONFIG.unlink()\n        config_created = False\n        directory = os.open(CONFIG.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)\n        try:\n            os.fsync(directory)\n        finally:\n            os.close(directory)\n    def progress(name):\n        nonlocal phase\n        phase = name\n        fd = os.open(OP / "progress.jsonl", os.O_WRONLY | os.O_APPEND | os.O_CREAT | os.O_NOFOLLOW, 0o600)\n        try:\n            os.write(fd, (json.dumps(dict(phase=name, at=time.time())) + "\\n").encode()); os.fsync(fd)\n        finally:\n            os.close(fd)\n    try:\n        if not new_operation:\n            require(not (OP / "failure.json").exists(), "PRIOR_FAILURE_REQUIRES_REVIEW")\n            require((OP / "complete.json").exists(), "PRIOR_INCOMPLETE_REQUIRES_REVIEW")\n            return verify_complete(template)\n        progress("preflight")\n        require(command([SYSTEMCTL, "is-active", "nginx"]).returncode == 0, "NGINX_NOT_ACTIVE")\n        for path in (CONFIG, WEBROOT, Path("/etc/nginx/ido-production-api"),\n                     Path("/etc/letsencrypt/live/ido-production-api"),\n                     Path("/etc/letsencrypt/renewal/ido-production-api.conf")):\n            require(not os.path.lexists(path), "NEW_ENTRY_PATH_EXISTS")\n        before, snapshot, source = nginx_snapshot()\n        atomic_new(OP / "before-nginx-T.txt", before.stdout)\n        atomic_new(OP / "before-nginx-T.stderr.txt", before.stderr)\n        save_json("before-configs.json", snapshot)\n        preflight_config(source)\n        unmatched = "ido-http-" + secrets.token_hex(8) + ".invalid"\n        routes = route_probes(unmatched)\n        save_json("before-routes.json", routes)\n        # Recheck disk input immediately before additive mutation.\n        repeat, repeated, _ = nginx_snapshot()\n        require(repeated == snapshot and repeat.stdout == before.stdout, "PREFLIGHT_CONFIG_CHANGED")\n        progress("prepared")\n        for path in (WEBROOT, WEBROOT / ".well-known", WEBROOT / ".well-known/acme-challenge"):\n            path.mkdir(mode=0o755)\n            checked_dirs(path)\n            os.chmod(path, 0o755)\n        token, value = secrets.token_urlsafe(32), secrets.token_urlsafe(48).encode()\n        token_path = WEBROOT / ".well-known/acme-challenge" / token\n        atomic_new(token_path, value, 0o644)\n        atomic_new(CONFIG, template, 0o444, on_created=mark_config_created)\n        progress("config-created")\n        tested = command([NGINX, "-t"])\n        atomic_new(OP / "nginx-t.stdout.txt", tested.stdout)\n        atomic_new(OP / "nginx-t.stderr.txt", tested.stderr)\n        if tested.returncode != 0:\n            remove_created_config()\n            progress("unloaded-config-removed")\n            raise Refused("NGINX_TEST_FAILED_UNLOADED_CONFIG_REMOVED")\n        after_test, current, _ = nginx_snapshot()\n        verify_existing(snapshot, current)\n        verify_owned(template)\n        progress("reload-issued")\n        reload_issued = True\n        reloaded = command([SYSTEMCTL, "reload", "nginx"])\n        atomic_new(OP / "reload.stdout.txt", reloaded.stdout)\n        atomic_new(OP / "reload.stderr.txt", reloaded.stderr)\n        require(reloaded.returncode == 0, "RELOAD_FAILED_OR_UNKNOWN")\n        progress("readiness")\n        readiness = wait_for_challenge(token, value, unmatched)\n        progress("postcheck")\n        require(http_probe("api.fcztcx.com", "/.well-known/acme-challenge/" + token,\n                           80, False, "POST")["status"] == 405, "CHALLENGE_WRITE_ADMITTED")\n        require(route_probes(unmatched) == routes, "OLD_PUBLIC_ROUTES_CHANGED")\n        final, current, _ = nginx_snapshot()\n        verify_existing(snapshot, current)\n        verify_owned(template)\n        require(command([SYSTEMCTL, "is-active", "nginx"]).returncode == 0, "NGINX_NOT_ACTIVE_AFTER_RELOAD")\n        require(read_regular(token_path, owned=True)[0] == value, "CHALLENGE_FILE_CHANGED")\n        token_path.unlink()\n        require(http_probe("api.fcztcx.com", "/.well-known/acme-challenge/" + token, 80, False)["status"] == 404,\n                "CHALLENGE_REMOVAL_NOT_OBSERVED")\n        atomic_new(OP / "after-nginx-T.txt", final.stdout)\n        receipt = dict(status="http-bootstrap-installed", operation=OPERATION,\n                       templateSha256=digest(template), beforeConfigSha256=digest(before.stdout),\n                       afterConfigSha256=digest(final.stdout), configSnapshotKind="nginx-T-disk-config",\n                       runningConfigInMemoryExtracted=False, oldConfigFilesUnchanged=True,\n                       oldPublicRoutesUnchanged=True, challengeReadback=True, readiness=readiness,\n                       challengeToken=token, challengeRemoved=True, unmatchedHost=unmatched,\n                       httpOnly=True, httpsEnabled=False, apiEnabled=False, dnsChanged=False,\n                       certificateIssued=False, databaseChanged=False, mobileBuilds=0, reloads=1)\n        receipt_sha = save_json("complete.json", receipt)\n        return dict(receipt, receiptSha256=receipt_sha)\n    except BaseException as error:\n        if new_operation:\n            cleanup_error = None\n            if config_created and not reload_issued:\n                try:\n                    remove_created_config()\n                except BaseException as cleanup:\n                    cleanup_error = str(cleanup) if isinstance(cleanup, Refused) else type(cleanup).__name__\n            failure = dict(status="http-bootstrap-failed", operation=OPERATION, phase=phase,\n                           code=str(error) if isinstance(error, Refused) else type(error).__name__,\n                           configCreated=config_created, reloadIssued=reload_issued, cleanupError=cleanup_error,\n                           effectiveState="unknown-requires-review" if reload_issued else "no-reload-issued-by-this-operation",\n                           automaticRetry=False, oldServicesStopped=False, databaseChanged=False)\n            save_json("failure.json", failure)\n        raise\n    finally:\n        fcntl.flock(lock, fcntl.LOCK_UN)\n        os.close(lock)\n\n\ndef main():\n    import sys\n    try:\n        require(len(sys.argv) == 1, "NO_ARGUMENTS_ACCEPTED")\n        print(json.dumps(install(), sort_keys=True))\n    except BaseException as error:\n        print(json.dumps(dict(status="http-bootstrap-stopped", code=str(error) if isinstance(error, Refused)\n                              else type(error).__name__, automaticRetry=False)))\n        raise SystemExit(1)\n\n\nif __name__ == "__main__":\n    main()\n'
HTTPS_TEMPLATE = b'# HTTPS stage only. Renderer prepends http-entry.conf.in exactly once.\n# Host/certificate/CA and actual service configuration still require deployment binding.\nmap $request_uri $ido_production_api_canonical {\n    default 0;\n    "~^/api/(?!/)(?![^?]*//)(?!(?:[^?]*/)?\\\\.\\\\.?(?:/|\\\\?|$))[A-Za-z0-9_~./-]*(?:\\\\?.*)?$" 1;\n}\nmap "$ssl_server_name:$http_host" $ido_production_api_authority {\n    default 0;\n    "api.fcztcx.com:api.fcztcx.com" 1;\n    "api.fcztcx.com:api.fcztcx.com:443" 1;\n}\nmap $upstream_status $ido_production_api_local_cache {\n    default "";\n    "" "no-store";\n}\nserver {\n    listen 443 ssl;\n    server_name api.fcztcx.com;\n    ssl_certificate @@CERTIFICATE@@;\n    ssl_certificate_key @@PRIVATE_KEY@@;\n    ssl_protocols TLSv1.2 TLSv1.3;\n    server_tokens off;\n    access_log /var/log/nginx/ido-production-api.access.log ido_production_api_safe;\n    error_log /var/log/nginx/ido-production-api.error.log error;\n    default_type application/json;\n    client_max_body_size 1m;\n    client_header_timeout 8s;\n    client_body_timeout 8s;\n    keepalive_timeout 15s;\n    add_header Cache-Control $ido_production_api_local_cache always;\n    # Local-only errors do not inherit a website\'s error_page or redirect rules.\n    error_page 500 502 503 504 =503 @ido_production_api_unavailable;\n    recursive_error_pages off;\n    if ($ido_production_api_authority = 0) {\n        return 421 \'{"error":"ENTRY_AUTHORITY_REJECTED"}\';\n    }\n    if ($ido_production_api_canonical = 0) {\n        return 404 \'{"error":"ENTRY_PATH_REJECTED"}\';\n    }\n    # Internal Agent transport and identity/admin web are not new public entry points.\n    location = /api/agent-runtime { return 404; }\n    location ^~ /api/agent-runtime/ { return 404; }\n    location ^~ /api/ {\n        # Preserve the request suffix, query, method, body, Authorization and idempotency.\n        proxy_pass https://127.0.0.1:18443/mobile-candidate/app-api/api/;\n        proxy_http_version 1.1;\n        proxy_set_header Host staging.fcztcx.com;\n        proxy_set_header Connection close;\n        proxy_set_header Upgrade "";\n        proxy_set_header Forwarded "";\n        proxy_set_header X-Forwarded-For "";\n        proxy_set_header X-Forwarded-Host "";\n        proxy_set_header X-Forwarded-Proto "";\n        proxy_set_header X-Forwarded-Port "";\n        proxy_set_header X-Forwarded-Prefix "";\n        proxy_set_header X-Real-IP $remote_addr;\n        # Origin must reach the API\'s existing allowlist check unchanged.\n        proxy_pass_request_headers on;\n        proxy_pass_request_body on;\n        proxy_ssl_server_name on;\n        proxy_ssl_name staging.fcztcx.com;\n        proxy_ssl_verify on;\n        proxy_ssl_trusted_certificate @@AUTHORITY@@;\n        proxy_ssl_verify_depth 4;\n        proxy_ssl_protocols TLSv1.2 TLSv1.3;\n        proxy_connect_timeout 3s;\n        proxy_send_timeout 10s;\n        # Existing edge owns 8s JSON / 30s private-image / 60s material limits.\n        proxy_read_timeout 65s;\n        proxy_request_buffering off;\n        proxy_buffering off;\n        proxy_buffer_size 32k;\n        proxy_buffers 4 32k;\n        proxy_busy_buffers_size 64k;\n        proxy_max_temp_file_size 0;\n        proxy_cache off;\n        proxy_store off;\n        proxy_redirect off;\n        proxy_next_upstream off;\n        proxy_intercept_errors off;\n        proxy_ignore_headers X-Accel-Redirect X-Accel-Buffering;\n    }\n    location / { return 404; }\n    location @ido_production_api_unavailable {\n        default_type application/json;\n        add_header Cache-Control no-store always;\n        return 503 \'{"error":"API_ENTRY_UNAVAILABLE"}\';\n    }\n}\n'
HOOK_TEMPLATE = b'#!/bin/sh\n# TEMPLATE ONLY: bind @@EXPECTED_HOST@@ after actual host/HTTPS configuration checks.\n# Attach only to Certbot lineage ido-production-api AFTER the HTTPS entry is installed.\n# Do not install this as a global hook or attach it to the first certificate issuance.\nset -eu\nPATH=/usr/sbin:/usr/bin:/sbin:/bin\nexport PATH\numask 077\nEXPECTED_HOST=\'@@EXPECTED_HOST@@\'\nEXPECTED_LINEAGE=\'/etc/letsencrypt/live/ido-production-api\'\nEXPECTED_DOMAINS=\'api.fcztcx.com\'\n\nif [ "${RENEWED_LINEAGE:-}" != "$EXPECTED_LINEAGE" ]; then\n    printf \'%s\\n\' \'IDO_API_CERT_HOOK_SKIPPED_OTHER_LINEAGE\' >&2\n    exit 0\nfi\nif [ "${RENEWED_DOMAINS:-}" != "$EXPECTED_DOMAINS" ]; then\n    printf \'%s\\n\' \'IDO_API_CERT_HOOK_REFUSED_DOMAINS\' >&2\n    exit 64\nfi\ncase "$EXPECTED_HOST" in\n    \'\'|*[!a-zA-Z0-9.-]*)\n        printf \'%s\\n\' \'IDO_API_CERT_HOOK_UNBOUND_HOST\' >&2\n        exit 78\n        ;;\nesac\nif ! actual_host=$(/usr/bin/hostname -s); then\n    printf \'%s\\n\' \'IDO_API_CERT_HOOK_HOST_READ_FAILED\' >&2\n    exit 1\nfi\nif [ "$actual_host" != "$EXPECTED_HOST" ]; then\n    printf \'%s\\n\' \'IDO_API_CERT_HOOK_REFUSED_HOST\' >&2\n    exit 78\nfi\nif ! /usr/sbin/nginx -t; then\n    printf \'%s\\n\' \'IDO_API_CERT_HOOK_NGINX_TEST_FAILED_NO_RELOAD\' >&2\n    exit 1\nfi\nif ! /usr/bin/systemctl reload nginx; then\n    printf \'%s\\n\' \'IDO_API_CERT_HOOK_RELOAD_FAILED\' >&2\n    exit 1\nfi\nprintf \'%s\\n\' \'IDO_API_CERT_HOOK_RELOADED\'\n'
HERE = Path(__file__).resolve().parent
b = types.ModuleType('ido_https_base')
b.__file__ = str(HERE / 'install-http.py')
exec(compile(BASE_SOURCE if BASE_SOURCE is not None else (HERE / 'install-http.py').read_bytes(),
             b.__file__, 'exec'), b.__dict__)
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
    for name, value in {'CERTIFICATE': LINEAGE / 'fullchain.pem', 'PRIVATE_KEY': LINEAGE / 'privkey.pem',
                        'AUTHORITY': CA}.items():
        raw = raw.replace(('@@'+name+'@@').encode(), str(value).encode())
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
