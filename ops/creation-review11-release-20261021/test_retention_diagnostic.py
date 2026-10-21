import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    "retention_diagnostic", Path(__file__).with_name("retention-diagnostic.py")
)
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


def journal(payload, **extra):
    return json.dumps({"MESSAGE": json.dumps(payload), **extra}).encode() + b"\n"


class DiagnosticTests(unittest.TestCase):
    def test_closed_code_without_private_fields(self):
        raw = journal(
            {
                "status": "creation-review10-switch-failed",
                "code": "MAINLINE_UNIT_CHANGED",
                "secret": "PRIVATE_TEXT",
            },
            __REALTIME_TIMESTAMP="1792540800000000",
        )
        rows = probe.project(raw)
        self.assertEqual(rows[0]["code"], "MAINLINE_UNIT_CHANGED")
        self.assertIn("timeUtc", rows[0])
        self.assertNotIn("PRIVATE_TEXT", json.dumps(rows))

    def test_unapproved_codes_and_unrelated_logs_not_emitted(self):
        for value in ("PRIVATE_TOKEN", "secret@example.invalid", ["private"], True):
            row = probe.project(
                journal({"status": "creation-review10-switch-failed", "code": value})
            )[0]
            self.assertEqual(row["code"], "UNRECOGNIZED_CODE_WITHHELD")
        self.assertEqual(
            probe.project(
                b"raw traceback PRIVATE\n"
                + journal({"status": "unrelated", "secret": "PRIVATE"})
            ),
            [],
        )

    def test_success_counts_and_limit(self):
        raw = journal(
            {
                "status": "creation-review10-retention-complete",
                "pruned": 0,
                "viewingHistoryPruned": 2,
                "password": "PRIVATE",
            }
        )
        rows = probe.project(raw * 20)
        self.assertEqual(len(rows), 8)
        self.assertEqual(
            rows[0],
            {
                "status": "creation-review10-retention-complete",
                "pruned": 0,
                "viewingHistoryPruned": 2,
            },
        )
        row = probe.project(
            journal(
                {
                    "status": "creation-review10-retention-complete",
                    "pruned": True,
                    "viewingHistoryPruned": -1,
                }
            )
        )[0]
        self.assertEqual(set(row), {"status"})

    def test_wrong_host_never_reads_journal(self):
        with (
            patch.object(probe.sys, "platform", "win32"),
            patch.object(probe.subprocess, "run") as run,
        ):
            with self.assertRaises(SystemExit):
                probe.main()
            run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
