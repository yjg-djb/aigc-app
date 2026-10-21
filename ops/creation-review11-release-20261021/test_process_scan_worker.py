"""Offline synthetic records, real pinned Python contracts; Node verdicts are stubs.

Requires the six fixed Git fixture files and four fixed components under /proof.
No database, provider, image rendering, Node execution or production bootstrap.
"""

import copy
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("scan_worker", HERE / "process-scan-worker.py")
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)


def snapshot():
    return {
        "format": "ido-review11-process-snapshot-v1",
        "tables": {
            name: {"totalRows": 0, "rows": []}
            for name in M.components()["compatibility-process-scan.py"].TABLES
        },
    }


def add(data, table, row):
    data["tables"][table]["rows"].append(row)
    data["tables"][table]["totalRows"] += 1


def composition(process="数码直喷"):
    return {
        "zone": {
            "kind": "area",
            "option": "synthetic",
            "view": "front",
            "center_x": 50,
            "center_y": 50,
            "max_width_cm": 1,
            "max_height_cm": 1,
            "px_per_cm": 20,
            "processes": [process],
        },
        "photo": {"url": "https://synthetic.invalid/private.png", "sha256": "a" * 64},
        "process": process,
        "artwork": {"prompt": "PRIVATE_SYNTHETIC_MOTIF", "background": "white"},
    }


def production(process="数码直喷"):
    return {
        "creative": {"text": "PRIVATE_SYNTHETIC_CREATIVE"},
        "skip_presentation": True,
        "image": {"composition": composition(process)},
    }


def runtime(process="数码直喷"):
    return {
        "task_id": "t",
        "task_version": 3,
        "workflow": "creative_runtime_v3",
        "status": "completed",
        "result": {"image_agent": {"composition": {"process": "烫金"}}},
        "error": None,
        "created_at": "2026-10-21T00:00:00Z",
        "updated_at": "2026-10-21T00:00:01Z",
        "context": {
            "task_id": "t",
            "project_id": "p",
            "user_id": "u",
            "category": "creative_production",
            "input": production(process),
            "intermediate_results": {},
            "status": "completed",
            "metadata": {},
            "updated_at": "2026-10-21T00:00:01Z",
        },
    }


def zone_snapshot():
    data = snapshot()
    add(
        data,
        "product_templates",
        {"manufacturing_rules": {"design_zones": [composition()["zone"]]}},
    )
    add(data, "product_templates", {"manufacturing_rules": {"design_zones": []}})
    return data


def answers(data):
    return [
        {key: value for key, value in item.items() if key != "zones"}
        | {
            "verdict": {
                "compatible": 1,
                "incompatible": 0,
                "unknown": 0,
                "reason": "OLD_PARSER_PRESERVED" if item["zones"] else "EMPTY_ZONES",
            }
        }
        for item in M.prepare_zone_inputs(data)
    ]


def cli(mode, raw):
    return subprocess.run(
        [sys.executable, "-I", "-B", str(HERE / "process-scan-worker.py"), mode],
        input=raw,
        capture_output=True,
        timeout=20,
        check=False,
    )


