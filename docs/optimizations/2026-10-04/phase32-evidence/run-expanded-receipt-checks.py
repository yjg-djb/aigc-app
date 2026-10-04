"""Recheck the final expanded fixture types and lint; no source or config changes."""
import importlib.util
from pathlib import Path

stage = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("receipt_checks", stage / "run-receipt-tests.py")
if spec is None or spec.loader is None: raise RuntimeError("Missing runner")
checks = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checks)
types = checks.run("receipt-expanded-strict-final", ["node", str(stage / "root-test-types.cjs")])
lint = checks.run("receipt-expanded-lint-final", ["node", "node_modules/eslint/bin/eslint.js",
    "tests/integration/content-mutation-receipt-postgres.test.ts", "tests/integration/content-community-postgres.test.ts",
    "tests/integration/platform-supervision-postgres.test.ts", "tests/integration/management-app-joint-postgres.test.ts"])
raise SystemExit(types or lint)
