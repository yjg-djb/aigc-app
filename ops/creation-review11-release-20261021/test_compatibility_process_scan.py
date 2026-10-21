"""Accounting and refusal tests, not substitutes for actual-module integration tests."""

import copy
import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "process_scan", Path(__file__).with_name("compatibility-process-scan.py")
)
SCAN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SCAN)


def snapshot():
    return {
        "format": "ido-review11-process-snapshot-v1",
        "tables": {name: {"totalRows": 0, "rows": []} for name in SCAN.TABLES},
    }


def verdict(kind):
    return {key: int(key == kind) for key in ("compatible", "incompatible", "unknown")} | {
        "reason": "FIXED_TEST_REASON"
    }


def zone_projector(table, row):
    return {"status": "present", "reason": "TEST", "zones": row["values"]}


def composition_projector(table, row):
    if "status" in row:
        return {"status": row["status"], "reason": "TEST"}
    return {"status": "present", "reason": "TEST", "compositions": row["values"]}


def scan(data, **changes):
    args = {
        "project_zones": zone_projector,
        "project_compositions": composition_projector,
        "classify_zones": lambda _: verdict("compatible"),
        "classify_composition": lambda value: verdict(value["kind"]),
    }
    args.update(changes)
    return SCAN.scan_process_records(data, **args)


def rows(data, table, values):
    data["tables"][table] = {"totalRows": len(values), "rows": values}


