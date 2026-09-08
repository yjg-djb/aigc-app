"""Bounded disk-context projection; never execute nginx or follow configuration includes.

Only a source-verified wrapper may inject _IDO_NGINX_BASE, with its verified
__ido_source_sha256__ marker. Configuration values and remote input are never modules.
"""
import datetime
import hashlib
import os
from pathlib import Path
import posixpath
import re
import socket
import stat
import sys
import time
import types
import json

BASE_SHA256 = "d2fa82a2abe920f62461116d97d88b661ebe9844ef695e7359ddcc97d15d1bf3"
HOST, USER = "ido-staging-app-01", "ecs-user"
CONFIG_FILES = ("/etc/nginx/nginx.conf", "/etc/nginx/sites-available/default",
                "/etc/nginx/sites-available/ido-staging", "/etc/letsencrypt/options-ssl-nginx.conf",
                "/etc/nginx/mime.types")
DIRECTORIES = ("/etc/nginx/modules-enabled", "/etc/nginx/conf.d", "/etc/nginx/sites-enabled")
ENTRY_LIMIT, OUTPUT_LIMIT = 64, 65536


class ContextError(Exception):
    """Only fixed categories may cross the public output boundary."""


def require(value, code):
    if not value:
        raise ContextError(code)


def target_matches():
    if sys.platform != "linux":
        return False
    import pwd
    return socket.gethostname().split(".")[0] == HOST and pwd.getpwuid(os.geteuid()).pw_name == USER


def load_base():
    base = globals().get("_IDO_NGINX_BASE")
    if base is None:
        with Path(__file__).with_name("inspect-nginx.py").open("rb") as stream:
            source = stream.read(65537)
        require(len(source) <= 65536, "CONTEXT_BASE_SIZE_LIMIT")
        require(hashlib.sha256(source).hexdigest() == BASE_SHA256, "CONTEXT_BASE_DIGEST_MISMATCH")
        base = types.ModuleType("ido_nginx_context_base")
        exec(compile(source, "<verified-nginx-base>", "exec"), base.__dict__)
        base.__ido_source_sha256__ = BASE_SHA256
    require(isinstance(base, types.ModuleType) and getattr(base, "__ido_source_sha256__", None) == BASE_SHA256,
            "CONTEXT_BASE_BINDING_INVALID")
    # This dedicated module instance keeps DX's descriptor/ownership/race checks intact.
    base.CONFIG_FILES = CONFIG_FILES
    return base


def parse(raw, base):
    """Structural grammar also accepts map/type keys; no nginx semantic validation."""
    source = base.tokens(raw)
    index, count = 0, 0

    def block(depth, nested):
        nonlocal index, count
        require(depth <= 16, "CONTEXT_DEPTH_LIMIT")
        result = []
        while index < len(source):
            token = source[index]
            if token[2] and token[0] == "}":
                require(nested, "CONTEXT_UNEXPECTED_CLOSE")
                index += 1
                return result
            require(not token[2], "CONTEXT_DIRECTIVE_INVALID")
            name, origin = token[:2]
            index += 1
            arguments = []
            while index < len(source) and not source[index][2]:
                arguments.append(source[index])
                index += 1
                require(len(arguments) <= 128, "CONTEXT_ARGUMENT_LIMIT")
            require(index < len(source) and source[index][0] in (";", "{"), "CONTEXT_TERMINATOR_INVALID")
            opening = source[index][0]
            index += 1
            count += 1
            require(count <= 1024, "CONTEXT_DIRECTIVE_LIMIT")
            result.append({"name": name, "line": origin, "args": arguments, "nameOpaque": token[3],
                           "children": block(depth + 1, True) if opening == "{" else None})
        require(not nested, "CONTEXT_UNCLOSED_BLOCK")
        return result

    return block(0, False)


BASE_DIRECTIVES = {"include", "listen", "server_name", "proxy_pass", "ssl_certificate", "ssl_certificate_key",
                   "proxy_ssl_verify", "proxy_ssl_server_name", "proxy_ssl_trusted_certificate", "proxy_ssl_name",
                   "proxy_ssl_verify_depth", "proxy_set_header", "return", "root", "alias"}
