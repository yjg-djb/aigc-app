"""Capture only the local test database names, then restore its original stopped container."""
import importlib.util
import json
from pathlib import Path

stage = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("phase31_checks", stage / "run-node-checks.py")
if spec is None or spec.loader is None:
    raise RuntimeError("Missing approved verification runner")
checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checks)
container = "ido-designer-flow-20260924"
try:
    result = checks.run("pg-databases-after", ["docker", "exec", container, "psql", "-U", "agent_app_test", "-d", "agent_app", "-Atc",
        "select datname from pg_database where not datistemplate and datname <> 'postgres' order by datname"])
    names = (stage / "pg-databases-after.log").read_text(encoding="utf-8").splitlines()
    if result or names != ["agent_app"]:
        raise RuntimeError(f"Local database cleanup not confirmed: {json.dumps(names)}")
finally:
    stopped = checks.run("pg-container-stop", ["docker", "stop", container])
    status = checks.run("pg-container-after", ["docker", "inspect", container, "--format", "{{.Config.Image}} {{.State.Status}}"])
    if stopped or status or (stage / "pg-container-after.log").read_text(encoding="utf-8").strip() != "postgres:16 exited":
        raise RuntimeError("Original stopped container state not confirmed")
