"""Read-only diagnostics for the 2026-09-24 native test window.
Run on ecs-ido-staging-app-01: sudo python3 -I -B api-chain-readonly-diagnosis.py
Does not submit AI calls, restart containers, modify data, or print prompts/URLs/credentials.
"""
import json
import subprocess

PREFIX = "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867"
DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
START = "2026-09-24T02:38:00Z"
END = "2026-09-24T03:26:00Z"


def command(args, data=None):
    result = subprocess.run(args, input=data, capture_output=True, text=True, timeout=30)
    if result.returncode:
        raise RuntimeError("READ_FAILED")  # Never echo Docker/SQL raw errors or environment.
    return result.stdout


def sql(statement):
    return command(["docker", "exec", "-i", PREFIX + "-app-db", "psql", "-X", "-qAt",
                    "--no-password", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", DATABASE],
                   "BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='1s';\n"
                   + statement + "\nROLLBACK;\n")


def emit_query(label, table, query):
    try:
        if sql("SELECT to_regclass('public." + table + "') IS NOT NULL;").strip() != "t":
            print(json.dumps({"section": label, "status": "table_absent"}))
            return
        rows = [json.loads(row) for row in sql(query).splitlines() if row.strip()]
        print(json.dumps({"section": label, "rows": rows}, ensure_ascii=False))
    except (RuntimeError, ValueError, subprocess.TimeoutExpired):
        print(json.dumps({"section": label, "status": "read_failed"}))


def window(field):
    return f"{field} >= '{START}'::timestamptz AND {field} < '{END}'::timestamptz"


def main():
    print(json.dumps({"scope": "native-test-20260924", "from_utc": START, "to_utc": END,
                      "mode": "read_only", "paid_calls": 0}))
    allowed = ["AGENT_APP_DESIGNER_ENABLED", "AGENT_APP_DESIGNER_MODEL", "AI_OPERATIONS_ENABLED",
               "DIRECT_ARK_ENABLED", "DIRECT_ARK_IMAGE_MODEL", "DIRECT_ARK_VISION_MODEL",
               "MODEL_REQUEST_TIMEOUT_SECONDS", "MODEL_IMAGE_REQUEST_TIMEOUT_SECONDS",
               "TASK_QUEUE_CONCURRENCY", "VISUAL_REVIEW_REQUIRED", "PRESENTATION_REVIEW_REQUIRED"]
    for service in ["api", "agent"]:
        try:
            raw = json.loads(command(["docker", "inspect", PREFIX + "-" + service]))[0]
            env = dict(value.split("=", 1) for value in raw["Config"].get("Env", []) if "=" in value)
            print(json.dumps({"service": service, "image": raw["Image"],
                              "running": raw["State"]["Running"],
                              "settings": {key: env[key] for key in allowed if key in env}}))
        except (RuntimeError, ValueError, KeyError, IndexError, subprocess.TimeoutExpired):
            print(json.dumps({"service": service, "status": "inspect_failed"}))

    emit_query("designer_turns", "ai_designer_turns", f"""
      SELECT jsonb_build_object('turn',left(md5(t.id::text),12),'created',t.created_at,
       'started',t.started_at,'finished',t.finished_at,'state',t.state,'failure_code',t.failure_code,
       'queue_seconds',extract(epoch from t.started_at-t.created_at),
       'dialogue_seconds',extract(epoch from t.finished_at-t.started_at),
       'has_generation',exists(select 1 from ai_designer_generations g where g.id=t.id),
       'result_contains_review_keyword',coalesce(t.result::text ~* 'logo|商标|名人|celebrity',false))
      FROM ai_designer_turns t WHERE {window('t.created_at')} ORDER BY t.created_at LIMIT 100;
    """)
    emit_query("app_jobs", "ai_generation_jobs", f"""
      SELECT jsonb_build_object('generation',left(md5(j.id::text),12),'kind',j.kind,
       'created',j.created_at,'started',j.started_at,'completed',j.completed_at,'updated',j.updated_at,
       'state',j.status,'error_code',j.error_code,'attempt_count',j.attempt_count,
       'provider_invoked',j.provider_invoked,'has_image',j.image_url IS NOT NULL,
       'queue_seconds',extract(epoch from j.started_at-j.created_at),
       'execution_seconds',extract(epoch from j.completed_at-j.started_at))
      FROM ai_generation_jobs j WHERE {window('j.created_at')} ORDER BY j.created_at LIMIT 100;
    """)
    for table in ["ai_agent_app_tasks", "ai_agent_submissions", "ai_display_agent_submissions"]:
        emit_query(table, table, f"""
          SELECT jsonb_build_object('generation',left(md5(j.id::text),12),
           'agent',to_jsonb(s)->>'agent','state',to_jsonb(s)->>'state',
           'reason',to_jsonb(s)->>'reason','task',left(md5(to_jsonb(s)->>'task_id'),12))
          FROM {table} s JOIN ai_generation_jobs j ON j.id=s.generation_id
          WHERE {window('j.created_at')} ORDER BY j.created_at LIMIT 100;
        """)
    emit_query("runtime_tasks", "agent_runtime_tasks", f"""
      SELECT jsonb_build_object('task',left(md5(id::text),12),'state',status,
       'created',snapshot->>'created_at','updated',snapshot->>'updated_at','error_type',snapshot->>'error',
       'creative_ref_count',jsonb_array_length(coalesce(snapshot#>'{{context,input,creative,images}}','[]')),
       'image_ref_count',jsonb_array_length(coalesce(snapshot#>'{{context,input,image,reference_images}}','[]')),
       'auto_refine_count',snapshot#>'{{result,image_agent,auto_refine_count}}',
       'visual_passed',snapshot#>'{{result,image_agent,visual_review,passed}}')
      FROM agent_runtime_tasks WHERE {window("(snapshot->>'created_at')::timestamptz")}
      ORDER BY snapshot->>'created_at' LIMIT 100;
    """)
    emit_query("runtime_stages", "agent_runtime_task_traces", f"""
      SELECT jsonb_build_object('task',left(md5(t.id::text),12),'sequence',e.sequence,
       'at',e.event->>'occurred_at','event',e.event->>'event_type','agent',e.event->>'agent',
       'stage',e.event#>>'{{data,stage}}','failure_code',e.event#>>'{{data,failure_code}}',
       'error_type',e.event#>>'{{data,error_type}}','model_error_code',e.event#>>'{{data,model_error_code}}')
      FROM agent_runtime_task_traces e JOIN agent_runtime_tasks t ON t.id=e.task_id
      WHERE {window("(t.snapshot->>'created_at')::timestamptz")}
      ORDER BY t.snapshot->>'created_at',e.sequence LIMIT 300;
    """)
    emit_query("model_calls", "agent_model_invocations", f"""
      SELECT jsonb_build_object('task',left(md5(task_id::text),12),'capability',capability,
       'started',started_at,'completed',completed_at,'receipt_present',receipt IS NOT NULL,
       'seconds',extract(epoch from completed_at-started_at),
       'provider',receipt->>'provider','model',receipt->>'model')
      FROM agent_model_invocations WHERE {window('started_at')} ORDER BY started_at LIMIT 200;
    """)


if __name__ == "__main__":
    main()