SWITCHES = {"proxy_pass_request_body", "proxy_pass_request_headers", "proxy_request_buffering", "proxy_buffering",
            "proxy_intercept_errors", "proxy_ignore_client_abort", "proxy_ssl_session_reuse", "proxy_force_ranges",
            "proxy_socket_keepalive", "client_body_in_single_buffer", "log_not_found", "log_subrequest",
            "ssl_prefer_server_ciphers", "ssl_stapling", "ssl_stapling_verify", "recursive_error_pages",
            "merge_slashes", "absolute_redirect", "server_name_in_redirect", "port_in_redirect"}
SIZES = {"client_max_body_size", "client_body_buffer_size", "proxy_buffer_size", "proxy_busy_buffers_size",
         "proxy_max_temp_file_size", "proxy_temp_file_write_size", "proxy_limit_rate"}
TIMES = {"proxy_connect_timeout", "proxy_send_timeout", "proxy_read_timeout", "proxy_next_upstream_timeout",
         "client_body_timeout", "send_timeout", "keepalive_timeout"}
POLICIES = {"proxy_cache", "proxy_store", "proxy_cookie_path", "proxy_cookie_domain", "proxy_cookie_flags",
            "proxy_redirect", "auth_basic", "auth_request"}
HEADER_DIRECTIVES = {"proxy_hide_header", "proxy_pass_header", "proxy_ignore_headers"}
HEADER_NAMES = {"authorization", "proxy-authorization", "cookie", "set-cookie", "www-authenticate", "location",
                "refresh", "cache-control", "expires", "vary", "date", "server", "x-pad", "x-accel-redirect",
                "x-accel-expires", "x-accel-limit-rate", "x-accel-buffering", "x-accel-charset"}
METHODS = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT"}
RETRY_VALUES = {"off", "error", "timeout", "invalid_header", "non_idempotent", "updating", "http_500", "http_502",
                "http_503", "http_504", "http_403", "http_404", "http_429"}
EXTRA_DIRECTIVES = {"rewrite", "error_page", "access_log", "error_log", "log_format", "proxy_set_body", "proxy_method",
                    "proxy_http_version", "proxy_buffers", "proxy_next_upstream", "proxy_next_upstream_tries",
                    "proxy_cache_use_stale", "proxy_cache_methods", "client_body_in_file_only", "proxy_ssl_protocols",
                    "ssl_protocols", "proxy_temp_path", "client_body_temp_path", "ssl_dhparam", "auth_basic_user_file",
                    "proxy_cache_valid", "add_header"}
SELECTED = BASE_DIRECTIVES | SWITCHES | SIZES | TIMES | POLICIES | HEADER_DIRECTIVES | EXTRA_DIRECTIVES


def logging_values(node):
    args = [item[0] for item in node["args"]]
    # Only variable-category booleans leave memory, including escaped/quoted formats.
    variables = set(re.findall(r"\$\{?([A-Za-z_][A-Za-z0-9_]*)", " ".join(args)))
    flags = {"request": "request" in variables, "requestUri": "request_uri" in variables,
             "arguments": bool(variables & {"args", "query_string"}) or any(v.startswith("arg_") for v in variables),
             "authorization": any("authorization" in v.lower() for v in variables),
             "cookie": any("cookie" in v.lower() for v in variables),
             "body": any("body" in v.lower() for v in variables)}
    row = {"valuesOmitted": True, "sensitiveVariableFlags": flags,
           "variableFlagsScope": "this-directive-only-not-referenced-formats"}
    plain = all(not item[3] for item in node["args"])
    if node["name"] == "log_format" and plain and args:
        row["formatNameSha256"] = hashlib.sha256(args[0].encode()).hexdigest()
    if node["name"] == "access_log":
        row["disabled"] = plain and args == ["off"]
        if plain and args and args != ["off"]:
            explicit = len(args) > 1
            row["formatNameSha256"] = hashlib.sha256((args[1] if explicit else "combined").encode()).hexdigest()
            row["implicitCombinedFormat"] = not explicit
    if node["name"] == "error_log":
        row["implicitRequestContextNotAssessed"] = True
    if node["name"] == "error_log" and plain and len(args) == 2 and args[1] in {"debug", "info", "notice", "warn", "error", "crit", "alert", "emerg"}:
        row["level"] = args[1]
    return row


