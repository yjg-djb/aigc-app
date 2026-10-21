"""Actual persisted-path projection -> old/new composition schemas -> scan accounting.

Uses fixed Git module fixtures from test_rollback_composition. No database or provider
calls. These four-table tests do not establish complete DTO/reference compatibility.
"""

import copy
import json
import unittest
from pathlib import Path

import test_compatibility_composition_paths as shapes
import test_rollback_composition as contracts

HERE = Path(__file__).resolve().parent
scan = contracts.load(HERE / "compatibility-process-scan.py", "process_integration_scan")
paths = contracts.load(HERE / "compatibility-composition-paths.py", "process_integration_paths")
zones = contracts.load(HERE / "compatibility-zone-paths.py", "process_integration_zones")


def snapshot():
    return {
        "format": "ido-review11-process-snapshot-v1",
        "tables": {name: {"totalRows": 0, "rows": []} for name in scan.TABLES},
    }


def project_rows(process):
    composition = contracts.command(process)
    production = shapes.production()
    production["image"]["composition"] = copy.deepcopy(composition)
    wrapped = {"creative_agent": production | {"project_id": "p", "idempotency_key": "i"}}
    generation = {
        "snapshot": {
            "template": {},
            "attributes": {},
            "design": {},
            "referenceCatalog": None,
            "referenceMaterialIds": [],
            "command": {
                "id": "g",
                "agent": "creative",
                "projectId": "p",
                "expectedPriceVersion": "v1",
                "input": copy.deepcopy(wrapped),
                "fingerprint": "a" * 64,
            },
        }
    }
    runtime = shapes.snapshot()
    runtime["context"]["input"] = copy.deepcopy(production)
    return {
        "ai_designer_generations": generation,
        "ai_generation_jobs": {
            "kind": "product",
            "input": copy.deepcopy(wrapped),
            "prompt": json.dumps(wrapped),
            "agent_binding": {"count": 1, "agent": "creative"},
        },
        "ai_agent_submissions": {
            "request_body": json.dumps(production | {"project_id": "p", "user_id": "u"})
        },
        "agent_runtime_tasks": {"snapshot": runtime},
    }


def no_zone_callback(_):
    raise AssertionError("ZONE_CALLBACK_NOT_IN_THIS_INTEGRATION_SCOPE")


def run(data):
    return scan.scan_process_records(
        data, zones.project_zones, paths.project_compositions, no_zone_callback, contracts.check
    )


class ProcessIntegrationTests(unittest.TestCase):
    def test_all_ten_processes_across_four_persisted_paths(self):
        data = snapshot()
        for process in (*sorted(contracts.m.OLD_AREA), *contracts.NEW_PROCESSES):
            for table, row in project_rows(process).items():
                data["tables"][table]["rows"].append(row)
                data["tables"][table]["totalRows"] += 1
        original = copy.deepcopy(data)
        result = run(data)
        self.assertEqual(original, data)
        self.assertEqual(result["rowsClassified"], 40)
        self.assertEqual(result["valuesClassified"], 40)
        self.assertEqual(result["incompatibleRows"], 20)
        self.assertEqual(result["unknownRows"], 0)
        for table in scan.TABLES[2:]:
            self.assertEqual(
                result["tables"][table],
                {
                    "rows": 10,
                    "compatible": 5,
                    "incompatible": 5,
                    "unknown": 0,
                    "absent": 0,
                    "valuesClassified": 10,
                },
            )
        self.assertFalse(result["rolloutReady"])
        self.assertFalse(result["compatibilityScopeComplete"])

    def test_completed_input_checked_receipt_does_not_become_executable_input(self):
        data = snapshot()
        rows = [
            project_rows("激光雕刻图案")["agent_runtime_tasks"],
            {"snapshot": shapes.snapshot(False)},
        ]
        data["tables"]["agent_runtime_tasks"] = {"totalRows": 2, "rows": rows}
        result = run(data)
        self.assertEqual(result["incompatibleRows"], 1)
        self.assertEqual(result["tables"]["agent_runtime_tasks"]["absent"], 1)
        self.assertEqual(result["valuesClassified"], 1)
        self.assertTrue(result["processBlockersPresent"])

    def test_malformed_geometry_and_broken_input_binding_remain_unknown(self):
        data = snapshot()
        cases = project_rows("数码直喷")
        cases["ai_generation_jobs"]["prompt"] = "{}"
        cases["agent_runtime_tasks"]["snapshot"]["context"]["input"]["image"]["composition"][
            "zone"
        ]["max_width_cm"] = -1
        for table in ("ai_generation_jobs", "agent_runtime_tasks"):
            data["tables"][table] = {"totalRows": 1, "rows": [cases[table]]}
        result = run(data)
        self.assertEqual(result["unknownRows"], 2)
        self.assertEqual(result["valuesClassified"], 1)
        self.assertTrue(result["processBlockersPresent"])
        self.assertNotIn("synthetic mountain", json.dumps(result))


if __name__ == "__main__":
    unittest.main()
