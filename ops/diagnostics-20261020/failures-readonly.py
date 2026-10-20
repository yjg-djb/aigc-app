"""Read-only, one screen: how many creations failed in the last 24 hours, and why the latest ones failed.

1. Every designer creation in 24 h: time, status, error code, failure reason, position, process, the designer's chosen style
   and colours (design text only), and the totals.
2. For the last 3 failed engine tasks: the engine's own step trace (whitelisted fields) and the vision review's verdict,
   scores, missing requirements and violations (each cut to one line).
3. Engine composition failure log lines (count and the last 3, long tokens cut).
No image, URL, token or key. No write, restart or paid call.
"""
import json, os, re, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
KEEP = ("error_type", "error", "code", "reason", "image_count", "quality_passed", "visual_reviewed", "visual_passed", "failed_asset_reviews",
        "missing_requirement_count", "violation_count", "review_failure_code", "render", "passed", "asset_index", "attempt", "variant")
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def run(args, data=None):
    r = subprocess.run(args, input=data, capture_output=True, timeout=60, env=ENV)
    return (r.stdout + r.stderr).decode("utf-8", "replace")


def sql(statement):
    out = run(["/usr/bin/docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
              ("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode()).strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return "sql: " + out[-160:]


def short(value, n=70):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text.replace("\n", " ")[:n]


def flat(data, out, depth=0):
    for key, value in (data or {}).items():
        if isinstance(value, dict) and depth < 2: flat(value, out, depth + 1)
        elif key in KEEP and isinstance(value, (str, int, bool, float)) and len(str(value)) <= 60: out[key] = value
    return out


rows = sql("""SELECT coalesce(json_agg(row_to_json(g)),'[]'::json) FROM (SELECT to_char(j.created_at AT TIME ZONE 'Asia/Shanghai','MM-DD HH24:MI') t,
  j.status s, j.error_code e, f.reason r, j.input #>> '{creative_agent,image,composition,zone,option}' z,
  j.input #>> '{creative_agent,image,composition,process}' p,
  (SELECT string_agg(x, ' / ') FROM jsonb_array_elements_text(j.input #> '{designer_origin,brief,designElements}') x WHERE x LIKE '风格%') style,
  j.input #> '{designer_origin,brief,colors}' colors,
  round(extract(epoch FROM (j.updated_at - j.created_at)))::int secs
  FROM ai_designer_generations d JOIN ai_generation_jobs j ON j.id=d.id LEFT JOIN ai_agent_app_failures f ON f.generation_id=j.id
  WHERE j.created_at > now()-interval '24 hours' ORDER BY j.created_at DESC LIMIT 20) g""")
print("1 最近 24 小时的创作（北京时间 | 状态 | 错误码 | 失败原因 | 位置 | 工艺 | 风格 | 配色 | 秒）:")
tally = {}
for row in rows if isinstance(rows, list) else [rows]:
    if not isinstance(row, dict): print("  ", row); continue
    tally[row["s"]] = tally.get(row["s"], 0) + 1
    print("  ", " | ".join(short(row.get(k), 40) if row.get(k) is not None else "-" for k in ("t", "s", "e", "r", "z", "p", "style", "colors", "secs")))
print("  合计:", tally or "无")

schemas = sql("SELECT json_agg(table_schema) FROM information_schema.tables WHERE table_name='agent_runtime_tasks'")
for schema in schemas if isinstance(schemas, list) else []:
    tasks = sql(f"""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT id::text id, snapshot->>'error' error,
      to_char((snapshot->>'updated_at')::timestamptz AT TIME ZONE 'Asia/Shanghai','MM-DD HH24:MI') at
      FROM {schema}.agent_runtime_tasks WHERE status='failed' AND (snapshot->>'updated_at')::timestamptz > now()-interval '24 hours'
      ORDER BY (snapshot->>'updated_at') DESC LIMIT 3) t""")
    print(f"2 引擎失败任务（{schema}，最近 3 个）:")
    for task in tasks if isinstance(tasks, list) else [tasks]:
        if not isinstance(task, dict) or "id" not in task: print("  ", task); continue
        print(f"== {task['at']} 任务 {task['id'][:8]} 错误={task['error']}")
        events = sql(f"SELECT coalesce(json_agg(event ORDER BY sequence),'[]'::json) FROM {schema}.agent_runtime_task_traces WHERE task_id='{task['id']}'::uuid")
        for event in (events if isinstance(events, list) else [])[-8:]:
            data = event.get("data") if isinstance(event, dict) else None
            print("   步骤", event.get("event_type"), (data or {}).get("stage") or event.get("node") or "", json.dumps(flat(data, {}), ensure_ascii=False)[:160])
        reviews = sql(f"""SELECT coalesce(json_agg(receipt->'output' ORDER BY started_at),'[]'::json) FROM {schema}.agent_model_invocations
          WHERE task_id='{task['id']}'::uuid AND capability='vision' AND receipt IS NOT NULL""")
        for raw in reviews if isinstance(reviews, list) else [reviews]:
            if not isinstance(raw, dict): print("   审核:", short(raw)); continue
            scores = {k: raw[k] for k in raw if k.endswith("_score") or k == "score"}
            flags = {k: raw[k] for k in raw if isinstance(raw[k], bool)}
            print("   审核 passed=", raw.get("passed"), "分数", json.dumps(scores, ensure_ascii=False), "判断", json.dumps(flags, ensure_ascii=False)[:160])
            for key, label in (("missing_requirements", "缺少"), ("violations", "违反")):
                for item in (raw.get(key) or [])[:3]: print(f"     {label}:", short(item))

log = run(["/usr/bin/docker", "logs", "--since", "24h", PREFIX + "agent"]).splitlines()
hits = [re.sub(r"[A-Za-z0-9+/=_-]{60,}", "…", l)[:170] for l in log if re.search(r"composition (failed|artwork_as_panel)|Traceback|Error", l)]
print("3 引擎失败日志（最近 3 条，共", len(hits), "条）:")
for line in hits[-3:]: print("  ", line)