def error_page_values(args, base):
    codes = []
    while args and re.fullmatch(r"[3-5][0-9]{2}", args[0]):
        codes.append(int(args[0]))
        args = args[1:]
    if not codes:
        return {"valuesOmitted": True}
    row = {"statusCodes": codes}
    if args and re.fullmatch(r"=(?:[1-5][0-9]{2})?", args[0]):
        row["responseCode"] = int(args[0][1:]) if len(args[0]) > 1 else None
        row["responseCodeFromTarget"] = args[0] == "="
        args = args[1:]
    if len(args) == 1 and (base.path_value(args[0]) or re.fullmatch(r"@[A-Za-z_][A-Za-z0-9_-]{0,127}", args[0])):
        row["target"] = args[0]
    else:
        row["targetOmitted"] = True
    return row


def selected_values(node, base):
    name = node["name"]
    args = [item[0] for item in node["args"]]
    omitted = {"valuesOmitted": True}
    if name in {"access_log", "error_log", "log_format"}:
        return logging_values(node)
    if name in {"rewrite", "if"}:
        return {**omitted, "requiresPatternReview": True}
    if any(item[3] for item in node["args"]) or any(not base.literal(value) for value in args):
        return omitted
    if name in BASE_DIRECTIVES or name in {"location", "upstream"}:
        return base.selected_values(node)
    if name == "error_page":
        return error_page_values(args, base)
    if name in SWITCHES and args in (["on"], ["off"]):
        return {"values": args}
    if name in POLICIES:
        return {"values": ["off"]} if args == ["off"] else omitted
    if name in SIZES and len(args) == 1 and re.fullmatch(r"[0-9]{1,10}[kKmMgG]?", args[0]):
        return {"values": args}
    if name in TIMES and 1 <= len(args) <= (2 if name == "keepalive_timeout" else 1) and all(re.fullmatch(r"[0-9]{1,10}(?:ms|s|m|h|d|w)?", v) for v in args):
        return {"values": args}
    if name == "proxy_buffers" and len(args) == 2 and re.fullmatch(r"[0-9]{1,6}", args[0]) and re.fullmatch(r"[0-9]{1,10}[kKmMgG]?", args[1]):
        return {"values": args}
    if name == "proxy_next_upstream_tries" and len(args) == 1 and re.fullmatch(r"[0-9]{1,6}", args[0]):
        return {"values": args}
    if name in {"proxy_next_upstream", "proxy_cache_use_stale"} and args and all(v in RETRY_VALUES for v in args):
        return {"values": args}
    if name in HEADER_DIRECTIVES and args and all(v.lower() in HEADER_NAMES for v in args):
        return {"values": [v.lower() for v in args]}
    if name in {"proxy_method", "proxy_cache_methods"} and args and all(v in METHODS for v in args) and (name != "proxy_method" or len(args) == 1):
        return {"values": args}
    if name == "proxy_http_version" and args in (["1.0"], ["1.1"], ["2"]):
        return {"values": args}
    if name == "client_body_in_file_only" and args in (["on"], ["off"], ["clean"]):
        return {"values": args}
    if name in {"proxy_ssl_protocols", "ssl_protocols"} and args and all(v in {"TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3", "SSLv2", "SSLv3"} for v in args):
        return {"values": args}
    if name in {"proxy_temp_path", "client_body_temp_path", "ssl_dhparam", "auth_basic_user_file"} and len(args) == 1 and base.path_value(args[0]):
        return {"values": args, "referencedFileRead": False}
    return omitted


def project(nodes, base, context="root"):
    parents = {"http": {"root"}, "server": {"root", "http"}, "location": {"server", "location"},
               "upstream": {"root", "http"}, "if": {"server", "location"}}
    result = []
    for node in nodes:
        name, children = node["name"], node["children"]
        row = {"directive": "unprojected-block" if children is not None else "unprojected-directive",
               "line": node["line"], "valuesOmitted": True}
        if children is not None:
            row["childrenOmitted"] = True
            if not node["nameOpaque"] and name in parents and context in parents[name]:
                row = {"directive": name, "line": node["line"], "children": project(children, base, name)}
                if name in {"location", "upstream", "if"}:
                    row.update(selected_values(node, base))
                elif node["args"]:
                    row["valuesOmitted"] = True
        elif not node["nameOpaque"] and ((name in SELECTED and context != "upstream") or (name == "server" and context == "upstream")):
            row = {"directive": name, "line": node["line"], **(base.selected_values(node) if context == "upstream" else selected_values(node, base))}
        result.append(row)
    return result


def safe_link_target(directory, target, base):
    if not base.literal(target) or not re.fullmatch(r"[A-Za-z0-9_./-]+", target):
        return None
    resolved = posixpath.normpath(posixpath.join(directory, target))
    if resolved.startswith(("/etc/nginx/", "/usr/share/nginx/modules-available/")) and base.path_value(resolved):
        return resolved
    return None


