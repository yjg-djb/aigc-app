"""One targeted write: fail the engine task cut off by the 2026-10-19 16:27 outage (57b9702e), exactly as the
fixed engine (commit 523a4d6c4) does at queue startup. Then watch, read-only, the App API settle it.

Refuses, changing nothing, unless: exactly one engine task is running; it is 57b9702e…; its last update predates
the running engine container's start (so no process works on it); and it is bound to the processing generation
e7269c8b…. The write is one transaction through the engine table's own guard (running -> failed, version + 1) plus
its trace event. It never re-runs the task and never calls a model. The App API then records the failure under
the release_undelivered_v1 policy (generation failed, the reserved credit released).
"""
import json, os, socket, subprocess, time

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
TASK, GENERATION = "57b9702e", "e7269c8b"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
WRITE = """SET lock_timeout='3s'; SET statement_timeout='15s';
DO $$
DECLARE t agent_runtime_tasks%ROWTYPE; n int; seq bigint; ts text;
BEGIN
  SELECT count(*) INTO n FROM agent_runtime_tasks WHERE status='running';
  IF n <> 1 THEN RAISE EXCEPTION 'STOP_RUNNING_COUNT_%', n; END IF;
  SELECT * INTO t FROM agent_runtime_tasks WHERE status='running' AND id::text LIKE '@TASK@%' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'STOP_TASK_NOT_FOUND'; END IF;
  IF (t.snapshot->>'updated_at')::timestamptz >= timestamptz '@STARTED@' THEN RAISE EXCEPTION 'STOP_TASK_NEWER_THAN_ENGINE'; END IF;
  IF (SELECT count(*) FROM ai_agent_submissions s JOIN ai_generation_jobs j ON j.id=s.generation_id
      WHERE s.task_id=t.id AND s.state='bound' AND j.status='processing' AND j.id::text LIKE '@GENERATION@%') <> 1
  THEN RAISE EXCEPTION 'STOP_BINDING_CHANGED'; END IF;
  ts := to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"');
  UPDATE agent_runtime_tasks SET status='failed', task_version=t.task_version+1,
    snapshot=t.snapshot || jsonb_build_object('status','failed','error','TaskInterruptedByRestart','updated_at',ts,'task_version',t.task_version+1)
    WHERE id=t.id AND status='running' AND task_version=t.task_version;
  IF NOT FOUND THEN RAISE EXCEPTION 'STOP_TASK_CHANGED'; END IF;
  UPDATE agent_runtime_tasks SET trace_sequence=trace_sequence+1 WHERE id=t.id RETURNING trace_sequence INTO seq;
  INSERT INTO agent_runtime_task_traces(task_id, sequence, event) VALUES (t.id, seq, jsonb_build_object('sequence',seq,
    'event_type','workflow_failed','status','failed','node',NULL,'agent',NULL,
    'data',jsonb_build_object('error_type','TaskInterruptedByRestart'),'occurred_at',ts));
  RAISE NOTICE 'IDO_TASK_INTERRUPTED version=%', t.task_version+1;
END $$;"""
WATCH = """SELECT json_build_object('job',(SELECT status||'/'||coalesce(error_code,'') FROM ai_generation_jobs WHERE id::text LIKE '@GENERATION@%'),
  'credit',(SELECT status FROM ai_credit_reservations WHERE generation_id::text LIKE '@GENERATION@%' AND attempt_count=1),
  'engine',(SELECT status FROM agent_runtime_tasks WHERE id::text LIKE '@TASK@%'),
  'jobsActive',(SELECT count(*) FROM ai_generation_jobs WHERE status IN('queued','processing','cancel_requested')),
  'engineActive',(SELECT count(*) FROM agent_runtime_tasks WHERE status IN('queued','running')))"""


def fill(sql, started=""):
    return sql.replace("@TASK@", TASK).replace("@GENERATION@", GENERATION).replace("@STARTED@", started)


def psql(statement, read_only=True):
    body = ("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;") if read_only else statement
    r = subprocess.run(["docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
                       input=body.encode(), capture_output=True, timeout=60, env=ENV)
    return r.returncode, r.stdout.decode("utf-8", "replace").strip(), r.stderr.decode("utf-8", "replace").strip()


def main():
    if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
    started = subprocess.run(["docker", "inspect", "--type", "container", "--format", "{{.State.StartedAt}} {{.State.Running}}", PREFIX + "agent"],
                             capture_output=True, timeout=30, env=ENV).stdout.decode().split()
    if len(started) != 2 or started[1] != "true": raise SystemExit("STOP: engine container not running")
    agent_started = started[0][:26] + "Z" if "." in started[0] else started[0]
    print("1 引擎容器启动于（UTC）:", agent_started[:19])
    code, _, err = psql(fill(WRITE, agent_started), read_only=False)
    notice = [l for l in err.splitlines() if "IDO_TASK_INTERRUPTED" in l or "STOP_" in l]
    done = code == 0 and bool(notice) and "IDO_TASK_INTERRUPTED" in notice[0]
    print("2 标记中断:", "完成 " + notice[0].split("IDO_TASK_INTERRUPTED", 1)[1].strip() if done
          else "未修改（" + (notice[0][-60:] if notice else err[-120:]) + "）")
    if not done: raise SystemExit(1)
    state = {}
    for _ in range(36):  # Up to 3 minutes for the App API's next observation and settlement.
        time.sleep(5)
        _, out, _ = psql(fill(WATCH))
        try: state = json.loads(out.splitlines()[-1])
        except (ValueError, IndexError): continue
        if str(state.get("job", "")).startswith("failed"): break
    print("3 服务端结算:", json.dumps(state, ensure_ascii=False))
    settled = (str(state.get("job", "")).startswith("failed") and state.get("credit") == "released"
               and state.get("jobsActive") == 0 and state.get("engineActive") == 0)
    print("4 结论:", "已结束并退回积分，可以重新切换" if settled else "尚未结算完，请截图发给 Claude")


if __name__ == "__main__":
    main()
