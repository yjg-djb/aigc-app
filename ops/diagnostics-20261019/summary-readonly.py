"""Read-only one-screen summary: switch state, last creations' error codes, engine failure log lines, model-image reads.

Prints statuses, codes and timings only; no prompt, image, URL token or key. No write, restart or paid call.
"""
import json, os, re, socket, subprocess
from pathlib import Path

ID = "34bcd68236c945dcaa6c181b1d505867"
DB = "ido_mobile_candidate_" + ID
PREFIX = "ido-mobile-candidate-v1-" + ID + "-"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def run(args, data=None):
    r = subprocess.run(args, input=data, capture_output=True, timeout=60, env=ENV)
    return (r.stdout + r.stderr).decode("utf-8", "replace")


def sql(statement):
    out = run(["/usr/bin/docker", "exec", "-i", PREFIX + "app-db", "psql", "-X", "-qAt", "-U", "postgres", "-d", DB, "-v", "ON_ERROR_STOP=1"],
              ("BEGIN READ ONLY; SET LOCAL statement_timeout='15s'; " + statement + "; ROLLBACK;").encode()).strip()
    try: return json.loads(out.splitlines()[-1])
    except (ValueError, IndexError): return "sql: " + out[-120:]


folder = Path("/var/lib/ido-ai-deployment-" + ID) / "photos-fix-switch-20261018-v1"
records = sorted(p.stem for p in folder.glob("*.json")) if folder.is_dir() else []
print("1 切换:", "complete" if "complete" in records else "NOT complete", "| 失败记录:", [r for r in records if r in ("failure", "recovered-old", "recovery-required")] or "无")
for role in ("api", "agent"):
    image, _, running = run(["/usr/bin/docker", "inspect", "--type", "container", "--format", "{{.Image}} {{.State.Running}}", PREFIX + role]).strip().partition(" ")
    print("  " + role + ":", image[7:19], "running=" + running)
rows = sql("""SELECT coalesce(json_agg(row_to_json(g)),'[]'::json) FROM (SELECT to_char(j.created_at AT TIME ZONE 'Asia/Shanghai','MM-DD HH24:MI') t, j.status s, j.error_code e,
  j.input #>> '{creative_agent,image,composition,zone,option}' z, j.input #>> '{creative_agent,image,composition,process}' p, f.reason r
  FROM ai_designer_generations d JOIN ai_generation_jobs j ON j.id=d.id LEFT JOIN ai_agent_app_failures f ON f.generation_id=j.id
  WHERE j.created_at > now()-interval '36 hours' ORDER BY j.created_at DESC LIMIT 5) g""")
print("2 最近创作（北京时间 | 状态 | 错误码 | 位置 | 工艺 | 失败原因）:")
for row in rows if isinstance(rows, list) else [rows]:
    print("  ", " | ".join(str(row.get(k)) for k in ("t", "s", "e", "z", "p", "r")) if isinstance(row, dict) else row)
agent_log = run(["/usr/bin/docker", "logs", "--since", "36h", PREFIX + "agent"]).splitlines()
hits = [re.sub(r"[A-Za-z0-9+/=_-]{60,}", "…", l)[:150] for l in agent_log if re.search(r"composition (failed|artwork_as_panel)", l)]
print("3 引擎合成失败日志（最近 3 条，共", len(hits), "条）:")
for line in hits[-3:]: print("  ", line)
api_log = run(["/usr/bin/docker", "logs", "--since", "36h", PREFIX + "api"]).splitlines()
counts, last = {}, []
for line in api_log:
    if "http_request_completed" not in line or "/api/ai/system-models" not in line: continue
    try: v = json.loads(line[line.index("{"):])
    except ValueError: continue
    kind = ("图片" if str(v.get("path", "")).endswith("/content") else "列表") + ":" + str(v.get("statusCode"))
    counts[kind] = counts.get(kind, 0) + 1
    if kind.startswith("图片"): last.append(f"{str(v.get('timestamp',''))[11:19]} {v.get('statusCode')} {v.get('durationMs')}ms")
print("4 模特图片请求（按类型:状态码计数）:", counts or "没有记录")
print("   最近 5 次图片请求（UTC 时间 状态 耗时）:", last[-5:] or "无")
codes = {}
for line in api_log:
    m = re.search(r'"code":"(AI_[A-Z_]+)"', line)
    if m: codes[m.group(1)] = codes.get(m.group(1), 0) + 1
print("5 API 日志里的 AI 错误码计数:", codes or "无")
