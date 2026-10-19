"""Read-only, one screen: the engine's own step trace for the last 3 failed tasks (step, status, error type, review counts).

Prints only whitelisted step names, statuses, error types, counts and codes. No prompt, image, URL or key. No write.
"""
import json, os, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
KEEP = ("error_type", "error", "code", "reason", "image_count", "quality_passed", "visual_reviewed", "visual_passed", "failed_asset_reviews",
        "missing_requirement_count", "violation_count", "review_failure_code", "render", "passed", "capability", "asset_index", "attempt")


def sql(statement):
    r = subprocess.run(["/usr/bin/docker", "exec", "-i", "ido-mobile-candidate-v1-" + ID + "-app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return {"sqlError": r.stderr.decode("utf-8", "replace").strip()[-160:]}


def flat(data, out, depth=0):
    for key, value in (data or {}).items():
        if isinstance(value, dict) and depth < 2: flat(value, out, depth + 1)
        elif key in KEEP and isinstance(value, (str, int, bool, float)) and len(str(value)) <= 60: out[key] = value
    return out


schemas = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")
for schema in schemas if isinstance(schemas, list) else []:
    tasks = sql(f"""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT id::text id, snapshot->>'error' error,
      to_char((snapshot->>'updated_at')::timestamptz AT TIME ZONE 'Asia/Shanghai','MM-DD HH24:MI') at,
      snapshot #> '{{result,image_agent,visual_review,passed}}' vpass, snapshot #> '{{result,image_agent,quality,passed}}' qpass,
      snapshot #>> '{{result,image_agent,composition,render}}' render, (snapshot #> '{{result,presentation_agent}}') IS NOT NULL has_presentation,
      snapshot #>> '{{context,input,skip_presentation}}' skip_presentation
      FROM {schema}.agent_runtime_tasks WHERE status='failed' AND (snapshot->>'updated_at')::timestamptz > now()-interval '36 hours'
      ORDER BY (snapshot->>'updated_at') DESC LIMIT 3) t""")
    for task in tasks if isinstance(tasks, list) else [tasks]:
        if not isinstance(task, dict) or "id" not in task: print(schema, task); continue
        print(f"== {task['at']} 任务 {task['id'][:8]} 错误={task['error']} | 设计审核通过={task['vpass']} 质量通过={task['qpass']} 渲染={task['render']} "
              f"展示结果={task['has_presentation']} 跳过展示={task['skip_presentation']}")
        events = sql(f"SELECT coalesce(json_agg(event ORDER BY sequence),'[]'::json) FROM {schema}.agent_runtime_task_traces WHERE task_id='{task['id']}'::uuid")
        for event in (events if isinstance(events, list) else [])[-10:]:
            data = event.get("data") if isinstance(event, dict) else None
            step = (data or {}).get("stage") or event.get("node") or ""
            print("  ", event.get("event_type"), step, json.dumps(flat(data, {}), ensure_ascii=False))
