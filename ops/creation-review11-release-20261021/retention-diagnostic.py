"""Read-only, bounded projection of round-ten retention journal results."""

import json
import os
import re
import socket
import subprocess
import sys
from datetime import datetime, timezone

UNIT = "ido-creation-review10-retention-34bcd68236c945dcaa6c181b1d505867.service"
STATUSES = {
    "creation-review10-switch-failed",
    "creation-review10-retention-complete",
    "creation-review10-retention-skipped-maintenance-busy",
}
EXCEPTIONS = {
    "PermissionError",
    "FileNotFoundError",
    "FileExistsError",
    "NotADirectoryError",
    "IsADirectoryError",
    "OSError",
    "ValueError",
    "TypeError",
    "KeyError",
    "IndexError",
    "AttributeError",
    "RuntimeError",
    "TimeoutError",
    "TimeoutExpired",
    "CalledProcessError",
    "JSONDecodeError",
    "UnicodeDecodeError",
    "SSLError",
    "SSLCertVerificationError",
    "ConnectionRefusedError",
    "ConnectionResetError",
    "BrokenPipeError",
    "ModuleNotFoundError",
    "ImportError",
    "SyntaxError",
    "NameError",
}


def project(raw):
    results = []
    for line in raw.splitlines():
        try:
            event = json.loads(line)
            data = json.loads(event.get("MESSAGE", ""))
            if not isinstance(data, dict) or data.get("status") not in STATUSES:
                continue
            row = {"status": data["status"]}
            stamp = event.get("__REALTIME_TIMESTAMP", "")
            if isinstance(stamp, str) and re.fullmatch(r"[0-9]{1,18}", stamp):
                row["timeUtc"] = datetime.fromtimestamp(
                    int(stamp) / 1e6, timezone.utc
                ).isoformat()
            code = data.get("code")
            if code is not None:
                row["code"] = (
                    code
                    if isinstance(code, str)
                    and (
                        re.fullmatch(
                            r"(?:MAINLINE|REVIEW|SESSION|AI_DEPLOY|ONBOARDING_WEB)_[A-Z0-9_]{1,80}",
                            code,
                        )
                        or code in EXCEPTIONS
                    )
                    else "UNRECOGNIZED_CODE_WITHHELD"
                )
            for key in ("pruned", "viewingHistoryPruned"):
                if type(data.get(key)) is int and data[key] >= 0:
                    row[key] = data[key]
            results.append(row)
        except (ValueError, TypeError, AttributeError, OverflowError, OSError):
            continue
    return results[-8:]


def main():
    if (
        sys.platform != "linux"
        or os.geteuid() != 0
        or socket.gethostname().split(".")[0] != "ido-staging-app-01"
    ):
        raise SystemExit("WRONG_HOST")
    result = subprocess.run(
        [
            "/usr/bin/journalctl",
            "--unit=" + UNIT,
            "--since=2026-10-20 00:00:00 UTC",
            "--lines=200",
            "--output=json",
            "--no-pager",
        ],
        capture_output=True,
        timeout=20,
        check=False,
        env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8"},
    )
    if result.returncode != 0 or len(result.stdout) > 2_000_000:
        raise SystemExit("RETENTION_JOURNAL_READ_FAILED")
    records = project(result.stdout)
    print(
        json.dumps(
            {
                "scope": "retention-journal-readonly",
                "records": records,
                "matched": len(records),
                "cleanupTriggered": False,
                "rolloutReady": False,
            },
            ensure_ascii=True,
            indent=2,
        )
    )


if __name__ == "__main__":
    try:
        main()
    except (OSError, subprocess.TimeoutExpired):
        raise SystemExit("RETENTION_JOURNAL_READ_FAILED") from None
