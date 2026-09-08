"""Diagnostic CLI boundaries; real manager checks have their own explicit runner."""
import importlib.util
from pathlib import Path
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("activation", ROOT / "ops/mobile-candidate/linux-activation.py")
A = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(A)


class ActivationTests(unittest.TestCase):
    def test_preview_cannot_read_or_start(self):
        with mock.patch.object(A, "probe", side_effect=AssertionError), \
             mock.patch.object(A.S, "sibling", side_effect=AssertionError):
            self.assertEqual(A.main([]), 0)

    def test_untrusted_arguments_cannot_enter_probe(self):
        with mock.patch.object(A.S, "sibling", side_effect=AssertionError):
            for identifier, pin in (("../x", "a" * 64), ("a" * 32, "x" * 64)):
                with self.assertRaises(A.S.SealError):
                    A.probe(identifier, pin)

    def test_render_cannot_read_or_start(self):
        with mock.patch.object(A, "probe", side_effect=AssertionError), \
             mock.patch.object(A.S, "sibling", side_effect=AssertionError):
            self.assertEqual(A.main(["--render", "a" * 32, "b" * 64]), 0)


if __name__ == "__main__":
    unittest.main()
