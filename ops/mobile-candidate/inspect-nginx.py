"""Project routing metadata from three known nginx files; never execute configuration."""
import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import sys
import time
from urllib.parse import urlsplit

HOST, USER = "ido-staging-app-01", "ecs-user"
CONFIG_FILES = ("/etc/nginx/nginx.conf", "/etc/nginx/sites-available/default", "/etc/nginx/sites-available/ido-staging")
ENABLED_LINKS = {"/etc/nginx/sites-enabled/default": CONFIG_FILES[1], "/etc/nginx/sites-enabled/ido-staging": CONFIG_FILES[2]}
FILE_LIMIT, OUTPUT_LIMIT = 65536, 65536


class ConfigError(Exception):
    """Constant error categories, never raw configuration or exception text."""


def require(value, code):
    if not value: raise ConfigError(code)


def target_matches():
    if sys.platform != "linux": return False
    import pwd
    return socket.gethostname().split(".")[0] == HOST and pwd.getpwuid(os.geteuid()).pw_name == USER


def tokens(raw):
    """Conservative structural lexer; escaped/complex values stay opaque in output."""
    require(isinstance(raw, bytes) and len(raw) <= FILE_LIMIT, "CONFIG_INPUT_LIMIT")
    text = raw.decode("utf-8", errors="strict")
    require("\0" not in text, "CONFIG_NUL_REJECTED")
    result, value, quote, escaped, started, opaque = [], [], None, False, False, False
    line, origin, index = 1, 1, 0
    def emit():
        nonlocal value, started, opaque
        if started:
            require(len(value) <= 4096 and len(result) < 16384, "CONFIG_TOKEN_LIMIT")
            result.append(("".join(value), origin, False, opaque)); value, started, opaque = [], False, False
    while index < len(text):
        character = text[index]; index += 1
        if character == "\n": line += 1
        if escaped:
            value.append(character); escaped = False; continue
        if character == "\\":
            if not started: started, origin = True, line
            opaque = True; escaped = True; continue
        if quote:
            if character == quote: quote = None
            else: value.append(character)
        elif character in ("'", '"'):
            if not started: started, origin = True, line
            quote = character
        elif character == "#":
            emit()
            while index < len(text) and text[index] != "\n": index += 1
        elif character.isspace(): emit()
        elif character in ";{}":
            emit(); result.append((character, line, True, False))
        else:
            if not started: started, origin = True, line
            value.append(character)
        require(len(value) <= 4096 and len(result) <= 16384, "CONFIG_TOKEN_LIMIT")
    require(not quote and not escaped, "CONFIG_UNTERMINATED_VALUE")
    emit(); return result


