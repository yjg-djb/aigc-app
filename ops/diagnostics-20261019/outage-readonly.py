"""Read-only, one screen: why the candidate stack stopped after 2026-10-19 16:20 (Asia/Shanghai).

Prints systemd states, the runner's own closed-enum result lines, systemd restart messages, kernel OOM kills,
remaining candidate containers and host memory. No prompt, image, URL, key or credential. No write or restart.
"""
import datetime, json, os, re, socket, subprocess

ID = "34bcd68236c945dcaa6c181b1d505867"
MAIN, RECOVERY = "ido-mobile-candidate-v1.service", "ido-mobile-candidate-v1-recovery.service"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
if os.geteuid() != 0 or socket.gethostname().split(".")[0] != "ido-staging-app-01": raise SystemExit("STOP: wrong host")
SINCE = "@" + str(int(datetime.datetime(2026, 10, 19, 8, 0, tzinfo=datetime.timezone.utc).timestamp()))  # 16:00 Beijing


def run(args):
    r = subprocess.run(args, capture_output=True, timeout=60, env=ENV)
    return r.stdout.decode("utf-8", "replace")


def clean(line, width=170):
    line = re.sub(r"[A-Za-z0-9+/=_-]{48,}", "…", line)
    return line[:width]


props = "ActiveState,SubState,Result,NRestarts,ExecMainStatus,ActiveEnterTimestamp,InactiveEnterTimestamp"
for unit in (MAIN, RECOVERY):
    fields = dict(l.split("=", 1) for l in run(["systemctl", "show", unit, "--property=" + props]).strip().splitlines() if "=" in l)
    print("1", unit.replace("ido-mobile-candidate-v1", "cand"), " ".join(f"{k}={fields.get(k, '')}" for k in props.split(",")[:5]),
          "| up:", fields.get("ActiveEnterTimestamp", "")[4:24], "| down:", fields.get("InactiveEnterTimestamp", "")[4:24])
journal = run(["journalctl", "-u", MAIN, "-u", RECOVERY, "--since", SINCE, "-o", "short-iso", "--no-pager"]).splitlines()
keep = re.compile(r'"status"|Started|Stopped|Failed|failed|Scheduled restart|too quickly|Watchdog|watchdog|timed out|Deactivated|Consumed')
hits = [clean(l) for l in journal if keep.search(l)]
print("2 服务日志（共", len(hits), "条，显示最近 14 条）:")
for line in hits[-14:]: print("  ", line)
kernel = [clean(l, 150) for l in run(["journalctl", "-k", "--since", SINCE, "-o", "short-iso", "--no-pager"]).splitlines()
          if re.search(r"out of memory|oom-kill|Killed process|oom_reaper", l, re.I)]
print("3 内核内存不足记录:", len(kernel), "条")
for line in kernel[-3:]: print("  ", line)
containers = run(["docker", "ps", "-a", "--filter", "label=io.ido.mobile-candidate-deployment=" + ID, "--format", "{{.Names}} {{.Status}}"]).strip().splitlines()
print("4 候选容器:", [c.replace("ido-mobile-candidate-v1-" + ID + "-", "") for c in containers] or "无（已全部停止并移除）")
mem = [l for l in run(["free", "-m"]).splitlines() if l.startswith("Mem:")]
print("5 主机内存(MB 总/已用/可用):", " ".join(mem[0].split()[1:3] + mem[0].split()[-1:]) if mem else "?", "| 运行时间:", run(["uptime", "-p"]).strip())
boots = run(["journalctl", "--list-boots", "--no-pager"]).strip().splitlines()
print("6 最近一次开机:", clean(boots[-1], 120) if boots else "?")