def enumerate_directory(path, deadline, base):
    require(sys.platform == "linux" and path in DIRECTORIES, "CONTEXT_DIRECTORY_NOT_ALLOWED")
    require(time.monotonic() < deadline, "CONTEXT_DEADLINE")
    records = base.open_parent(path + "/__metadata_only__")
    try:
        directory = records[-1][2]
        before = base.identity(os.fstat(directory))
        entries = []
        with os.scandir(directory) as listing:
            for entry in listing:
                require(time.monotonic() < deadline, "CONTEXT_DEADLINE")
                require(len(entries) < ENTRY_LIMIT, "CONTEXT_DIRECTORY_ENTRY_LIMIT")
                item = os.stat(entry.name, dir_fd=directory, follow_symlinks=False)
                kind = "symlink" if stat.S_ISLNK(item.st_mode) else "file" if stat.S_ISREG(item.st_mode) else "directory" if stat.S_ISDIR(item.st_mode) else "other"
                row = {"kind": kind, "rootOwned": item.st_uid == 0, "groupOrOtherWritable": bool(stat.S_IMODE(item.st_mode) & 0o022),
                       "entryRead": False, "targetFollowed": False}
                if re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", entry.name):
                    row["name"] = entry.name
                else:
                    row["nameOmitted"] = True
                if kind == "symlink":
                    target = safe_link_target(path, os.readlink(entry.name, dir_fd=directory), base)
                    require(base.identity(item) == base.identity(os.stat(entry.name, dir_fd=directory, follow_symlinks=False)), "CONTEXT_LINK_CHANGED")
                    row.update({"target": target} if target is not None else {"targetOmitted": True})
                entries.append(row)
        require(base.identity(os.fstat(directory)) == before, "CONTEXT_DIRECTORY_CHANGED")
        base.recheck_parents(records)
        return {"path": path, "entries": sorted(entries, key=lambda row: row.get("name", "")), "entriesComplete": True,
                "entryFilesRead": False, "linksFollowed": False}
    finally:
        for _parent, _name, handle, _before in reversed(records):
            os.close(handle)


def collect(base):
    started = datetime.datetime.now(datetime.timezone.utc).isoformat()
    deadline = time.monotonic() + 10
    files, directories, errors = [], [], []
    for path in CONFIG_FILES:
        try:
            raw = base.read_config(path, deadline)
            files.append({"path": path, "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest(),
                          "projection": project(parse(raw, base), base)})
        except Exception:
            errors.append({"path": path, "code": "CONTEXT_READ_OR_PROJECTION_FAILED"})
    for path in DIRECTORIES:
        try:
            directories.append(enumerate_directory(path, deadline, base))
        except Exception:
            errors.append({"path": path, "code": "CONTEXT_DIRECTORY_METADATA_FAILED"})
    result = {"format": "ido-nginx-context-projection-v1", "host": HOST, "user": USER, "startedAt": started,
              "files": files, "directories": directories, "errors": errors, "scope": "five-fixed-files-three-shallow-directories",
              "recursiveIncludesRead": False, "directoryEntryFilesRead": False, "certificateOrKeyFilesRead": False,
              "nginxExecuted": False, "mutationsExecuted": False, "loadedConfigurationVerified": False,
              "routingConflictsResolved": False, "renewalOwnershipVerified": False, "deploymentReady": False,
              "status": "disk-context-projected-review-required" if not errors else "partial-context-projection-review-required"}
    if len(json.dumps(result).encode()) > OUTPUT_LIMIT:
        result.update(files=[], directories=[], errors=[{"code": "CONTEXT_OUTPUT_LIMIT"}], status="context-output-rejected")
    return result


def main(args=None):
    args = sys.argv[1:] if args is None else args
    if not args:
        print(json.dumps({"status": "preview", "configurationRead": False, "mutationsExecuted": False, "deploymentReady": False}))
        return 0
    require(args == ["--collect"], "CONTEXT_INVOCATION_INVALID")
    require(target_matches(), "CONTEXT_TARGET_MISMATCH")
    result = collect(load_base())
    print(json.dumps(result))
    return 0 if not result["errors"] else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print(json.dumps({"status": "context-projection-refused", "configurationRead": False,
                          "mutationsExecuted": False, "deploymentReady": False}))
        sys.exit(2)
