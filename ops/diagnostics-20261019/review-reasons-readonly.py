"""Read-only, one screen: why the design review rejected the last 2 failed creations.

Prints the vision review's verdict, scores, missing requirements and violations (each cut to one line), and the
brief's must-have list it checked against. Design text only; no image, URL, token or key. No write, no paid call.
"""
import json, os, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def sql(statement):
    r = subprocess.run(["/usr/bin/docker", "exec", "-i", "ido-mobile-candidate-v1-" + ID + "-app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return {"sqlError": r.stderr.decode("utf-8", "replace").strip()[-160:]}


def short(value, n=70):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text.replace("\n", " ")[:n]


schemas = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")
for schema in schemas if isinstance(schemas, list) else []:
    tasks = sql(f"""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT id::text id,
      to_char((snapshot->>'updated_at')::timestamptz AT TIME ZONE 'Asia/Shanghai','MM-DD HH24:MI') at,
      snapshot #> '{{context,intermediate_results,creative_agent,design_brief,design_spec,must_have}}' must_have,
      snapshot #> '{{context,intermediate_results,creative_agent,design_brief,design_spec,must_avoid}}' must_avoid
      FROM {schema}.agent_runtime_tasks WHERE status='failed' AND snapshot->>'error'='ProductionWorkflowError'
      AND (snapshot->>'updated_at')::timestamptz > now()-interval '48 hours' ORDER BY (snapshot->>'updated_at') DESC LIMIT 2) t""")
    for task in tasks if isinstance(tasks, list) else [tasks]:
        if not isinstance(task, dict) or "id" not in task: print(schema, task); continue
        print(f"== {task['at']} 任务 {task['id'][:8]}")
        print("  简报必须有:", [short(v, 40) for v in (task["must_have"] or [])][:8])
        print("  简报必须避免:", [short(v, 40) for v in (task["must_avoid"] or [])][:6])
        reviews = sql(f"""SELECT coalesce(json_agg(receipt->'output' ORDER BY started_at),'[]'::json) FROM {schema}.agent_model_invocations
          WHERE task_id='{task['id']}'::uuid AND capability='vision' AND receipt IS NOT NULL""")
        for raw in reviews if isinstance(reviews, list) else [reviews]:
            if not isinstance(raw, dict): print("  审核:", short(raw)); continue
            scores = {k: raw[k] for k in raw if k.endswith("_score") or k in ("score", "aesthetic_coherence")}
            flags = {k: raw[k] for k in raw if isinstance(raw[k], bool)}
            print("  审核结论 passed=", raw.get("passed"), "| 分数", json.dumps(scores, ensure_ascii=False))
            print("  判断项", json.dumps(flags, ensure_ascii=False)[:300])
            for key, label in (("missing_requirements", "缺少"), ("violations", "违反")):
                for item in (raw.get(key) or [])[:4]: print(f"   {label}:", short(item))
