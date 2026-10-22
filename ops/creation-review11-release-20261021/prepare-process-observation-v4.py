"""Export a committed, self-contained read-only process observation; no network/server access."""

import argparse
import ast
import base64
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
BASE_COMMIT = "536b0369d4d9a547fa07b6100682136fcbbfd153"
BASE_PATH = (
    "deliverables/creation-review11-release-20261021-database-observation-v2/"
    "creation-review11-database-observation-v2.py"
)
BASE_SHA = "09e65ccf5da0494da6fd800d0734ffefda665594ce2ccb4827eabd8c1739062c"
COMPONENT = "85e36d1808d62fa237be3b9f0789edabe7748bf1"
OLD = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
NEW = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
FILENAME = "creation-review11-process-observation-v4.py"
ENTRY = "process-observation-entry-v4.py"
# Package keys stay stable; source paths explicitly identify revised modules.
TOOL_SOURCES = {
    "process-snapshot-query.py": "process-snapshot-query.py",
    "process-database-observation.py": "process-database-observation.py",
    "process-worker-transport.py": "process-worker-transport.py",
    "process-scan-worker.py": "process-scan-worker-v4.py",
    "process-zone-worker.mjs": "process-zone-worker.mjs",
    "compatibility-process-scan.py": "compatibility-process-scan.py",
    "compatibility-composition-paths.py": "compatibility-composition-paths-v2.py",
    "binding-order-observation.py": "binding-order-observation.py",
}
OWN = (ENTRY, *TOOL_SOURCES.values())
WORKER_TOOLS = frozenset(("process-scan-worker.py", "process-zone-worker.mjs"))
COMPONENTS = (
    "compatibility-zone-paths.py",
    "compatibility-composition-paths.py",
    "compatibility-process-scan.py",
    "rollback-composition-compatibility.py",
)


def require(ok, code):
    if ok is not True:
        raise ValueError("REVIEW11_PROCESS_EXPORT_" + code)


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()


def blob(commit, path):
    require(re.fullmatch("[a-f0-9]{40}", commit) is not None, "COMMIT")
    return subprocess.check_output(["git", "show", commit + ":" + path], cwd=ROOT)


def seal(raw, pack):
    text = raw.decode()
    pattern = re.compile(r"^PACK = None(?=\r?$)", re.MULTILINE)
    require(len(pattern.findall(text)) == 1, "ENTRY_MARKER")
    text = pattern.sub(lambda _: "PACK = " + repr(pack), text, count=1)
    tree = ast.parse(text)
    assignments = [
        ast.literal_eval(n.value)
        for n in tree.body
        if isinstance(n, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "PACK" for t in n.targets)
    ]
    require(assignments == [pack], "ENTRY_VALUE")
    compile(text, "sealed-process-observation", "exec")
    return text.encode()


def worker_pins(raw, files):
    """Refuse a mixed projector/worker revision before producing an upload."""
    tree = ast.parse(raw)
    values = [
        ast.literal_eval(node.value)
        for node in tree.body
        if isinstance(node, ast.Assign)
        and any(isinstance(target, ast.Name) and target.id == "COMPONENT_PINS" for target in node.targets)
    ]
    expected = {name: (files[name]["bytes"], files[name]["sha256"]) for name in COMPONENTS}
    require(values == [expected], "WORKER_COMPONENT_PINS")


