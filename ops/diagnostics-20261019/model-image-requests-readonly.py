"""Read-only: how the API answered the APP's model-image reads (path, status, duration only) and the managed model row."""
import json, os, re, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
r = subprocess.run(["/usr/bin/docker", "logs", "--since", "36h", PREFIX + "api"], capture_output=True, timeout=60, env=ENV)
rows, statuses = [], {}
for line in (r.stdout + r.stderr).decode("utf-8", "replace").splitlines():
    if "http_request_completed" not in line or "/api/ai/system-models" not in line: continue
    try: value = json.loads(line[line.index("{"):])
    except ValueError: continue
    fields = value.get("fields", value)
    path = str(fields.get("path", ""))
    if not path.startswith("/api/ai/system-models"): continue  # Path may be redacted by the logger; keep the kind only.
    status = fields.get("statusCode"); kind = ("content:" if path.endswith("/content") else "list:") + str(status)
    statuses[kind] = statuses.get(kind, 0) + 1
    rows.append({"time": str(value.get("time") or value.get("timestamp") or "")[:19], "path": path[:80], "status": status, "ms": fields.get("durationMs")})
print(json.dumps({"systemModelRequests": len(rows), "byStatus": statuses, "last": rows[-25:]}, ensure_ascii=False, indent=1))
q = subprocess.run(["/usr/bin/docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
    input=b"BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; SELECT json_agg(json_build_object('table',table_name)) FROM information_schema.tables WHERE table_name ILIKE '%system_model%' OR table_name ILIKE '%company_asset%'; ROLLBACK;",
    capture_output=True, timeout=60, env=ENV)
print(json.dumps({"modelTables": q.stdout.decode("utf-8", "replace").strip()[-600:] or q.stderr.decode("utf-8", "replace").strip()[-300:]}, ensure_ascii=False))