class WorkerTests(unittest.TestCase):
    def refused(self, data, verdicts, code):
        with self.assertRaisesRegex(M.WorkerRefused, "REVIEW11_PROCESS_WORKER_" + code + "$"):
            M.scan(data, verdicts)

    def test_actual_pinned_components_contracts_and_no_bootstrap(self):
        self.assertEqual(len(M.components()), 4)
        before = {k: v for k, v in sys.modules.items() if k == "app" or k.startswith("app.")}
        for commit in (M.OLD, M.NEW):
            schema, renderer = M.contracts(commit)
            self.assertTrue(hasattr(schema, "CompositionInput"))
            self.assertTrue(hasattr(renderer, "compose_artwork"))
            for relative, pin in M.SOURCE_PINS[commit].items():
                self.assertEqual(
                    M.sha(M.source_bytes(M.FIXTURE_ROOT / commit / relative, pin)), pin[1]
                )
        self.assertEqual(
            before, {k: v for k, v in sys.modules.items() if k == "app" or k.startswith("app.")}
        )

    def test_all_four_composition_paths_use_actual_old_new_schemas(self):
        data = snapshot()
        for process in ("数码直喷", "UV 打印"):
            prod = production(process)
            wrapped = {"creative_agent": prod | {"project_id": "p", "idempotency_key": "i"}}
            add(
                data,
                "ai_designer_generations",
                {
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
                            "input": wrapped,
                            "fingerprint": "a" * 64,
                        },
                    }
                },
            )
            add(
                data,
                "ai_generation_jobs",
                {
                    "kind": "product",
                    "input": wrapped,
                    "prompt": json.dumps(wrapped),
                    "agent_binding": {"count": 1, "agent": "creative"},
                },
            )
            add(
                data,
                "ai_agent_submissions",
                {"request_body": json.dumps(prod | {"user_id": "u", "project_id": "p"})},
            )
            add(data, "agent_runtime_tasks", {"snapshot": runtime(process)})
        original = copy.deepcopy(data)
        result = M.scan(data, [])
        self.assertEqual(data, original)
        self.assertEqual(
            (result["rowsClassified"], result["valuesClassified"], result["incompatibleRows"]),
            (8, 8, 4),
        )
        self.assertEqual(result["unknownRows"], 0)
        for table in list(data["tables"])[2:]:
            self.assertEqual(result["tables"][table]["compatible"], 1)
        self.assertNotIn("PRIVATE_SYNTHETIC", json.dumps(result))
        self.assertTrue(result["pythonModuleProvenanceVerified"])
        for key in (
            "moduleProvenanceVerified",
            "nodeModuleProvenanceVerified",
            "rolloutReady",
            "writerBarrierEstablished",
            "compatibilityScopeComplete",
        ):
            self.assertFalse(result[key])

    def test_zone_binding_empty_array_order_and_immutability(self):
        data = zone_snapshot()
        verdicts = answers(data)
        original = copy.deepcopy((data, verdicts))
        result = M.scan(data, list(reversed(verdicts)))
        self.assertEqual(result["rawZoneVerdictCount"], 2)
        self.assertEqual(result["tables"]["product_templates"]["compatible"], 2)
        self.assertEqual((data, verdicts), original)
        self.assertNotEqual(verdicts[0]["sha256"], verdicts[1]["sha256"])

    def test_missing_extra_duplicate_wrong_index_and_digest(self):
        data = zone_snapshot()
        valid = answers(data)
        cases = [
            (valid[:1], "VERDICT_COUNT"),
            (valid + valid[:1], "VERDICT_COUNT"),
            ([valid[0], valid[0]], "VERDICT_POSITION"),
        ]
        for field, value, code in (
            ("rowIndex", 9, "VERDICT_POSITION"),
            ("rowIndex", True, "VERDICT_SHAPE"),
            ("table", "agent_runtime_tasks", "VERDICT_POSITION"),
            ("sha256", "0" * 64, "VERDICT_DIGEST"),
        ):
            altered = copy.deepcopy(valid)
            altered[0][field] = value
            cases.append((altered, code))
        for verdicts, code in cases:
            with self.subTest(code=code):
                self.refused(data, verdicts, code)

    def test_same_zone_other_snapshot_replay_refused(self):
        data = zone_snapshot()
        old = answers(data)
        add(data, "product_templates", {"manufacturing_rules": {}})
        self.refused(data, old, "VERDICT_DIGEST")

    def test_historical_turn_projection_binds_restored_geometry(self):
        data = snapshot()
        zone = composition()["zone"]
        photo = composition()["photo"]
        history = {
            "kind": "area",
            "option": "synthetic",
            "processes": zone["processes"],
            "photo": photo,
            "geometry": {k: v for k, v in zone.items() if k not in ("kind", "option", "processes")},
        }
        manufacturing = {
            "source": "product_template",
            "verifiedByStore": True,
            "materialsRequired": False,
            "allowedProcesses": zone["processes"],
            "materials": [],
            "fixedAttributes": [],
            "editableAttributes": [],
            "forbiddenChanges": [],
            "limitations": [],
            "designZones": [history],
        }
        add(
            data,
            "ai_designer_turns",
            {
                "input": {
                    "source": "verified_product",
                    "templateId": "t",
                    "title": "t",
                    "productType": "t",
                    "prompt": "PRIVATE_SYNTHETIC",
                    "attributes": {},
                    "history": [],
                    "manufacturing": manufacturing,
                }
            },
        )
        entries = M.prepare_zone_inputs(data)
        self.assertEqual(entries[0]["zones"], [zone | {"photo": photo}])
        result = M.scan(data, answers(data))
        self.assertEqual(result["tables"]["ai_designer_turns"]["compatible"], 1)

    def test_verdict_types_and_reason_cannot_emit_arbitrary_text(self):
        data = zone_snapshot()
        for replacement in (
            {"compatible": True},
            {"unknown": 1},
            {"reason": "PRIVATE_SYNTHETIC"},
            {"reason": "NEW_PROCESS"},
            {"extra": "PRIVATE_SYNTHETIC"},
        ):
            values = answers(data)
            values[0]["verdict"].update(replacement)
            with self.assertRaises(M.WorkerRefused):
                M.scan(data, values)

    def test_unknown_rows_are_not_absent_and_receipt_is_not_input(self):
        data = snapshot()
        add(data, "product_templates", {"manufacturing_rules": "PRIVATE_SYNTHETIC"})
        item = runtime()
        item["context"]["input"]["image"] = {}
        add(data, "agent_runtime_tasks", {"snapshot": item})
        self.assertEqual(M.prepare_zone_inputs(data), [])
        result = M.scan(data, [])
        self.assertEqual(result["unknownRows"], 1)
        self.assertEqual(result["tables"]["agent_runtime_tasks"]["absent"], 1)
        self.assertEqual(result["valuesClassified"], 0)

    def test_cli_extract_and_scan_bound_same_snapshot(self):
        data = zone_snapshot()
        extracted = cli("extract-zones", M.canonical({"snapshot": data}))
        self.assertEqual(extracted.returncode, 0, extracted.stdout)
        packet = json.loads(extracted.stdout)
        self.assertTrue(packet["internalPipeOnly"])
        self.assertEqual(packet["zoneInputs"], M.prepare_zone_inputs(data))
        done = cli("scan", M.canonical({"snapshot": data, "rawZoneVerdicts": answers(data)}))
        self.assertEqual(done.returncode, 0, done.stdout)
        self.assertEqual(json.loads(done.stdout)["snapshotSha256"], packet["snapshotSha256"])
        self.assertEqual(extracted.stderr + done.stderr, b"")
        self.assertNotIn(b"synthetic", done.stdout)

    def test_cli_rejects_duplicate_huge_bad_json_and_command_without_raw(self):
        cases = [
            ("scan", b'{"snapshot":{},"snapshot":"PRIVATE_SYNTHETIC"}'),
            ("scan", b"PRIVATE_SYNTHETIC" + b"x" * M.MAX_BYTES),
            ("scan", b'{"snapshot":NaN}'),
            ("scan", b"PRIVATE_SYNTHETIC"),
            ("unknown", b"{}"),
        ]
        for mode, raw in cases:
            result = cli(mode, raw)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stderr, b"")
            receipt = json.loads(result.stdout)
            self.assertEqual(set(receipt), {"status", "code", "rolloutReady"})
            self.assertNotIn(b"PRIVATE_SYNTHETIC", result.stdout)

    def test_decode_exact_24m_boundary_without_expanding_value_limits(self):
        self.assertEqual(M.MAX_BYTES, 24 * 1024 * 1024)
        raw = b"{}" + b" " * (M.MAX_BYTES - 2)
        self.assertEqual(M.decode(raw), {})
        with self.assertRaisesRegex(M.WorkerRefused, "INPUT_LIMIT"):
            M.decode(raw + b" ")

    def test_pure_api_limits_and_no_unbounded_serialization(self):
        for bad in (["x" * (1024 * 1024)] * 25, [[[]]] * 200001):
            with self.assertRaises(M.WorkerRefused):
                M.scan(snapshot(), bad)
        data = snapshot()
        data["tables"]["product_templates"]["totalRows"] = True
        with self.assertRaises(M.WorkerRefused):
            M.prepare_zone_inputs(data)

    def test_source_hash_size_symlink_and_missing_refuse_before_execution(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "module.py"
            good = b"raise RuntimeError('PRIVATE_SYNTHETIC')\n"
            pin = (len(good), M.sha(good))
            path.write_bytes(good)
            self.assertEqual(M.source_bytes(path, pin), good)
            path.write_bytes(good.replace(b"RuntimeError", b"RuntimeErr0r"))
            with self.assertRaises(M.WorkerRefused):
                M.source_bytes(path, pin)
            path.unlink()
            path.symlink_to(Path(directory) / "missing.py")
            with self.assertRaises(M.WorkerRefused):
                M.source_bytes(path, pin)
            with self.assertRaises(M.WorkerRefused):
                M.source_bytes(Path(directory) / "missing.py", pin)

    def test_dependency_drift_refuses_fixed_components(self):
        M.components.cache_clear()
        try:
            with patch.object(M.importlib.metadata, "version", return_value="0.0.0"):
                with self.assertRaisesRegex(M.WorkerRefused, "DEPENDENCY_VERSION"):
                    M.components()
        finally:
            M.components.cache_clear()


if __name__ == "__main__":
    unittest.main()
