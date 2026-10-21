"""Privacy and type boundaries for the public refusal-only detail helper."""

import importlib.util
import json
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "refusal_detail", Path(__file__).with_name("process-database-observation.py")
)
DETAIL = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(DETAIL)


def fixture():
    counts = (30, 48, 34, 57, 36, 57)
    return {
        "status": "refused",
        "reason": "PROCESS_SERIALIZED_LIMIT",
        "catalog": dict.fromkeys(DETAIL.CATALOG_FLAGS, True),
        "enumeration": {
            table: {"totalRows": count, "selectedRows": count}
            for table, count in zip(DETAIL.TABLES, counts, strict=True)
        },
        "limits": {
            "maxRows": 5000,
            "sentinelLimit": 5001,
            "maxRowBytes": 1048576,
            "maxProjectedBytes": 7340032,
            "maxOutputBytes": 8388608,
            "serializedUpperBound": 9403260,
            "serializedMaxRowBytes": 950000,
            "serializedOversizedRows": 0,
            "serializedTotalExceeded": True,
            "storageUpperBound": 3500000,
            "storageMaxRowBytes": 400000,
            "storageOversizedRows": 0,
            "storageTotalExceeded": False,
        },
        "snapshot": None,
    }


class RefusalDetailTests(unittest.TestCase):
    def test_known_totals_and_new_per_row_evidence_are_preserved(self):
        value = fixture()
        result = DETAIL.refusal_detail(value)
        self.assertEqual(result["reason"], "PROCESS_SERIALIZED_LIMIT")
        self.assertTrue(result["queryReportedRefusal"])
        self.assertEqual(result["catalog"], value["catalog"])
        self.assertEqual(result["counts"], value["enumeration"])
        self.assertEqual(result["limits"], value["limits"])
        self.assertEqual(sum(row["totalRows"] for row in result["counts"].values()), 262)

    def test_every_known_refusal_and_no_arbitrary_reason(self):
        for reason in DETAIL.REASONS:
            self.assertEqual(
                DETAIL.refusal_detail({"status": "refused", "reason": reason})["reason"],
                reason,
            )
        for reason in ("SECRET", {"private": "SECRET"}, ["SECRET"], None, 1):
            with self.subTest(reason=reason):
                result = DETAIL.refusal_detail({"status": "refused", "reason": reason})
                self.assertEqual(result["reason"], "PROCESS_RESULT_REJECTED")
                self.assertNotIn("SECRET", json.dumps(result))

    def test_success_or_invalid_status_never_becomes_accepted(self):
        for status in ("complete", None, [], {}, True, 1):
            result = DETAIL.refusal_detail(
                {"status": status, "reason": "PROCESS_SERIALIZED_LIMIT"}
            )
            self.assertEqual(result["reason"], "PROCESS_RESULT_REJECTED")
            self.assertFalse(result["queryReportedRefusal"])
            self.assertFalse(result["snapshotCompatibilityVerified"])
            self.assertFalse(result["rolloutReady"])

    def test_bool_float_negative_and_overflow_are_not_counts(self):
        for invalid in (False, True, 1.0, -1, 2**63, "123", None, [], {}):
            value = fixture()
            value["enumeration"][DETAIL.TABLES[0]]["totalRows"] = invalid
            value["limits"]["serializedMaxRowBytes"] = invalid
            result = DETAIL.refusal_detail(value)
            self.assertIsNone(result["counts"][DETAIL.TABLES[0]]["totalRows"])
            self.assertIsNone(result["limits"]["serializedMaxRowBytes"])
        self.assertEqual(DETAIL.number(0), 0)
        self.assertEqual(DETAIL.number(2**63 - 1), 2**63 - 1)

    def test_only_actual_booleans_are_emitted_as_flags(self):
        for invalid in (0, 1, "false", "true", None, [], {}):
            value = fixture()
            value["catalog"]["verified"] = invalid
            value["limits"]["serializedTotalExceeded"] = invalid
            result = DETAIL.refusal_detail(value)
            self.assertIsNone(result["catalog"]["verified"])
            self.assertIsNone(result["limits"]["serializedTotalExceeded"])
        self.assertIs(DETAIL.boolean(False), False)
        self.assertIs(DETAIL.boolean(True), True)

    def test_missing_metadata_remains_unknown_not_zero(self):
        for value in (None, [], "SECRET", 123, {}, {"catalog": [], "limits": []}):
            result = DETAIL.refusal_detail(value)
            self.assertTrue(all(v is None for v in result["catalog"].values()))
            self.assertTrue(all(v is None for v in result["limits"].values()))
            self.assertTrue(
                all(v is None for row in result["counts"].values() for v in row.values())
            )

    def test_private_and_extra_fields_are_never_traversed_or_emitted(self):
        class Explosive:
            def __repr__(self):
                raise AssertionError("private value traversed")

        value = fixture()
        value["snapshot"] = {"secret": Explosive()}
        value["exception"] = "SECRET"
        value["catalog"]["columns"] = [{"actualType": "SECRET"}]
        value["enumeration"]["SECRET"] = {"totalRows": 99}
        value["limits"]["SECRET"] = Explosive()
        raw = json.dumps(DETAIL.refusal_detail(value))
        self.assertNotIn("SECRET", raw)
        self.assertLess(len(raw.encode()), 4096)

    def test_subclasses_cannot_override_the_safe_accessors(self):
        class HostileDict(dict):
            def get(self, *args):
                raise AssertionError("subclass accessed")

        class HostileInt(int):
            def __ge__(self, other):
                raise AssertionError("subclass compared")

        result = DETAIL.refusal_detail(HostileDict(status="refused"))
        self.assertEqual(result["reason"], "PROCESS_RESULT_REJECTED")
        self.assertIsNone(DETAIL.number(HostileInt(3)))
        self.assertIsNone(DETAIL.boolean(HostileInt(1)))

    def test_result_is_independent_and_does_not_mutate_input(self):
        value = fixture()
        before = json.dumps(value, sort_keys=True)
        result = DETAIL.refusal_detail(value)
        result["counts"][DETAIL.TABLES[0]]["totalRows"] = 99
        result["limits"]["maxRows"] = 0
        self.assertEqual(json.dumps(value, sort_keys=True), before)


if __name__ == "__main__":
    unittest.main()
