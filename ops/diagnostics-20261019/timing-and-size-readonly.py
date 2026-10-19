"""Read-only, about one screen: where the time of the last 3 creations went, and how the print size was decided.

Per creation: App-side wait/run/delivery seconds, engine step and model-call durations, redraw yes/no, the store
zone limits, the requested width and the placed size. Prints only names, numbers and enum values: no prompt,
brief text, image, URL or key. No write, restart or paid call.
"""
import json, os, re, socket, subprocess
from datetime import datetime

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def sql(statement):
    r = subprocess.run(["docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return {"sqlError": r.stderr.decode("utf-8", "replace").strip()[-160:]}


def at(value):
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")) if value else None


def secs(a, b):
    return round((b - a).total_seconds()) if a and b else None


def num(value):
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


jobs = sql("""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT j.id::text id, j.status, j.created_at, j.started_at, j.completed_at,
  j.input #> '{creative_agent,image,composition,zone}' zone, j.input #>> '{creative_agent,image,composition,process}' process,
  j.input #> '{creative_agent,image,composition,artwork,width_cm}' width, s.task_id::text task
  FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id LEFT JOIN ai_agent_submissions s ON s.generation_id=j.id
  WHERE a.agent='creative' AND j.created_at > now()-interval '8 hours' ORDER BY j.created_at DESC LIMIT 3) t""")
for job in jobs if isinstance(jobs, list) else [jobs]:
    if not isinstance(job, dict) or "id" not in job: print(job); continue
    created, started, done = at(job["created_at"]), at(job.get("started_at")), at(job.get("completed_at"))
    zone = job.get("zone") or {}
    print(f"== {str(job['created_at'])[11:16]}UTC 生成 {job['id'][:8]} {job['status']} | 排队 {secs(created, started)}s 总计 {secs(created, done)}s | 工艺 {job.get('process')}"
          f" | 区域 {zone.get('option')} 上限 {num(zone.get('max_width_cm'))}x{num(zone.get('max_height_cm'))}cm 要求宽 {num(job.get('width'))}cm")
    if not job.get("task"): continue
    task = sql(f"""SELECT json_build_object('status',status,'receipt',snapshot #> '{{result,image_agent,composition}}',
      'events',(SELECT coalesce(json_agg(event ORDER BY sequence),'[]'::json) FROM agent_runtime_task_traces WHERE task_id=t.id))
      FROM agent_runtime_tasks t WHERE id='{job['task']}'::uuid""")
    if not isinstance(task, dict) or "events" not in task: print("   引擎:", task); continue
    receipt = task.get("receipt") or {}
    print(f"   实际放置 {num(receipt.get('width_cm'))}x{num(receipt.get('height_cm'))}cm 质感渲染 {receipt.get('render')}")
    events = task["events"] or []
    times = {e.get("event_type"): at(e.get("occurred_at")) for e in events if e.get("event_type") in ("workflow_started", "workflow_completed", "workflow_failed")}
    print(f"   引擎总用时 {secs(times.get('workflow_started'), times.get('workflow_completed') or times.get('workflow_failed'))}s", end="")
    opened = {}
    steps = []
    for e in events:
        data = e.get("data") or {}
        kind = str(e.get("event_type") or "")
        if kind == "node_started": opened[data.get("stage")] = at(e.get("occurred_at"))
        elif kind in ("node_completed", "node_failed") and data.get("stage") in opened:
            steps.append(f"{data.get('stage')} {secs(opened.pop(data.get('stage')), at(e.get('occurred_at')))}s")
    print(" | 步骤:", ", ".join(steps[:8]) or "无")
    calls = [f"{d.get('capability')}/{d.get('generation_variant') or '-'}#{d.get('asset_index')} {round((num(d.get('duration_ms')) or 0)/1000)}s"
             for e in events if re.fullmatch(r"model_stage_(completed|failed)", str(e.get("event_type"))) for d in [e.get("data") or {}]]
    print("   模型调用:", ", ".join(calls[:10]) or "无", "| 重画:", "是" if any("refine" in c for c in calls) else "否")
log = subprocess.run(["docker", "logs", "--since", "8h", PREFIX + "api"], capture_output=True, timeout=60, env=ENV)
stages = {}
for line in (log.stdout + log.stderr).decode("utf-8", "replace").splitlines():
    if "agent_delivery_stage" not in line: continue
    try: value = json.loads(line[line.index("{"):])
    except ValueError: continue
    name = str(value.get("stage") or value.get("phase") or "?")[:30]
    duration = num(value.get("durationMs")) or num(value.get("duration_ms"))
    if duration is not None: stages.setdefault(name, []).append(duration)
print("服务端交付各阶段（毫秒，最近几次）:", {k: v[-3:] for k, v in list(stages.items())[:8]} or "没有记录")
