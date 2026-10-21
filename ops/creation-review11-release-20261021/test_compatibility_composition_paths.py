"""Synthetic persisted shapes from fixed 631f201; no models, DB or user data."""

import copy
import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "composition_paths", Path(__file__).with_name("compatibility-composition-paths.py")
)
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
COMP = {
    "zone": {
        "kind": "area",
        "processes": ["UV 打印"],
        "option": "front",
        "view": "front",
        "center_x": 300,
        "center_y": 300,
        "max_width_cm": 8,
        "max_height_cm": 8,
        "px_per_cm": 20,
    },
    "photo": {"url": "https://synthetic.invalid/photo.png", "sha256": "a" * 64},
    "process": "UV 打印",
    "artwork": {"prompt": "synthetic motif", "background": "white"},
}


def production(present=True):
    return {
        "creative": {"text": "synthetic design"},
        "skip_presentation": True,
        "image": {"composition": copy.deepcopy(COMP)} if present else {},
    }


def wrapped(present=True):
    return {
        "creative_agent": production(present) | {"project_id": "p", "idempotency_key": "i"},
        "designer_origin": {"session_id": "p", "brief": {"constraints": ["UV 打印"]}},
    }


def job(present=True):
    data = wrapped(present)
    return {
        "kind": "product",
        "input": data,
        "prompt": json.dumps(data, sort_keys=True),
        "agent_binding": {"count": 1, "agent": "creative"},
    }


def snapshot(present=True):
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
            "input": production(present),
            "intermediate_results": {},
            "status": "completed",
            "metadata": {},
            "updated_at": "2026-10-21T00:00:01Z",
        },
    }


