"""Export committed, fixed-query database observation code; never contacts a server."""

import argparse
import ast
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = "ops/creation-review11-release-20261021/"
SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
OBSERVED = "84ab86e5f49fe2dac0b9da4f1b8d918c23ae7316"
OBSERVED_SHA = "0854d1909195a959e57c7fcfbe0387c03062ed45163a57398f41bcb8802e0493"
FILENAME = "creation-review11-database-observation-v2.py"
OWN = (
    "prepare-database-observation.py",
    "database-observation.py",
    "database-observation-inputs.json",
    "database-activity.sql",
    "database-ledger-evidence.json",
)


def require(ok, code):
    if ok is not True:
        raise ValueError(code)


def canonical(value):
    return json.dumps(
        value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode("utf-8")


def pin(raw):
    return {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}


def blob(commit, path):
    require(re.fullmatch("[a-f0-9]{40}", commit) is not None, "DB_EXPORT_COMMIT")
    return subprocess.check_output(["git", "show", commit + ":" + path], cwd=ROOT)


def sealed(raw, expected):
    pattern = re.compile(r"^EXPECTED = None(?=\r?$)", re.MULTILINE)
    text = raw.decode("utf-8")
    require(len(pattern.findall(text)) == 1, "DB_EXPORT_SEAL_MARKER")
    text = pattern.sub(lambda _match: "EXPECTED = " + repr(expected), text, count=1)
    tree = ast.parse(text)
    values = [
        ast.literal_eval(node.value)
        for node in tree.body
        if isinstance(node, ast.Assign)
        and any(isinstance(t, ast.Name) and t.id == "EXPECTED" for t in node.targets)
    ]
    require(values == [expected], "DB_EXPORT_SEAL_VALUE")
    compile(text, "sealed-review11-database-observation", "exec")
    return text.encode("utf-8")


def command(raw):
    return (
        "# 上传同目录 .py 文件至 /home/ecs-user 后，在服务器 Bash 完整执行。\n"
        "sudo -n /usr/bin/python3 -I -B - <<'IDO_REVIEW11_DATABASE_OBSERVATION'\n"
        "import hashlib,os,stat\n"
        f"path='/home/ecs-user/{FILENAME}'\n"
        "fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK|os.O_CLOEXEC)\n"
        "with os.fdopen(fd,'rb') as stream:\n"
        "    info=os.fstat(stream.fileno())\n"
        "    if not stat.S_ISREG(info.st_mode) or info.st_nlink!=1 "
        f"or info.st_size!={len(raw)}:\n"
        "        raise SystemExit('DB_OBSERVATION_UPLOAD_FILE')\n"
        f"    raw=stream.read({len(raw) + 1})\n"
        f"if hashlib.sha256(raw).hexdigest()!='{pin(raw)['sha256']}':\n"
        "    raise SystemExit('DB_OBSERVATION_UPLOAD_CHANGED')\n"
        "exec(compile(raw,'sealed-review11-database-observation','exec'),"
        "{'__name__':'__main__'})\n"
        "IDO_REVIEW11_DATABASE_OBSERVATION\n"
    ).encode()


def assemble(tool, reader=blob):
    own = {name: reader(tool, HERE + name) for name in OWN}
    require(
        own["prepare-database-observation.py"] == Path(__file__).read_bytes(),
        "DB_EXPORT_PREPARER_NOT_COMMITTED",
    )
    observation = reader(OBSERVED, HERE + "observed-runtime-preview.json")
    require(pin(observation)["sha256"] == OBSERVED_SHA, "DB_EXPORT_PREVIEW_CHANGED")
    expected = json.loads(own["database-observation-inputs.json"])
    ledger = json.loads(own["database-ledger-evidence.json"])
    require(expected["sourceCommit"] == SOURCE, "DB_EXPORT_SOURCE")
    require(expected["activitySql"].encode() == own["database-activity.sql"], "DB_EXPORT_SQL")
    require(expected["ledger"] == ledger["ledger"], "DB_EXPORT_LEDGER")
    for path, expected_pin in expected["sourcePins"].items():
        require(pin(reader(SOURCE, path)) == expected_pin, "DB_EXPORT_SOURCE_CHANGED")
    candidate = sealed(own["database-observation.py"], expected)
    namespace = {"__name__": "validate_sealed_database_observation"}
    exec(compile(candidate, "sealed-database-observation", "exec"), namespace)
    require(namespace["inputs"](namespace["EXPECTED"]) == expected, "DB_EXPORT_INPUTS")
    query = namespace["sql_for"](namespace["EXPECTED"])
    files = {FILENAME: candidate, "01只读核对数据库.txt": command(candidate)}
    report = {
        "format": "ido-review11-database-observation-delivery-v1",
        "toolCommit": tool,
        "sourceCommit": SOURCE,
        "priorPreviewObservationCommit": OBSERVED,
        "priorPreviewObservationSha256": OBSERVED_SHA,
        "inputSha256": pin(own["database-observation-inputs.json"])["sha256"],
        "inputCanonicalSha256": pin(canonical(expected))["sha256"],
        "query": pin(query),
        "tools": {name: pin(raw) for name, raw in own.items()},
        "files": {name: pin(raw) for name, raw in files.items()},
        "scope": "bound database identity, complete ledger, four-table catalog and task counts",
        "serverExecuted": False,
        "databaseWrites": 0,
        "servicesChanged": False,
        "paidCalls": 0,
        "mobileBuilds": 0,
        "writerStabilityVerified": False,
        "rollbackCompatibilityVerified": False,
        "formalPreflightPassed": False,
        "rolloutReady": False,
    }
    files["database-observation-handoff.json"] = canonical(report) + b"\n"
    return files, report


def export(tool, destination):
    require(re.fullmatch("[a-f0-9]{40}", tool) is not None, "DB_EXPORT_COMMIT")
    files, report = assemble(tool)
    destination = Path(destination).absolute()
    require(
        not destination.exists() and not destination.is_symlink(), "DB_EXPORT_DESTINATION_EXISTS"
    )
    require(all(p.is_dir() and not p.is_symlink() for p in destination.parents), "DB_EXPORT_PARENT")
    destination.mkdir()
    for name, raw in files.items():
        with (destination / name).open("xb") as stream:
            stream.write(raw)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool_commit")
    parser.add_argument("destination")
    arguments = parser.parse_args()
    print(json.dumps(export(arguments.tool_commit, arguments.destination), ensure_ascii=True))
