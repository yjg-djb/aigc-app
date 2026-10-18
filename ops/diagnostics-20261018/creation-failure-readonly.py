"""Read-only diagnosis of recent APP creation failures (designer generations) on ido-staging-app-01.

Prints only states, failure codes and stages: never prompts, images, URLs with tokens, keys or user names.
No write, no restart, no paid call. Usage: sudo -n python3 -I -B - < this file
"""
import json, os, re, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def run(args, data=None, timeout=60):
    r = subprocess.run(args, input=data, capture_output=True, timeout=timeout, env=ENV)
    return r.returncode, r.stdout.decode("utf-8", "replace"), r.stderr.decode("utf-8", "replace")


def sql(statement):
    code, out, err = run(["/usr/bin/docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                         ("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode())
    if code: return {"sqlError": err.strip()[-300:]}
    return json.loads(out.strip().splitlines()[-1]) if out.strip() else None


REDACT = [(re.compile(r"data:[a-z/+-]+;base64,[A-Za-z0-9+/=]{20,}"), "data:…"), (re.compile(r"[A-Za-z0-9+/=_-]{60,}"), "…"),
          (re.compile(r"(?i)(authorization|token|secret|password|api[_-]?key)[\"']?\s*[:=]\s*\S+"), r"\1=…"),
          (re.compile(r"https?://[^\s\"']+"), lambda m: m.group(0).split("?")[0][:120])]


def clean(line):
    for pattern, repl in REDACT: line = pattern.sub(repl, line)
    return line[:260]


def codes(value, found=None, depth=0):
    """Only keys that carry a status or code, from the stored failure proof."""
    found = [] if found is None else found
    if depth > 8 or len(found) > 60: return found
    if isinstance(value, dict):
        for key, item in value.items():
            if re.search(r"(?i)code|reason|status|stage|state|kind|error|failed|retry", key) and isinstance(item, (str, int, bool)) and len(str(item)) <= 120:
                found.append(f"{key}={item}")
            else: codes(item, found, depth + 1)
    elif isinstance(value, list):
        for item in value[:20]: codes(item, found, depth + 1)
    return found


report = {}
report["generations"] = sql("""SELECT coalesce(json_agg(row_to_json(g) ORDER BY g.created_at DESC),'[]'::json) FROM (
  SELECT left(j.id::text,8) id, j.status, j.error_code, j.retryable, j.attempt_count, j.provider_invoked, j.created_at, j.completed_at,
    j.input #> '{creative_agent,image,composition}' IS NOT NULL composition,
    j.input #>> '{creative_agent,image,composition,zone,option}' zone_option, j.input #>> '{creative_agent,image,composition,zone,kind}' zone_kind,
    j.input #>> '{creative_agent,image,composition,process}' process,
    (j.input #> '{creative_agent,image,composition,artwork}') IS NOT NULL has_artwork, (j.input #> '{creative_agent,image,composition,lettering}') IS NOT NULL has_lettering,
    (j.input #> '{creative_agent,image,composition,render}') IS NOT NULL has_render,
    left(j.input #>> '{creative_agent,image,composition,photo,url}', 140) photo_url,
    t.reason task_reason, s.state submission_state, f.reason failure_reason, f.proof_json
  FROM ai_designer_generations d JOIN ai_generation_jobs j ON j.id=d.id
  LEFT JOIN ai_agent_app_tasks t ON t.generation_id=j.id LEFT JOIN ai_agent_submissions s ON s.generation_id=j.id LEFT JOIN ai_agent_app_failures f ON f.generation_id=j.id
  WHERE j.created_at > now()-interval '12 hours' ORDER BY j.created_at DESC LIMIT 8) g""")
for row in report["generations"] if isinstance(report["generations"], list) else []:
    proof = row.pop("proof_json", None)
    if proof:
        try: row["failureProof"] = codes(json.loads(proof))
        except ValueError: row["failureProof"] = ["unparsed"]
    if row.get("photo_url"): row["photo_url"] = row["photo_url"].split("?")[0]
report["attempts"] = sql("""SELECT coalesce(json_agg(row_to_json(a) ORDER BY a.started_at DESC),'[]'::json) FROM (
  SELECT left(generation_id::text,8) generation, attempt_count, provider, model, status, error_code, provider_invoked, started_at, finished_at
  FROM ai_generation_cost_events WHERE started_at > now()-interval '12 hours' ORDER BY started_at DESC LIMIT 12) a""")
for role in ("agent", "api"):
    code, out, err = run(["/usr/bin/docker", "logs", "--since", "12h", PREFIX + role], timeout=60)
    lines = (out + err).splitlines()
    keep = [clean(l) for l in lines if re.search(r"(?i)composition|traceback|exception|error|failed|refused|invalid|STORE_PHOTO|ARTWORK|RESULT", l)]
    report[role + "LogMatches"] = len(keep)
    report[role + "Log"] = keep[-60:]
print(json.dumps(report, ensure_ascii=False, indent=1, default=str))