def assemble(tool, reader=blob):
    require(re.fullmatch("[a-f0-9]{40}", tool) is not None, "COMMIT")
    own = {name: reader(tool, HERE + name) for name in OWN}
    files, worker_paths = {}, {}

    def add(key, commit, path, worker_path=None):
        raw = reader(commit, path)
        require(0 < len(raw) < 200000 and key not in files, "SOURCE_SIZE_OR_DUPLICATE")
        files[key] = {
            **pin(raw),
            "data": base64.b64encode(raw).decode(),
            "source": commit + ":" + path,
        }
        if worker_path:
            worker_paths[worker_path] = key
        return raw

    base = add("base-v2.py", BASE_COMMIT, BASE_PATH)
    require(len(base) == 75683 and pin(base)["sha256"] == BASE_SHA, "BASE")
    add("release-database-gates.py", COMPONENT, HERE + "release-database-gates.py")
    for key, name in TOOL_SOURCES.items():
        if key in COMPONENTS:
            continue
        worker = "/proof/" + key if key in WORKER_TOOLS else None
        require(add(key, tool, HERE + name, worker) == own[name], "SOURCE_STABLE")
    add(
        "rollback-zone-compatibility.mjs",
        COMPONENT,
        HERE + "rollback-zone-compatibility.mjs",
        "/proof/rollback-zone-compatibility.mjs",
    )
    for name in COMPONENTS:
        source = tool if name in TOOL_SOURCES else COMPONENT
        path = TOOL_SOURCES.get(name, name)
        raw = add(name, source, HERE + path, "/proof/process-components/" + name)
        if source == tool:
            require(raw == own[path], "SOURCE_STABLE")
    for commit in (OLD, NEW):
        for path in (
            "app/composition/zones.py",
            "app/composition/render.py",
            "app/schemas/composition.py",
        ):
            key = commit + "/" + path
            add(key, commit, "ido-ai-engine/backend/" + path, "/proof/composition-fixtures/" + key)
    require(len(files) == 19 and len(worker_paths) == 13, "SOURCE_SCOPE")
    worker_pins(own[TOOL_SOURCES["process-scan-worker.py"]], files)
    pack = {
        "format": "ido-review11-process-package-v2",
        "toolCommit": tool,
        "files": files,
        "workerPaths": worker_paths,
    }
    script = seal(own[ENTRY], pack)
    manifest = {
        "format": "ido-review11-process-delivery-v2",
        "toolCommit": tool,
        "sourceCommit": NEW,
        "script": {"filename": FILENAME, **pin(script)},
        "sources": {
            key: {k: v for k, v in value.items() if k != "data"} for key, value in files.items()
        },
        "scope": "review11-added-process-execution-contract-v1",
        "databaseBindingFormat": "ido-review11-validated-mount-order-v1",
        "referenceIntegrityVerified": False,
        "rolloutReady": False,
        "serverExecuted": False,
        "databaseWrites": 0,
        "paidCalls": 0,
        "mobileBuilds": 0,
    }
    return script, manifest, pack


def command(script):
    return (
        "# 在服务器 ido-staging-app-01 的 Bash 终端完整粘贴执行。\n"
        "sudo -n /usr/bin/python3 -I -B - <<'IDO_REVIEW11_PROCESS_CHECK_V4'\n"
        "import hashlib,os,stat\n"
        f"path='/home/ecs-user/{FILENAME}'\n"
        "fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)\n"
        "with os.fdopen(fd,'rb') as stream:\n"
        "    info=os.fstat(stream.fileno())\n"
        "    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 "
        f"or info.st_size!={len(script)}:\n"
        "        raise SystemExit('PROCESS_CHECK_UPLOAD_FILE')\n"
        f"    raw=stream.read({len(script) + 1})\n"
        f"if hashlib.sha256(raw).hexdigest()!='{pin(script)['sha256']}':\n"
        "    raise SystemExit('PROCESS_CHECK_UPLOAD_CHANGED')\n"
        "exec(compile(raw,'sealed-process-check','exec'),{'__name__':'__main__'})\n"
        "IDO_REVIEW11_PROCESS_CHECK_V4\n"
    ).encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool_commit")
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    require(
        blob(args.tool_commit, HERE + Path(__file__).name) == Path(__file__).read_bytes(),
        "NOT_COMMITTED",
    )
    require(not args.output.exists(), "OUTPUT_EXISTS")
    script, manifest, _ = assemble(args.tool_commit)
    cmd = command(script)
    manifest["command"] = {"filename": "01检查现有设计.txt", **pin(cmd)}
    args.output.mkdir(parents=True)
    (args.output / FILENAME).write_bytes(script)
    (args.output / "01检查现有设计.txt").write_bytes(cmd)
    (args.output / "manifest.json").write_bytes(canonical(manifest) + b"\n")
    (args.output / ".gitattributes").write_bytes(b"* -text\n")
    (args.output / "README.md").write_text(
        "# 第11轮：检查现有设计是否支持退回旧版\n\n"
        "把本目录唯一的 .py 文件上传到服务器 /home/ecs-user，"
        "再在服务器 Bash 完整执行 01检查现有设计.txt。只需上传这一个文件。\n\n"
        "检查会读取一次数据库快照，并创建三个短时、断网的检查容器，完成后删除本次容器。"
        "原始设计仅在内存和容器管道中流转；终端只显示计数与结论。"
        "不改数据库、不替换服务、不取消订单、不调用模型、不构建手机安装包。\n\n"
        "本版识别源码中已有的三种历史设计快照格式，不补填缺失字段。"
        "识别后仍逐条检查实际构图；资料引用完整性不在本次验证范围。"
        "挂载列表仅统一顺序后比较，实际配置变化仍会阻止检查。\n\n"
        "通过只说明该时刻现有数据没有发现本轮新增工艺造成的旧版读取问题。"
        "尚不代表可以上线：正式切换还需停止写入、备份恢复演练及维护任务交接。\n",
        encoding="utf-8",
        newline="\n",
    )
    print(json.dumps({"output": str(args.output), "script": pin(script), "rolloutReady": False}))


if __name__ == "__main__":
    main()
