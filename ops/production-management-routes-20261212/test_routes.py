"""Run locally from the repo root. No published port, external network or live credentials."""
from pathlib import Path
import subprocess
import unittest

from render import additions, MAP, render
from routes import CHILDREN, ROOTS, QUERIES, check_source

# Exercise both the server-level canonical gate and routing into strict root-only handlers.
FIXTURE = r"""pid /tmp/nginx.pid;
error_log stderr warn;
events {}
http {
    access_log off;
    client_body_temp_path /tmp/client;
    proxy_temp_path /tmp/proxy;
    fastcgi_temp_path /tmp/fastcgi;
    uwsgi_temp_path /tmp/uwsgi;
    scgi_temp_path /tmp/scgi;
map $request_uri $ido_production_api_canonical {
    default 0;
    "~^/manage/(store|platform|index.html)(?:[?].*)?$" 1;
    "~^/manage/assets/[a-z-]+[.]js$" 1;
    "~^/app-api/" 1;
    "~^/api/" 1;
}
server {
    listen 127.0.0.1:8080;
    server_name api.fcztcx.com;
    if ($host != api.fcztcx.com) {
        return 421 '{"error":"ENTRY_AUTHORITY_REJECTED"}';
    }
    if ($ido_production_api_canonical = 0) {
        return 404 '{"error":"ENTRY_PATH_REJECTED"}';
    }
    location = /manage/store { return 200 "store:$args"; }
    location = /manage/platform { return 200 "platform:$args"; }
    location = /manage/assets/bundle.js { return 200 "asset"; }
    location ^~ /app-api/ { return 200 "production"; }
    location ^~ /api/ { return 200 "legacy"; }
    location / { return 404; }
}
}
"""
ABSENT = [
    "/manage/store/stores", "/manage/platform/settlements", "/manage/unknown",
    "/manage/platform/storesX", "/manage/store/products/other", "/manage/store//products",
    "/manage/store/products.js", "/manage/Store/products", "/manage/store/%70roducts",
    "/manage/store/../platform/users", "/manage/platform/./users", "/manage/assets/missing.js",
    "/manage/.vite/manifest.json", "/manage/store/products;extra", "/manage/platform/stores//",
]


class EntryTest(unittest.TestCase):
    def test_navigation(self):
        self.assertEqual(check_source("."), len(CHILDREN))
        self.assertEqual(len(CHILDREN), len(set(CHILDREN)))

    def test_delta(self):
        out = render(FIXTURE)
        self.assertEqual(out, render(out))
        mapping, rewrites = additions()
        self.assertEqual(out.replace(mapping, MAP, 1).replace(rewrites, "", 1), FIXTURE)
        for invalid in (FIXTURE.replace("api.fcztcx.com", "other.invalid"), FIXTURE * 2,
                        FIXTURE.replace("ENTRY_PATH_REJECTED", "unknown"), out.replace("HEAD 1;", "HEAD 0;")):
            with self.assertRaises(ValueError):
                render(invalid)

    def test_nginx(self):
        cases = []
        for path in ROOTS + CHILDREN + QUERIES:
            dest = path.split("/")[2].split("?")[0]
            cases.append(("GET", path, 200, dest + ":" + path.partition("?")[2]))
        for path in ROOTS + [p for p in CHILDREN if not p.endswith("/register")]:
            cases.append(("GET", path + "/", 200, path.split("/")[2] + ":"))
        for page in CHILDREN:
            cases += [("HEAD", page, 200, ""), ("POST", page, 404, "ENTRY_PATH_REJECTED")]
        cases += [("GET", path, 404, "") for path in ABSENT]
        cases += [("GET", "/manage/assets/bundle.js", 200, "asset"),
                  ("GET", "/app-api/example", 200, "production"), ("GET", "/api/example", 200, "legacy")]
        command = """set -eu
cat >/tmp/routes.conf <<'CONF'
""" + render(FIXTURE) + """CONF
nginx -t -c /tmp/routes.conf
nginx -c /tmp/routes.conf
check() {
  result=$(printf '%s %s HTTP/1.0\\r\\nHost: %s\\r\\n\\r\\n' "$1" "$2" "$5" | nc -w 2 127.0.0.1 8080)
  printf '%s' "$result" | head -1 | grep -q " $3 " && printf '%s' "$result" | grep -Fq -- "$4" || {
    echo "unexpected response $1 $2: $result"; exit 1;
  }
}
check GET /manage/store/products 421 ENTRY_AUTHORITY_REJECTED other.invalid
"""
        import shlex
        for method, path, code, needle in cases:
            command += shlex.join(["check", method, path, str(code), needle, "api.fcztcx.com"]) + "\n"
        command += "nginx -s quit -c /tmp/routes.conf\n"
        result = subprocess.run(["docker", "run", "--pull=never", "--rm", "-i", "--network=none",
                                 "--read-only", "--tmpfs", "/tmp", "--entrypoint", "sh",
                                 "nginx:1.24.0-alpine", "-s"], input=command.encode(),
                                capture_output=True, timeout=75)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        print("isolated nginx checks passed:", len(cases) + 1)


if __name__ == "__main__":
    unittest.main()
