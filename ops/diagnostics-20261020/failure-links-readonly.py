"""Read-only: for the last 4 failed APP creations, which engine task ran each one and what its design review checked.

Per creation: the engine task recorded in its failure row, that task's created/updated time and error, whether it was a
continued design (source task, revision mode), the first must-have lines of its design spec, and its vision reviews
(start time, verdict, first missing requirement), each cut to one line. Design text only; no image, URL, token or key.
No write, restart or paid call.
"""
import json, os, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def sql(statement):
    r = subprocess.run(["/usr/bin/docker", "exec", "-i", "ido-mobile-candidate-v1-" + ID + "-app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB,
                        "-v", "ON_ERROR_STOP=1"], input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(),
                       capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return "sql: " + r.stderr.decode("utf-8", "replace").strip()[-160:]


def short(value, n=60):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return (text or "").replace("\n", " ")[:n]


def bj(column):
    return f"to_char(({column})::timestamptz AT TIME ZONE 'Asia/Shanghai','MM-DD HH24:MI:SS')"


rows = sql(f"""SELECT coalesce(json_agg(row_to_json(g)),'[]'::json) FROM (SELECT {bj('j.created_at')} t, f.task_id::text task,
  j.input #>> '{{creative_agent,creative,source_task_id}}' source, j.input #>> '{{creative_agent,creative,revision_mode}}' mode,
  (SELECT string_agg(x, ' / ') FROM jsonb_array_elements_text(j.input #> '{{designer_origin,brief,designElements}}') x WHERE x LIKE '图案%') motif
  FROM ai_designer_generations d JOIN ai_generation_jobs j ON j.id=d.id JOIN ai_agent_app_failures f ON f.generation_id=j.id
  WHERE j.created_at > now()-interval '48 hours' ORDER BY j.created_at DESC LIMIT 4) g""")
schemas = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")
schema = schemas[0] if isinstance(schemas, list) and schemas else "public"
for row in rows if isinstance(rows, list) else [rows]:
    if not isinstance(row, dict): print(row); continue
    print(f"== APP 创作 {row['t']} | 引擎任务 {str(row['task'])[:8]} | 续改上一版={bool(row['source'])} 方式={row['mode']} | {short(row['motif'], 50)}")
    task = sql(f"""SELECT row_to_json(t) FROM (SELECT {bj("snapshot->>'created_at'")} created, {bj("snapshot->>'updated_at'")} updated,
      snapshot->>'error' error, snapshot #> '{{context,intermediate_results,creative_agent,design_brief,design_spec,must_have}}' must_have
      FROM {schema}.agent_runtime_tasks WHERE id='{row['task']}'::uuid) t""")
    if isinstance(task, dict):
        print(f"   引擎任务 创建 {task['created']} 更新 {task['updated']} 错误 {task['error']}")
        print("   设计必须有:", [short(v, 36) for v in (task["must_have"] or [])][:3])
    else: print("   引擎任务:", task)
    reviews = sql(f"""SELECT coalesce(json_agg(json_build_object('at', {bj('started_at')}, 'out', receipt->'output') ORDER BY started_at),'[]'::json)
      FROM {schema}.agent_model_invocations WHERE task_id='{row['task']}'::uuid AND capability='vision'""")
    for review in reviews if isinstance(reviews, list) else [reviews]:
        if not isinstance(review, dict): print("   审核:", review); continue
        out = review.get("out") or {}
        print(f"   审核 {review['at']} passed={out.get('passed')} 意图分={out.get('user_intent_score')} 缺少: {short((out.get('missing_requirements') or [''])[0])}")