def parse(raw):
    source = tokens(raw); index, count = 0, 0
    def block(depth, nested):
        nonlocal index, count
        require(depth <= 16, "CONFIG_DEPTH_LIMIT")
        result = []
        while index < len(source):
            token = source[index]
            if token[2] and token[0] == "}":
                require(nested, "CONFIG_UNEXPECTED_CLOSE"); index += 1; return result
            require(not token[2] and not token[3] and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", token[0]), "CONFIG_DIRECTIVE_UNSUPPORTED")
            name, origin = token[:2]; index += 1; arguments = []
            while index < len(source) and not source[index][2]:
                arguments.append(source[index]); index += 1
                require(len(arguments) <= 128, "CONFIG_ARGUMENT_LIMIT")
            require(index < len(source) and source[index][0] in (";", "{"), "CONFIG_TERMINATOR_INVALID")
            opening = source[index][0]; index += 1; count += 1
            require(count <= 1024, "CONFIG_DIRECTIVE_LIMIT")
            children = block(depth + 1, True) if opening == "{" else None
            result.append({"name": name, "line": origin, "args": arguments, "children": children})
        require(not nested, "CONFIG_UNCLOSED_BLOCK"); return result
    return block(0, False)


def literal(value):
    return len(value) <= 512 and all(32 <= ord(character) <= 126 for character in value)


def path_value(value, include=False):
    if not literal(value) or not re.fullmatch(r"/?[A-Za-z0-9_.*/-]+", value): return False
    if ".." in value.split("/"): return False
    return include or value.startswith("/")


def host_value(value):
    return literal(value) and bool(re.fullmatch(r"[A-Za-z0-9_.*-]*", value))


def proxy_value(value):
    try:
        if not literal(value) or any(character in value for character in "$@?#") or "://unix:" in value: return None
        url = urlsplit(value)
        if url.scheme not in ("http", "https") or not url.hostname or url.username or url.password: return None
        if url.port is not None and not 1 <= url.port <= 65535: return None
        if not re.fullmatch(r"[A-Za-z0-9_.:-]+", url.hostname): return None
        if url.path and not re.fullmatch(r"/[A-Za-z0-9_./%~-]*", url.path): return None
        return {"scheme": url.scheme, "host": url.hostname, "port": url.port, "uri": url.path or None}
    except ValueError: return None


def selected_values(node):
    name = node["name"]; args = [item[0] for item in node["args"]]
    omitted = {"valuesOmitted": True, **({"requiresPatternReview": True} if name == "location" else {})}
    if any(item[3] for item in node["args"]) or any(not literal(value) for value in args): return omitted
    if name == "server_name" and args and all(host_value(value) for value in args): return {"values": args}
    if name == "listen" and args:
        options = {"ssl", "default_server", "http2", "proxy_protocol", "reuseport", "ipv6only=on", "ipv6only=off", "so_keepalive=on", "so_keepalive=off"}
        if re.fullmatch(r"[0-9a-fA-F:.\[\]*]+", args[0]) and all(value in options for value in args[1:]): return {"values": args}
    if name == "location":
        if len(args) == 1 and path_value(args[0]): return {"values": args}
        if len(args) == 2 and args[0] in ("=", "^~") and path_value(args[1]): return {"values": args}
        return {**omitted, "requiresPatternReview": True}
    if name == "upstream" and len(args) == 1 and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", args[0]): return {"values": args}
    if name == "server" and args:
        endpoint = proxy_value("http://" + args[0])
        options = all(value in ("backup", "down") or re.fullmatch(r"(?:weight|max_fails|max_conns)=[0-9]{1,6}|fail_timeout=[0-9]{1,6}[smh]?", value) for value in args[1:])
        if endpoint and not endpoint["uri"] and options: return {"upstreamServer": endpoint, "options": args[1:]}
    if name in ("include", "ssl_certificate", "ssl_certificate_key", "proxy_ssl_trusted_certificate", "root", "alias"):
        if len(args) == 1 and path_value(args[0], include=name == "include"): return {"values": args, "referencedFileRead": False}
    if name == "proxy_pass" and len(args) == 1:
        value = proxy_value(args[0])
        if value is not None: return {"upstream": value}
    if name in ("proxy_ssl_verify", "proxy_ssl_server_name") and args in (["on"], ["off"]): return {"values": args}
    if name == "proxy_ssl_name" and len(args) == 1 and host_value(args[0]): return {"values": args}
    if name == "proxy_ssl_verify_depth" and len(args) == 1 and re.fullmatch(r"[1-9][0-9]?", args[0]): return {"values": args}
    if name == "proxy_set_header" and len(args) == 2:
        headers = {"Host", "X-Forwarded-Host", "X-Forwarded-Proto", "X-Forwarded-Port", "X-Forwarded-For", "X-Real-IP", "Connection", "Upgrade"}
        values = {"$host", "$http_host", "$remote_addr", "$proxy_add_x_forwarded_for", "$http_upgrade", "$connection_upgrade", "https", "443", "staging.fcztcx.com", ""}
        if args[0] in headers and args[1] in values: return {"values": args}
    if name == "return" and args and re.fullmatch(r"[1-5][0-9]{2}", args[0]): return {"statusCode": int(args[0]), "targetOmitted": len(args) > 1}
    return omitted


def project(nodes, context="root"):
    result = []
    selected = {"include", "listen", "server_name", "proxy_pass", "ssl_certificate", "ssl_certificate_key", "proxy_ssl_verify", "proxy_ssl_server_name",
                "proxy_ssl_trusted_certificate", "proxy_ssl_name", "proxy_ssl_verify_depth", "proxy_set_header", "return", "root", "alias"}
    parents = {"http": {"root"}, "server": {"root", "http"}, "location": {"server", "location"}, "upstream": {"root", "http"}}
    for node in nodes:
        name, children = node["name"], node["children"]
        if children is not None:
            if name in parents and context in parents[name]:
                row = {"directive": name, "line": node["line"], "children": project(children, name)}
                if name in ("location", "upstream"): row.update(selected_values(node))
                elif node["args"]: row["valuesOmitted"] = True
            else: row = {"directive": "unprojected-block", "line": node["line"], "valuesOmitted": True, "childrenOmitted": True}
        elif (name in selected and context != "upstream") or (name == "server" and context == "upstream"):
            row = {"directive": name, "line": node["line"], **selected_values(node)}
        else: row = {"directive": "unprojected-directive", "line": node["line"], "valuesOmitted": True}
        result.append(row)
    return result


def identity(item):
    return (item.st_dev, item.st_ino, item.st_mode, item.st_uid, item.st_gid, item.st_nlink, item.st_size, item.st_mtime_ns, item.st_ctime_ns)


def trusted_directory(item):
    require(stat.S_ISDIR(item.st_mode) and item.st_uid == 0 and not stat.S_IMODE(item.st_mode) & 0o022, "CONFIG_DIRECTORY_UNSAFE")


def open_parent(path):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
    records = []; parent = os.open("/", flags)
    try:
        trusted_directory(os.fstat(parent)); records.append((None, "/", parent, identity(os.fstat(parent))[:5]))
        for component in Path(path).parts[1:-1]:
            handle = os.open(component, flags, dir_fd=parent); records.append((parent, component, handle, identity(os.fstat(handle))[:5]))
            trusted_directory(os.fstat(handle)); parent = handle
        return records
    except Exception:
        for _parent, _name, handle, _before in reversed(records): os.close(handle)
        if not records: os.close(parent)
        raise


def recheck_parents(records):
    for parent, name, handle, before in records:
        current = os.fstat(handle); trusted_directory(current)
        require(identity(current)[:5] == before, "CONFIG_DIRECTORY_CHANGED")
        if parent is not None:
            at_path = os.stat(name, dir_fd=parent, follow_symlinks=False); trusted_directory(at_path)
            require(identity(at_path)[:5] == before, "CONFIG_DIRECTORY_CHANGED")


def read_config(path, deadline):
    require(sys.platform == "linux" and path in CONFIG_FILES, "CONFIG_PATH_NOT_ALLOWED")
    require(time.monotonic() < deadline, "CONFIG_DEADLINE")
    records = open_parent(path); handle = None
    try:
        parent = records[-1][2]
        handle = os.open(Path(path).name, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK, dir_fd=parent)
        before = os.fstat(handle)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == 0 and before.st_nlink == 1 and not stat.S_IMODE(before.st_mode) & 0o022
                and 0 <= before.st_size <= FILE_LIMIT, "CONFIG_FILE_UNSAFE")
        raw = bytearray()
        while len(raw) <= FILE_LIMIT:
            require(time.monotonic() < deadline, "CONFIG_DEADLINE")
            chunk = os.read(handle, min(4096, FILE_LIMIT + 1 - len(raw)))
            if not chunk: break
            raw.extend(chunk)
        require(identity(os.fstat(handle)) == identity(before) == identity(os.stat(Path(path).name, dir_fd=parent, follow_symlinks=False))
                and len(raw) == before.st_size, "CONFIG_CHANGED_DURING_READ")
        recheck_parents(records)
        return bytes(raw)
    finally:
        if handle is not None: os.close(handle)
        for _parent, _name, fd, _before in reversed(records): os.close(fd)


