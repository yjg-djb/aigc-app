"""Run via sudo python3 -I -B on the verified host. Read-only, bounded, no secrets."""

import importlib.util
import json
import subprocess
from pathlib import Path

PREFIX = "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-"
DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
PUBLIC_KEYS = (
    "AI_OPERATIONS_ENABLED",
    "AI_OPERATIONS_SCHEMA_SHA256",
    "DIRECT_ARK_ENABLED",
    "DIRECT_ARK_POLICY_VERSION",
    "DIRECT_ARK_ALLOWANCE_ID",
    "DIRECT_ARK_IMAGE_MODEL",
    "DIRECT_ARK_VISION_MODEL",
    "DIRECT_ARK_VISION_MAX_OUTPUT_TOKENS",
    "DIRECT_ARK_REFERENCE_ORIGINS",
    "IMAGE_CAPTURE_ALLOWED_ORIGINS",
)


def _drain_validator():
    spec = importlib.util.spec_from_file_location("review_policy_drain", Path(__file__).with_name("drain.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def run(args, data=None):
    return subprocess.run(
        args, input=data, text=True, capture_output=True, check=True, timeout=20
    ).stdout


def readback(sql, drain_sql):
    if sql.count("ROLLBACK;") != 1:
        raise ValueError("REVIEW_READBACK_TRANSACTION_REQUIRED")
    sql = sql.replace("ROLLBACK;", drain_sql + "\nROLLBACK;")
    result = {"liveVerified": False, "paidCalls": 0, "databaseWrites": 0, "runtime": []}
    for service in ("api", "agent", "app-db"):
        item = json.loads(run(["docker", "inspect", PREFIX + service]))[0]
        env = dict(
            entry.split("=", 1)
            for entry in item["Config"].get("Env", [])
            if "=" in entry
        )
        result["runtime"].append(
            {
                "service": service,
                "image": item["Image"],
                "running": item["State"]["Running"],
                "publicSettings": {key: env[key] for key in PUBLIC_KEYS if key in env},
            }
        )
    output = run(
        [
            "docker",
            "exec",
            "-i",
            PREFIX + "app-db",
            "psql",
            "-X",
            "-qAt",
            "--no-password",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            DATABASE,
        ],
        sql,
    )
    result["database"] = [
        json.loads(line) for line in output.splitlines() if line.strip()
    ]
    if len(result["database"]) != 3:
        raise ValueError("REVIEW_READBACK_SHAPE_INVALID")
    result["drainAssessment"] = _drain_validator().assess(result["database"][2])
    result["liveVerified"] = True
    return result


if __name__ == "__main__":
    try:
        print(
            json.dumps(
                readback(
                    Path(__file__).with_name("readback.sql").read_text(),
                    Path(__file__).with_name("drain.sql").read_text(),
                ),
                sort_keys=True,
            )
        )
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        raise SystemExit("REVIEW_POLICY_READBACK_FAILED") from None
