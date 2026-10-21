"""Fixed Git modules, real Pydantic and Pillow; no image/provider/database access."""

import copy
import hashlib
import importlib.util
import json
import os
import sys
import types
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

HERE = Path(__file__).resolve().parent
FIXTURE = Path(os.environ["REVIEW11_COMPAT_FIXTURES"])
PINS = json.loads((FIXTURE / "manifest.json").read_bytes())
OLD = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
NEW = "631f201c90eafcd9560931a756e0b5f4a7f4556c"


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def contracts(commit):
    # Namespace shells skip unrelated package __init__ exports, not model/render code.
    names = [name for name in sys.modules if name == "app" or name.startswith("app.")]
    saved = {name: sys.modules.pop(name) for name in names}
    try:
        for name in ("app", "app.composition", "app.schemas"):
            package = types.ModuleType(name)
            package.__path__ = []
            sys.modules[name] = package
        modules = {}
        for relative, name in (
            ("app/composition/zones.py", "app.composition.zones"),
            ("app/composition/render.py", "app.composition.render"),
            ("app/schemas/composition.py", "app.schemas.composition"),
        ):
            path = FIXTURE / commit / relative
            raw = path.read_bytes()
            expected = PINS[commit][relative]
            assert len(raw) == expected["bytes"]
            assert hashlib.sha256(raw).hexdigest() == expected["sha256"]
            modules[relative] = load(path, name)
        return types.SimpleNamespace(
            schema=modules["app/schemas/composition.py"],
            render=modules["app/composition/render.py"],
        )
    finally:
        for name in list(sys.modules):
            if name == "app" or name.startswith("app."):
                del sys.modules[name]
        sys.modules.update(saved)


old, new = contracts(OLD), contracts(NEW)
m = load(HERE / "rollback-composition-compatibility.py", "rollback_composition")
NEW_PROCESSES = ("UV 打印", "热升华", "丝网印刷", "烫金", "激光雕刻图案")


def command(process="数码直喷"):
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
        "photo": {"url": "https://synthetic.invalid/picture.png", "sha256": "a" * 64},
        "process": process,
        "artwork": {"prompt": "synthetic mountain", "background": "white"},
    }


def check(value):
    return m.classify_composition(value, old.schema, new.schema, old.render)


