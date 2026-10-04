"""Only the already authorized isolated PostgreSQL fixture lifecycle."""
import importlib.util
from pathlib import Path
import sys

stage = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("receipt_checks", stage / "run-receipt-tests.py")
if spec is None or spec.loader is None: raise RuntimeError("Missing local verification runner")
checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checks)
container = "ido-designer-flow-20260924"
action = sys.argv[1]
if action == "start":
    checks.run("pg32-expanded-container-before", ["docker", "inspect", container, "--format", "{{.Config.Image}} {{.State.Status}}"])
    if (stage / "pg32-expanded-container-before.log").read_text(encoding="utf-8").strip() != "postgres:16 exited":
        raise RuntimeError("Container is not the expected released stopped PostgreSQL fixture")
    if checks.run("pg32-expanded-container-start", ["docker", "start", container]): raise RuntimeError("Could not start isolated fixture")
elif action == "finish":
    try:
        result = checks.run("pg32-expanded-databases-after", ["docker", "exec", container, "psql", "-U", "agent_app_test", "-d", "agent_app", "-Atc",
            "select datname from pg_database where not datistemplate and datname <> 'postgres' order by datname"])
        if result or (stage / "pg32-expanded-databases-after.log").read_text(encoding="utf-8").splitlines() != ["agent_app"]:
            raise RuntimeError("Local temporary database cleanup not confirmed")
    finally:
        stopped = checks.run("pg32-expanded-container-stop", ["docker", "stop", container])
        status = checks.run("pg32-expanded-container-after", ["docker", "inspect", container, "--format", "{{.Config.Image}} {{.State.Status}}"])
        if stopped or status or (stage / "pg32-expanded-container-after.log").read_text(encoding="utf-8").strip() != "postgres:16 exited":
            raise RuntimeError("Original stopped fixture state not restored")
else: raise RuntimeError("Unknown local fixture action")

