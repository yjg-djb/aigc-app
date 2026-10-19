"""Print the 16:27 runner failure's closed-enum fields, then start the stopped candidate service once (no wait).

The runner result holds only enum codes (no child logs, prompts or credentials). Starting uses the unit the
creation-review-3 switch selected; it changes no file, image or database row. Refuses unless the unit is failed
and no candidate container exists.
"""
import json, os, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
MAIN = "ido-mobile-candidate-v1.service"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")


def run(*args):
    r = subprocess.run(list(args), capture_output=True, timeout=60, env=ENV)
    return r.returncode, r.stdout.decode("utf-8", "replace")


_, journal = run("journalctl", "-u", MAIN, "--since", "2026-10-19 16:20:00", "--until", "2026-10-19 16:30:00", "-o", "cat", "--no-pager")
for line in journal.splitlines():
    if '"runner-failed"' in line:
        value = json.loads(line[line.index("{"):])
        print("1 16:27 失败详情:", json.dumps({k: value.get(k) for k in ("errors", "diagnostic", "stopConfirmed", "readyWasAnnounced", "stopRequested")}, ensure_ascii=False))
_, state = run("systemctl", "show", MAIN, "--property=ActiveState")
_, containers = run("docker", "ps", "-aq", "--filter", "label=io.ido.mobile-candidate-deployment=" + ID)
if state.strip() != "ActiveState=failed" or containers.strip():
    raise SystemExit("STOP: 服务不是已停止状态或仍有候选容器，未启动。请截图发给 Claude。")
code, _ = run("systemctl", "reset-failed", MAIN)
code2, _ = run("systemctl", "start", "--no-block", MAIN)
print("2 启动请求:", "已发出（约 3-5 分钟完成启动）" if code == 0 and code2 == 0 else f"失败 reset={code} start={code2}")