class CompositionTests(unittest.TestCase):
    def test_aggregate_byte_budget_refused_before_json_serialization(self):
        with patch.object(m, "MAX_BYTES", 64):
            with patch.object(m.json, "dumps", side_effect=AssertionError("MUST_NOT_ENCODE")):
                self.assertFalse(m.bounded_json(["a" * 40, "b" * 40]))

    def assert_class(self, value, category, reason):
        answer = check(value)
        self.assertEqual(sum(answer[key] for key in ("compatible", "incompatible", "unknown")), 1)
        self.assertEqual(answer[category], 1)
        self.assertEqual(answer["reason"], reason)
        self.assertEqual(set(answer), {"compatible", "incompatible", "unknown", "reason"})

    def test_five_legacy_processes_and_real_small_synthetic_renders(self):
        for process in sorted(m.OLD_AREA):
            with self.subTest(process=process):
                raw = command(process)
                self.assert_class(raw, "compatible", "OLD_SCHEMA_AND_PROCESS_PRESERVED")
                parsed = old.schema.CompositionInput.model_validate(raw)
                output = old.render.compose_artwork(
                    Image.new("RGB", (100, 100), "white"),
                    Image.new("RGBA", (10, 10), "black"),
                    parsed.zone,
                    process,
                )
                self.assertEqual(output.image.size, (100, 100))

    def test_five_new_processes_never_compatible(self):
        for process in NEW_PROCESSES:
            with self.subTest(process=process):
                raw = command(process)
                new.schema.CompositionInput.model_validate(raw)
                reason = (
                    "OLD_AREA_RENDERER_UNSUPPORTED"
                    if process == "激光雕刻图案"
                    else "OLD_SCHEMA_REJECTED"
                )
                self.assert_class(raw, "incompatible", reason)

    def test_old_literal_accepts_laser_but_actual_renderer_refuses(self):
        parsed = old.schema.CompositionInput.model_validate(command("激光雕刻图案"))
        with self.assertRaises(old.render.CompositionError) as captured:
            old.render.compose_artwork(
                Image.new("RGB", (100, 100)),
                Image.new("RGBA", (10, 10)),
                parsed.zone,
                parsed.process,
            )
        self.assertEqual(captured.exception.code, "PROCESS_NOT_AREA")
        self.assert_class(command("激光雕刻图案"), "incompatible", "OLD_AREA_RENDERER_UNSUPPORTED")

    def test_mixed_zone_new_literal_refused_even_when_selected_process_is_old(self):
        raw = command()
        raw["zone"]["processes"].append("UV 打印")
        self.assert_class(raw, "incompatible", "OLD_SCHEMA_REJECTED")

    def test_legacy_text_effect_is_preserved(self):
        raw = command()
        raw.pop("artwork")
        raw["text"] = {"text": "77", "font": "inter", "color": [30, 30, 30], "effect": "outline"}
        self.assert_class(raw, "compatible", "OLD_SCHEMA_AND_PROCESS_PRESERVED")

    def test_plate_lettering_preserved(self):
        raw = command("激光刻字")
        raw["zone"] = {
            "kind": "plate",
            "option": "synthetic",
            "view": "front",
            "center_x": 50,
            "center_y": 50,
            "width_px": 40,
            "height_px": 30,
            "letter_height_mm": 1,
            "max_characters": 12,
            "processes": ["激光刻字"],
        }
        raw.pop("artwork")
        raw["lettering"] = {"text": "AB", "font": "builtin-latin"}
        self.assert_class(raw, "compatible", "OLD_SCHEMA_AND_PROCESS_PRESERVED")

    def test_malformed_geometry_extra_fields_and_conflicting_design(self):
        for mutation in (
            lambda raw: raw["zone"].update(px_per_cm=0),
            lambda raw: raw.update(unreviewed=True),
            lambda raw: raw.update(lettering={"text": "AB", "font": "inter"}),
        ):
            raw = command()
            mutation(raw)
            self.assert_class(raw, "unknown", "CANDIDATE_SCHEMA_REJECTED")

    def test_input_not_mutated_and_output_never_contains_user_content(self):
        raw = command()
        before = copy.deepcopy(raw)
        output = check(raw)
        self.assertEqual(raw, before)
        self.assertNotIn("synthetic.invalid", json.dumps(output))
        self.assertNotIn("mountain", json.dumps(output))

    def test_non_json_depth_size_and_nonfinite_limits_refuse(self):
        deep = {}
        for _ in range(20):
            deep = {"nested": deep}
        for raw in (None, [], {"a": float("nan")}, {"a": set()}, {"a": "x" * 65537}, deep):
            self.assert_class(raw, "unknown", "MALFORMED_OR_LIMITED_INPUT")

    def test_unexpected_model_error_is_not_swallowed(self):
        class Broken:
            @staticmethod
            def model_validate(value):
                raise RuntimeError("synthetic internal failure")

        with self.assertRaises(RuntimeError):
            m.classify_composition(
                command(), old.schema, types.SimpleNamespace(CompositionInput=Broken), old.render
            )

    def test_old_renderer_contract_drift_is_refused(self):
        drift = types.SimpleNamespace(PRINT_PROCESSES={"UV 打印"}, EMBROIDERY_PROCESSES=set())
        with self.assertRaisesRegex(ValueError, "ROLLBACK_OLD_RENDER_CONTRACT_CHANGED"):
            m.classify_composition(command(), old.schema, new.schema, drift)


if __name__ == "__main__":
    unittest.main()
