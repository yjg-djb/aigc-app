"""Read-only: the engine's own record of recent failed tasks (exception type, step trace, model calls).

Prints only step names, statuses, exception type names, model/capability and timings. No prompt, image or key.
"""
import json, os, re, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def sql(statement):
    r = subprocess.run(["/usr/bin/docker", "exec", "-i", "ido-mobile-candidate-v1-" + ID + "-app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    if r.returncode: return {"sqlError": r.stderr.decode("utf-8", "replace").strip()[-300:]}
    out = r.stdout.decode("utf-8", "replace").strip()
    return json.loads(out.splitlines()[-1]) if out else None


SAFE = re.compile(r"(?i)^(stage|node|agent|event_type|status|error|error_type|code|reason|capability|model|provider|attempt|duration_ms|elapsed_ms|kind|variant|asset_index|step|outcome|passed|accepted|render)$")


def safe(value, depth=0):
    if depth > 4: return "…"
    if isinstance(value, dict):
        return {k: safe(v, depth + 1) for k, v in value.items() if SAFE.match(k) or isinstance(v, dict)}
    if isinstance(value, str): return value[:100]
    if isinstance(value, list): return [safe(v, depth + 1) for v in value[:8]]
    return value


schema = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")
print(json.dumps({"schemas": schema}))
for name in (schema or []) if isinstance(schema, list) else []:
    q = lambda s: s.replace("S.", name + ".")
    tasks = sql(q("""SELECT coalesce(json_agg(row_to_json(t) ORDER BY t.updated DESC),'[]'::json) FROM (
      SELECT id::text id, status, snapshot->>'error' error, snapshot->>'workflow' workflow, (snapshot->>'updated_at') updated, trace_sequence
      FROM S.agent_runtime_tasks WHERE status='failed' AND (snapshot->>'updated_at')::timestamptz > now()-interval '12 hours'
      ORDER BY (snapshot->>'updated_at') DESC LIMIT 3) t"""))
    print(json.dumps({"schema": name, "failedTasks": tasks}, ensure_ascii=False, indent=1))
    for task in tasks if isinstance(tasks, list) else []:
        traces = sql(q(f"""SELECT coalesce(json_agg(event ORDER BY sequence),'[]'::json) FROM S.agent_runtime_task_traces WHERE task_id='{task['id']}'::uuid"""))
        calls = sql(q(f"""SELECT coalesce(json_agg(json_build_object('capability',capability,'started',started_at,'completed',completed_at,
            'receiptKeys',(SELECT json_agg(k) FROM jsonb_object_keys(coalesce(receipt,'{{}}'::jsonb)) k),'receiptStatus',receipt->>'status','receiptError',left(receipt->>'error',120)) ORDER BY started_at),'[]'::json)
            FROM S.agent_model_invocations WHERE task_id='{task['id']}'::uuid"""))
        print(json.dumps({"task": task["id"][:8], "trace": [safe(e) for e in traces] if isinstance(traces, list) else traces, "modelCalls": calls},
                         ensure_ascii=False, indent=1, default=str))