class ProcessScanTests(unittest.TestCase):
    def test_empty_scope_never_becomes_release_evidence(self):
        result = scan(snapshot())
        self.assertEqual(result["rowsClassified"], 0)
        self.assertFalse(result["processBlockersPresent"])
        for key in (
            "databaseEnumerationVerified",
            "databaseCatalogVerified",
            "moduleProvenanceVerified",
            "sharedDtoCompatibilityVerified",
            "referenceIntegrityVerified",
            "compatibilityScopeComplete",
            "writerBarrierEstablished",
            "formalPreflightPassed",
            "rolloutReady",
        ):
            self.assertFalse(result[key], key)

    def test_all_states_are_classified_and_summary_does_not_expose_values(self):
        data = snapshot()
        values = [
            {"kind": k, "private": "DO_NOT_EMIT_USER_CONTENT"}
            for k in ("compatible", "incompatible", "unknown")
        ]
        rows(
            data,
            "agent_runtime_tasks",
            [{"values": [value], "state": "completed"} for value in values]
            + [{"status": "absent"}, {"status": "unknown"}],
        )
        original = copy.deepcopy(data)
        result = scan(data)
        self.assertEqual(data, original)
        counts = result["tables"]["agent_runtime_tasks"]
        self.assertEqual(
            counts,
            {
                "rows": 5,
                "compatible": 1,
                "incompatible": 1,
                "unknown": 2,
                "absent": 1,
                "valuesClassified": 3,
            },
        )
        self.assertTrue(result["processBlockersPresent"])
        self.assertNotIn("DO_NOT_EMIT_USER_CONTENT", json.dumps(result))
        self.assertNotIn("FIXED_TEST_REASON", json.dumps(result))

    def test_raw_zone_array_including_empty_counts_as_one_value(self):
        data = snapshot()
        rows(data, "product_templates", [{"values": []}, {"values": [1, 2]}])
        result = scan(data)
        self.assertEqual(result["valuesClassified"], 2)
        self.assertEqual(result["tables"]["product_templates"]["compatible"], 2)

    def test_mixed_results_account_one_row_and_all_values(self):
        data = snapshot()
        rows(
            data,
            "ai_generation_jobs",
            [{"values": [{"kind": "compatible"}, {"kind": "incompatible"}, {"kind": "unknown"}]}],
        )
        result = scan(data)
        self.assertEqual(result["unknownRows"], 1)
        self.assertEqual(result["incompatibleRows"], 0)
        self.assertEqual(result["valuesClassified"], 3)

    def test_missing_extra_tables_and_untrusted_claims_refused(self):
        for change in ("missing", "extra", "claim"):
            with self.subTest(change=change):
                data = snapshot()
                if change == "missing":
                    data["tables"].pop("ai_generation_jobs")
                elif change == "extra":
                    data["tables"]["other"] = {"totalRows": 0, "rows": []}
                else:
                    data["writerBarrierEstablished"] = True
                with self.assertRaisesRegex(SCAN.ScanRefused, "SNAPSHOT_SCOPE"):
                    scan(data)

    def test_truncated_boolean_negative_and_oversized_counts_refused(self):
        for count in (True, -1, 1, 5001):
            with self.subTest(count=count):
                data = snapshot()
                data["tables"]["product_templates"]["totalRows"] = count
                with self.assertRaises(SCAN.ScanRefused):
                    scan(data)

    def test_limits_before_callback_and_no_non_json_loss(self):
        cyclic = []
        cyclic.append(cyclic)
        for invalid in (cyclic, float("nan"), {1: "value"}, b"abc", "\ud800"):
            with self.subTest(kind=type(invalid)):
                with self.assertRaises(SCAN.ScanRefused):
                    scan(invalid)
        data = snapshot()
        rows(data, "product_templates", [{"values": "x" * (SCAN.MAX_BYTES + 1)}])
        with self.assertRaisesRegex(SCAN.ScanRefused, "INPUT_LIMIT"):
            scan(data)

    def test_callback_failure_is_not_swallowed(self):
        data = snapshot()
        rows(data, "product_templates", [{"values": []}])

        def fail(_):
            raise RuntimeError("DO_NOT_EMIT_USER_CONTENT")

        with self.assertRaisesRegex(SCAN.ScanRefused, "CLASSIFIER_FAILED") as captured:
            scan(data, classify_zones=fail)
        self.assertNotIn("DO_NOT_EMIT_USER_CONTENT", str(captured.exception))

        def fail_projector(_, __):
            raise RuntimeError("DO_NOT_EMIT_USER_CONTENT")

        with self.assertRaisesRegex(SCAN.ScanRefused, "PROJECTOR_FAILED"):
            scan(data, project_zones=fail_projector)

    def test_combined_string_budget_rejected_before_encoding_whole_snapshot(self):
        with patch.object(SCAN, "MAX_BYTES", 64):
            with patch.object(SCAN.json, "dumps", side_effect=AssertionError("MUST_NOT_ENCODE")):
                with self.assertRaisesRegex(SCAN.ScanRefused, "INPUT_LIMIT"):
                    SCAN.copy_json(["a" * 40, "b" * 40])

    def test_262_rows_above_old_budget_are_preserved_without_trimming(self):
        data = snapshot()
        payload = "x" * 36_000
        values = [{"index": index, "snapshot": {"opaque": payload}} for index in range(262)]
        rows(data, "agent_runtime_tasks", values)
        encoded = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        self.assertGreater(len(encoded.encode()), 8 * 1024 * 1024)
        copied, digest = SCAN.copy_json(data)
        self.assertEqual(copied, data)
        self.assertEqual(len(copied["tables"]["agent_runtime_tasks"]["rows"]), 262)
        self.assertEqual(digest, SCAN.hashlib.sha256(encoded.encode()).hexdigest())

    def test_exact_byte_boundary_accepts_then_refuses_without_truncation(self):
        self.assertEqual(SCAN.MAX_BYTES, 24 * 1024 * 1024)
        # {"text":""} occupies eleven bytes; this checks the serialized byte gate.
        value = {"text": "x" * (SCAN.MAX_BYTES - 11)}
        copied, _ = SCAN.copy_json(value)
        self.assertEqual(copied, value)
        value["text"] += "x"
        with self.assertRaisesRegex(SCAN.ScanRefused, "INPUT_LIMIT"):
            SCAN.copy_json(value)
        self.assertEqual((SCAN.MAX_ROWS, SCAN.MAX_NODES, SCAN.MAX_DEPTH, SCAN.MAX_VALUES),
                         (5000, 200000, 48, 20000))

    def test_invalid_classifier_result_refused(self):
        data = snapshot()
        rows(data, "product_templates", [{"values": []}])
        for bad in (
            {},
            verdict("compatible") | {"unknown": 1},
            verdict("compatible") | {"compatible": True},
            verdict("compatible") | {"raw": "DO_NOT_EMIT"},
        ):
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(SCAN.ScanRefused, "CLASSIFIER_RESULT"):
                    scan(data, classify_zones=lambda _, v=bad: v)

    def test_invalid_projector_refused(self):
        data = snapshot()
        rows(data, "ai_generation_jobs", [{"values": []}])
        for bad in (
            {},
            {"status": "absent", "reason": "X", "compositions": [1]},
            {"status": "present", "reason": "X", "compositions": []},
        ):
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(SCAN.ScanRefused, "PROJECTOR_RESULT"):
                    scan(data, project_compositions=lambda _, __, v=bad: v)

    def test_digest_binds_entire_input_independent_of_dictionary_order(self):
        data = snapshot()
        digest = scan(data)["snapshotSha256"]
        data["tables"] = dict(reversed(list(data["tables"].items())))
        self.assertEqual(digest, scan(data)["snapshotSha256"])
        rows(data, "ai_generation_jobs", [{"status": "absent", "reference": "a"}])
        first = scan(data)["snapshotSha256"]
        data["tables"]["ai_generation_jobs"]["rows"][0]["reference"] = "b"
        self.assertNotEqual(first, scan(data)["snapshotSha256"])


if __name__ == "__main__":
    unittest.main()