def enabled_link(path, expected):
    records = open_parent(path)
    try:
        parent = records[-1][2]; name = Path(path).name
        before = os.stat(name, dir_fd=parent, follow_symlinks=False)
        require(stat.S_ISLNK(before.st_mode) and before.st_uid == 0, "CONFIG_ENABLED_LINK_UNSAFE")
        target = os.readlink(name, dir_fd=parent)
        require(identity(before) == identity(os.stat(name, dir_fd=parent, follow_symlinks=False)), "CONFIG_ENABLED_LINK_CHANGED")
        recheck_parents(records)
        return {"path": path, "matchesObservedTarget": target == expected, "target": expected if target == expected else None, "targetFollowed": False}
    finally:
        for _parent, _name, fd, _before in reversed(records): os.close(fd)


def collect():
    started = datetime.datetime.now(datetime.timezone.utc).isoformat(); deadline = time.monotonic() + 10
    files, links, errors = [], [], []
    for path in CONFIG_FILES:
        try:
            raw = read_config(path, deadline)
            files.append({"path": path, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(), "projection": project(parse(raw))})
        except Exception: errors.append({"path": path, "code": "CONFIG_READ_OR_PROJECTION_FAILED"})
    for path, expected in ENABLED_LINKS.items():
        try:
            require(time.monotonic() < deadline, "CONFIG_DEADLINE"); row = enabled_link(path, expected); links.append(row)
            if not row["matchesObservedTarget"]: errors.append({"path": path, "code": "CONFIG_ENABLED_TARGET_CHANGED"})
        except Exception: errors.append({"path": path, "code": "CONFIG_ENABLED_LINK_UNAVAILABLE"})
    result = {"format": "ido-nginx-known-config-projection-v1", "host": HOST, "user": USER, "startedAt": started,
              "files": files, "enabledLinks": links, "errors": errors, "scope": "three-known-disk-files-only",
              "includedFilesRead": False, "certificateOrKeyFilesRead": False, "nginxExecuted": False, "mutationsExecuted": False,
              "loadedConfigurationVerified": False, "routingConflictsResolved": False, "renewalOwnershipVerified": False, "deploymentReady": False,
              "status": "known-files-projected-review-required" if not errors else "partial-projection-review-required"}
    if len(json.dumps(result).encode()) > OUTPUT_LIMIT:
        result.update(files=[], enabledLinks=[], errors=[{"code": "CONFIG_OUTPUT_LIMIT"}], status="projection-output-rejected")
    return result


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "configurationRead": False, "mutationsExecuted": False})); return 0
    require(args == ["--collect"], "CONFIG_INVOCATION_INVALID")
    require(target_matches(), "CONFIG_TARGET_MISMATCH")
    result = collect(); print(json.dumps(result)); return 0 if not result["errors"] else 1


if __name__ == "__main__":
    try: sys.exit(main())
    except Exception:
        print(json.dumps({"status": "configuration-projection-refused", "configurationRead": False, "mutationsExecuted": False, "deploymentReady": False}))
        sys.exit(2)