class CompositionPathsTests(unittest.TestCase):
    def check(self, table, row, status, reason=None):
        before = copy.deepcopy(row)
        result = M.project_compositions(table, row)
        self.assertEqual(row, before)
        self.assertEqual(result["status"], status)
        self.assertEqual(set(result), {"status", "reason", "compositions"})
        if reason:
            self.assertEqual(result["reason"], reason)
        if status != "present":
            self.assertEqual(result["compositions"], [])
        return result

    def test_designer_compiled_snapshot_and_copy(self):
        command = {
            "id": "g",
            "agent": "creative",
            "projectId": "p",
            "expectedPriceVersion": "v1",
            "input": wrapped(),
            "fingerprint": "a" * 64,
        }
        row = {
            "snapshot": {
                "template": {},
                "attributes": {},
                "design": {},
                "command": command,
                "referenceCatalog": None,
                "referenceMaterialIds": [],
            }
        }
        found = self.check("ai_designer_generations", row, "present")
        self.assertEqual(found["compositions"], [COMP])
        found["compositions"][0]["zone"]["processes"].append("changed")
        self.assertEqual(command["input"]["creative_agent"]["image"]["composition"], COMP)
        row["snapshot"]["unexpected"] = {}
        self.check("ai_designer_generations", row, "unknown")

    def test_bound_job_semantic_prompt_order(self):
        self.assertEqual(self.check("ai_generation_jobs", job(), "present")["compositions"], [COMP])
        self.check("ai_generation_jobs", job(False), "absent")

    def test_missing_or_ambiguous_binding_never_absent(self):
        for binding in (
            None,
            {},
            {"count": True},
            {"count": 2},
            {"count": 1},
            {"count": 1, "agent": "future"},
            {"count": 0, "agent": "creative"},
        ):
            self.check("ai_generation_jobs", job(False) | {"agent_binding": binding}, "unknown")
        row = job(False)
        del row["agent_binding"]
        self.check("ai_generation_jobs", row, "unknown")

    def test_prompt_mismatch_and_bool_number_difference(self):
        row = job()
        for prompt in ("{}", "null", "{broken", row["prompt"].replace("true", "1")):
            self.check("ai_generation_jobs", row | {"prompt": prompt}, "unknown")
        self.assertTrue(M.same({"n": 1}, {"n": 1.0}))
        self.assertFalse(M.same({"n": True}, {"n": 1}))

    def test_plain_job_without_binding_is_explicit_absent(self):
        row = {
            "kind": "product",
            "input": {
                "title": "test",
                "productType": "phone_case",
                "prompt": "ordinary UV 打印 prose",
            },
            "prompt": "compiled plain prompt",
            "agent_binding": {"count": 0},
        }
        self.check("ai_generation_jobs", row, "absent")
        row["input"]["creative_agent"] = production()
        self.check("ai_generation_jobs", row, "unknown", "UNBOUND_AGENT_INPUT")

    def test_display_binding_and_kind_mismatch(self):
        data = {
            "display_agent": {"projectId": "p", "selection": {"scene": "test"}, "modelId": None}
        }
        row = {
            "kind": "scene",
            "input": data,
            "prompt": json.dumps(data),
            "agent_binding": {"count": 1, "agent": "display"},
        }
        self.check("ai_generation_jobs", row, "absent")
        self.check("ai_generation_jobs", row | {"kind": "product"}, "unknown", "AGENT_BINDING")
        data["display_agent"]["image"] = {"composition": COMP}
        self.check("ai_generation_jobs", row | {"prompt": json.dumps(data)}, "unknown")

    def test_submission_root_and_duplicate_json(self):
        body = production() | {"user_id": "u", "project_id": "p"}
        self.check("ai_agent_submissions", {"request_body": json.dumps(body)}, "present")
        for text in (
            "[]",
            "{}",
            '{"creative":{},"creative":{"text":"test"}}',
            json.dumps({"creative_agent": body}),
            json.dumps(body | {"unexpected": 1}),
        ):
            self.check("ai_agent_submissions", {"request_body": text}, "unknown")

    def test_runtime_all_states_including_completed(self):
        for state in ("queued", "running", "completed", "failed"):
            self.check(
                "agent_runtime_tasks", {"snapshot": snapshot() | {"status": state}}, "present"
            )

    def test_receipt_process_is_not_executable_input(self):
        self.check("agent_runtime_tasks", {"snapshot": snapshot(False)}, "absent")

    def test_runtime_unknown_workflow_category_or_shape(self):
        for key, value in (("workflow", "future"), ("status", "cancelled"), ("context", None)):
            self.check("agent_runtime_tasks", {"snapshot": snapshot() | {key: value}}, "unknown")
        row = snapshot()
        row["context"]["category"] = "garment"
        self.check("agent_runtime_tasks", {"snapshot": row}, "unknown", "RUNTIME_BRANCH")

    def test_presentation_branch_ignores_brief_prose(self):
        row = snapshot(False) | {"workflow": "presentation_runtime_v1"}
        row["context"].update(
            category="presentation_generation",
            input={"design_asset": {}, "design_brief": {"constraints": ["烫金"]}},
        )
        self.check("agent_runtime_tasks", {"snapshot": row}, "absent")
        row["context"]["input"]["image"] = {"composition": COMP}
        self.check("agent_runtime_tasks", {"snapshot": row}, "unknown")

    def test_malformed_image_and_nonobject_composition(self):
        for image in (None, [], {"composition": []}, {"extra": 1}):
            row = snapshot(False)
            row["context"]["input"]["image"] = image
            self.check("agent_runtime_tasks", {"snapshot": row}, "unknown")

    def test_bounds_nonfinite_and_cycle_do_not_leak(self):
        for name, value in (("MAX_BYTES", 10), ("MAX_NODES", 2), ("MAX_DEPTH", 2)):
            with patch.object(M, name, value):
                self.check("ai_generation_jobs", job(), "unknown", "INPUT_LIMIT")
        with patch.object(M, "MAX_BYTES", 100):
            self.check("ai_generation_jobs", {"many": ["x" * 30] * 4}, "unknown", "INPUT_LIMIT")
        self.check("ai_agent_submissions", {"request_body": '{"private":NaN}'}, "unknown")
        cycle = {}
        cycle["secret-not-returned"] = cycle
        result = M.project_compositions("agent_runtime_tasks", cycle)
        self.assertEqual(result, {"status": "unknown", "reason": "INPUT_LIMIT", "compositions": []})

    def test_unsupported_table_and_projection_keys(self):
        self.check("other", {}, "unknown", "TABLE_UNSUPPORTED")
        self.check("ai_generation_jobs", job() | {"secret": "not-returned"}, "unknown")


if __name__ == "__main__":
    unittest.main()
