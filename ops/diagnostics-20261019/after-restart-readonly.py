"""Read-only, one screen: did the restarted stack come up, and what did the AI worker do around 16:27?

Prints unit state, container states, the public health result, the last designer turns/generation intents
(state, code, timings only) and AI worker failure codes from the API log. No prompt, reply, image, URL or key.
"""
import json, os, re, socket, subprocess, urllib.request

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
MAIN = "ido-mobile-candidate-v1.service"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def run(args, data=None):
    r = subprocess.run(args, input=data, capture_output=True, timeout=60, env=ENV)
    return (r.stdout + r.stderr).decode("utf-8", "replace")


def sql(statement):
    out = run(["docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
              ("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode()).strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return ["sql: " + out[-120:]]


fields = dict(l.split("=", 1) for l in run(["systemctl", "show", MAIN, "--property=ActiveState,SubState,Result,ActiveEnterTimestamp"]).strip().splitlines() if "=" in l)
print("1 服务:", fields)
print("2 容器:", [l.replace(PREFIX, "") for l in run(["docker", "ps", "-a", "--filter", "label=io.ido.mobile-candidate-deployment=" + ID,
                                                     "--format", "{{.Names}} {{.Status}}"]).strip().splitlines()] or "无")
try:
    with urllib.request.urlopen("https://staging.fcztcx.com/mobile-candidate/app-api/api/health/ready", timeout=10) as response:
        body = json.loads(response.read(65536))
        print("3 就绪检查:", response.status, body.get("status"), "| AI 工作:", json.dumps({k: (body.get("agentApp") or {}).get(k) for k in ("status", "worker")}, ensure_ascii=False)[:150])
except urllib.error.HTTPError as error:
    print("3 就绪检查:", error.code, error.read(300).decode("utf-8", "replace")[:200])
except Exception as error:
    print("3 就绪检查: 连接失败", type(error).__name__)
turns = sql("""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai','HH24:MI:SS') c, state s, failure_code f,
  round(extract(epoch FROM started_at-created_at))::int wait_s, round(extract(epoch FROM finished_at-started_at))::int run_s
  FROM ai_designer_turns WHERE created_at > now()-interval '3 hours' ORDER BY created_at DESC LIMIT 5) t""")
print("4 AI 设计师对话（创建时间 | 状态 | 失败码 | 排队秒 | 用时秒）:")
for row in turns: print("  ", " | ".join(str(row.get(k)) for k in ("c", "s", "f", "wait_s", "run_s")) if isinstance(row, dict) else row)
intents = sql("""SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM (SELECT to_char(created_at AT TIME ZONE 'Asia/Shanghai','HH24:MI:SS') c,
  to_char(updated_at AT TIME ZONE 'Asia/Shanghai','HH24:MI:SS') u, state s, failure_code f, task_id IS NOT NULL task
  FROM designer_generation.intents WHERE created_at > now()-interval '3 hours' ORDER BY created_at DESC LIMIT 5) t""")
print("5 生成意图（创建 | 更新 | 状态 | 失败码 | 已建任务）:")
for row in intents: print("  ", " | ".join(str(row.get(k)) for k in ("c", "u", "s", "f", "task")) if isinstance(row, dict) else row)
log = run(["docker", "logs", "--since", "15m", PREFIX + "api"]).splitlines()
failed = [l for l in log if "agent_app_host_pass_failed" in l]
codes = {}
for line in failed:
    for code in set(re.findall(r'"code":"([A-Za-z0-9_]{2,60})"', line)): codes[code] = codes.get(code, 0) + 1
print("6 重启后 AI 工作轮失败:", len(failed), "次 | 错误码:", codes or "无")
if failed: print("   最近一条（截断）:", re.sub(r"[A-Za-z0-9+/=_-]{48,}", "…", failed[-1])[:230])
