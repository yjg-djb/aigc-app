"""Read-only, one screen: which unfinished work blocks the switch (MAINLINE_ACTIVE_WORK_PENDING).

Prints the switch's own idle counters, then for each unfinished AI row only its id prefix, states, codes, counters and
timestamps. No prompt, input, result, image, URL or key. No write, restart or paid call.
"""
import json, os, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
SAFE = ("id", "generation_id", "task_id", "status", "state", "kind", "agent", "error_code", "failure_code", "reason", "defer_reason",
        "attempt_count", "provider_invoked", "lease_owner", "created_at", "updated_at", "started_at", "finished_at",
        "lease_expires_at", "dispatch_expires_at", "next_attempt_at", "deferred_until", "provider_status")


def sql(statement):
    r = subprocess.run(["docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode(), capture_output=True, timeout=60, env=ENV)
    out = r.stdout.decode("utf-8", "replace").strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return {"sqlError": r.stderr.decode("utf-8", "replace").strip()[-160:]}


def show(title, rows):
    rows = rows if isinstance(rows, list) else [rows]
    print(title, len(rows), "条")
    for row in rows[:4]:
        if not isinstance(row, dict): print("  ", row); continue
        kept = {k: (str(v)[:8] if k in ("id", "generation_id", "task_id") else (str(v)[5:19] if k.endswith("_at") and v else v))
                for k, v in row.items() if k in SAFE and v is not None}
        if isinstance(row.get("lease_owner"), str): kept["lease_owner"] = "有"
        print("  ", json.dumps(kept, ensure_ascii=False))


counts = sql("""SELECT json_build_object(
 'jobs',(SELECT count(*) FROM ai_generation_jobs WHERE status IN('queued','processing','cancel_requested')),
 'agent',(SELECT count(*) FROM agent_runtime_tasks WHERE status IN('queued','running')),
 'text',(SELECT count(*) FROM ai_designer_turns WHERE state IN('queued','running')),
 'personal',(SELECT count(*) FROM ai_personal_try_on_media WHERE state IN('reviewing','publishing')),
 'pendingPayments',(SELECT count(*) FROM payments WHERE status='pending'),
 'queries',(SELECT count(*) FROM payment_query_jobs WHERE status IN('scheduled','leased','retry_wait','processing','running')),
 'refunds',(SELECT count(*) FROM payment_refunds WHERE status IN('pending','processing')),
 'refundCommands',(SELECT count(*) FROM payment_refund_commands WHERE status IN('pending','scheduled','leased','retry_wait','processing')))""")
print("1 切换的空闲计数（非 0 即阻塞）:", counts)
show("2 未完成的生成任务", sql("""SELECT coalesce(json_agg(to_jsonb(j) - 'input' - 'prompt' - 'result' - 'image_url' - 'storage_path' ORDER BY j.created_at),'[]'::json)
  FROM ai_generation_jobs j WHERE status IN('queued','processing','cancel_requested')"""))
show("3 对应的 APP 任务", sql("""SELECT coalesce(json_agg(to_jsonb(a) ORDER BY a.created_at),'[]'::json) FROM ai_agent_app_tasks a
  WHERE generation_id IN (SELECT id FROM ai_generation_jobs WHERE status IN('queued','processing','cancel_requested'))"""))
show("4 引擎内未完成的任务", sql("""SELECT coalesce(json_agg(jsonb_build_object('id',id,'status',status,'updated_at',snapshot->>'updated_at',
  'error_code',snapshot->>'error','provider_status',snapshot->>'status') ORDER BY snapshot->>'updated_at'),'[]'::json)
  FROM agent_runtime_tasks WHERE status IN('queued','running')"""))
show("5 未完成的设计师对话", sql("""SELECT coalesce(json_agg(jsonb_build_object('id',id,'state',state,'created_at',created_at,'started_at',started_at)),'[]'::json)
  FROM ai_designer_turns WHERE state IN('queued','running')"""))
