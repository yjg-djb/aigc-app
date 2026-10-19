"""Offline tests of the creation-review trial host launcher. Never run on the deployment host."""
import importlib.util
import json
from pathlib import Path, PurePosixPath
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("trial_package", HERE / "prepare-package.py")
PACKAGE = importlib.util.module_from_spec(spec); spec.loader.exec_module(PACKAGE)


def host():
    module = types.ModuleType("trial_host")
    exec(compile(PACKAGE.build(), "trial-host.py", "exec"), module.__dict__)
    return module


class HostTests(unittest.TestCase):
    def test_cases_are_the_two_failed_creations_read_only(self):
        h = host(); seen = []
        rows = [{"id": "4b908a2c-0000-4000-8000-000000000000", "brief": {"title": "x"}, "composition": {"process": "数码直喷"}},
                {"id": "ea49f486-0000-4000-8000-000000000000", "brief": {"title": "y"}, "composition": {"process": "电脑刺绣"}}]
        def sql(statement):
            seen.append(statement)
            return ["ai_agent_runtime"] if "information_schema" in statement else rows
        with patch.object(h, "sql", sql):
            cases = json.loads(h.cases())
        self.assertEqual([c["key"] for c in cases], ["gorilla-front-print", "grassland-chest-embroidery"])
        self.assertIn("status='failed'", seen[1]); self.assertNotIn("UPDATE", " ".join(seen).upper())
        with patch.object(h, "sql", lambda s: ["s"] if "information_schema" in s else rows[:1]), self.assertRaises(SystemExit):
            h.cases()  # Both creations must be found; never a partial trial.

    def test_container_is_isolated_and_uses_the_new_engine_image(self):
        h = host()
        args = h.container(PurePosixPath("/x"), PurePosixPath("/o"), "bridge")  # The host is Linux.
        for flag in ("--read-only", "--cap-drop", "no-new-privileges:true", "--user", "1000:1000", h.AGENT_IMAGE):
            self.assertIn(flag, args)
        self.assertIn("/x/cases.json:/inputs/cases.json:ro", args)
        offline = h.container(PurePosixPath("/x"), None, "none")
        self.assertEqual(offline[offline.index("--network") + 1], "none")

    def test_a_second_paid_run_is_refused(self):
        h = host()
        with tempfile.TemporaryDirectory() as temp:
            h.PRIVATE, h.RESULT = Path(temp) / "private", Path(temp) / "result.tar.gz"
            h.RESULT.write_bytes(b"x")
            with patch.object(h, "verify", lambda: None), patch("builtins.print"), self.assertRaises(SystemExit):
                h.launch()

    def test_harness_limits_and_models_match_the_live_engine(self):
        text = (HERE / "harness.py").read_text(encoding="utf-8")
        self.assertIn('LIMITS = {"image": 8, "vision": 4}', text)
        self.assertIn('IMAGE_MODEL = "doubao-seedream-5-0-pro-260628"', text)
        self.assertIn('VISION_MODEL = "doubao-seed-2-1-pro-260628"', text)


if __name__ == "__main__":
    unittest.main(verbosity=2)
