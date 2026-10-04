"""Seven approved pre-existing PostgreSQL suites, each using an isolated UUID database."""
import importlib.util
import json
import os
from pathlib import Path
import sys
from uuid import uuid4

stage = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("receipt_checks", stage / "run-receipt-tests.py")
if spec is None or spec.loader is None: raise RuntimeError("Missing local verification runner")
checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checks)
if sys.argv[1:] != ["--allow-local-postgres"]: raise RuntimeError("Exclusive local PostgreSQL authorization required")
container = "ido-designer-flow-20260924"
base = "postgresql://agent_app_test:synthetic_only@127.0.0.1:56437/agent_app"
suites = [
    ("content-community-postgres", "TEST_DATABASE_URL", True),
    ("management-app-joint-postgres", "MANAGEMENT_APP_TEST_DATABASE_URL", False),
    ("platform-supervision-postgres", "TEST_DATABASE_URL", True),
    ("public-content-entity-postgres", "AGENT_APP_TEST_DATABASE_URL", False),
    ("account-postgres", "TEST_DATABASE_URL", True),
    ("notification-postgres", "TEST_DATABASE_URL", True),
    ("identity-profile-sync-postgres", "IDENTITY_PROFILE_TEST_DATABASE_URL", False),
]
results = []
for name, variable, outer_database in suites:
    temporary = f"phase32_reg_{uuid4().hex}" if outer_database else None
    environment = dict(os.environ)
    for key in ["TEST_DATABASE_URL", "CONTENT_RECEIPT_TEST_DATABASE_URL", "MANAGEMENT_APP_TEST_DATABASE_URL", "AGENT_APP_TEST_DATABASE_URL", "IDENTITY_PROFILE_TEST_DATABASE_URL"]:
        environment.pop(key, None)
    environment[variable] = base.replace("/agent_app", f"/{temporary}") if temporary else base
    try:
        if temporary and checks.run(f"{name}-create", ["docker", "exec", container, "psql", "-U", "agent_app_test", "-d", "agent_app", "-v", "ON_ERROR_STOP=1", "-c", f"create database {temporary}"]):
            raise RuntimeError("Could not create isolated regression database")
        code = checks.run(f"{name}-phase32", ["node", "node_modules/vitest/vitest.mjs", "run", "--config", str(stage / "receipt-regressions.config.mts"), f"tests/integration/{name}.test.ts", "--reporter=verbose"], environment)
        results.append({"suite": name, "exitCode": code, "environmentVariable": variable, "database": temporary or "suite-owned unique UUID", "raw": f"{name}-phase32.log"})
    finally:
        if temporary:
            result = checks.run(f"{name}-drop", ["docker", "exec", container, "psql", "-U", "agent_app_test", "-d", "agent_app", "-v", "ON_ERROR_STOP=1", "-c", f"drop database if exists {temporary} with (force)"])
            if result: raise RuntimeError("Regression database cleanup failed")
(stage / "receipt-regressions-summary.json").write_text(json.dumps({"kind": "recorded_execution_metadata", "runs": results}, indent=2) + "\n", encoding="utf-8")
raise SystemExit(1 if any(item["exitCode"] for item in results) else 0)
