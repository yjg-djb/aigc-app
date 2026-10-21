"""Independent synthetic exporter review. No Git, Docker, SQL or service calls."""

import ast
import contextlib
import copy
import hashlib
import json
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

OPS = Path(__file__).resolve().parent
PREPARER = OPS / "prepare-database-observation.py"
TOOL = "a" * 40


@contextlib.contextmanager
def scratch():
    base = Path(tempfile.gettempdir()).resolve()
    folder = tempfile.TemporaryDirectory(prefix="export-review-", dir=base)
    root = Path(folder.name).resolve()
    assert root.is_relative_to(base) and root != base
    try:
        yield root
    finally:
        assert Path(folder.name).resolve().is_relative_to(base)
        folder.cleanup()


def load():
    value = types.ModuleType("independent_database_exporter_review")
    value.__file__ = str(PREPARER)
    exec(compile(PREPARER.read_bytes(), str(PREPARER), "exec"), value.__dict__)
    return value


def fixture(m):
    source = b"export const publicValue = 1;\n"
    expected = {
        "sourceCommit": m.SOURCE,
        "ledger": [{"id": "0138_designer_order_intents", "checksum": "b" * 64}],
        "activitySql": "SELECT json_build_object('jobs',0);\n",
        "sourcePins": {"server/public-fixture.ts": m.pin(source)},
    }
    observation = b'{"syntheticPublicObservation":true}\n'
    m.OBSERVED_SHA = m.pin(observation)["sha256"]
    own = {
        "prepare-database-observation.py": PREPARER.read_bytes(),
        "database-observation.py": (
            b"EXPECTED = None\n"
            b"def inputs(value):\n    return value\n"
            b"def sql_for(value):\n    return value['activitySql'].encode()\n"
            b"if __name__ == '__main__':\n    raise AssertionError('must not execute main')\n"
        ),
        "database-observation-inputs.json": m.canonical(expected) + b"\n",
        "database-activity.sql": expected["activitySql"].encode(),
        "database-ledger-evidence.json": m.canonical({"ledger": expected["ledger"]}),
    }
    blobs = {(TOOL, m.HERE + name): raw for name, raw in own.items()}
    blobs[(m.SOURCE, "server/public-fixture.ts")] = source
    blobs[(m.OBSERVED, m.HERE + "observed-runtime-preview.json")] = observation
    calls = []

    def reader(commit, path):
        calls.append((commit, path))
        return blobs[(commit, path)]

    return expected, blobs, reader, calls


class IndependentExporterTests(unittest.TestCase):
    def test_seal_crlf_unicode_backslashes_and_nested_values_roundtrip(self):
        m = load()
        expected = {"sql": "SELECT '\\n\\1\\\\path', '中文';\n", "nested": [True, None, 0]}
        raw = m.sealed(b"# public fixture\r\nEXPECTED = None\r\n", expected)
        value = ast.literal_eval(ast.parse(raw).body[0].value)
        self.assertEqual(value, expected)
        self.assertIn(b"\r\n", raw)

    def test_missing_or_duplicate_seal_marker_refused(self):
        m = load()
        for raw in (b"VALUE = None\n", b"EXPECTED = None\nEXPECTED = None\n"):
            with self.subTest(raw=raw), self.assertRaisesRegex(ValueError, "SEAL_MARKER"):
                m.sealed(raw, {})

    def test_second_expected_assignment_refused(self):
        m = load()
        with self.assertRaisesRegex(ValueError, "SEAL_VALUE"):
            m.sealed(b"EXPECTED = None\nEXPECTED = {}\n", {})

    def test_assemble_binds_exact_source_commit_and_byte_pins(self):
        m = load()
        e, _blobs, reader, calls = fixture(m)
        files, report = m.assemble(TOOL, reader)
        embedded = ast.literal_eval(ast.parse(files[m.FILENAME]).body[0].value)
        self.assertEqual(embedded, e)
        self.assertIn((m.SOURCE, "server/public-fixture.ts"), calls)
        for path, pin in report["files"].items():
            self.assertEqual(m.pin(files[path]), pin)
        self.assertFalse(report["serverExecuted"])
        self.assertFalse(report["rolloutReady"])

    def test_changed_source_bytes_or_extra_pin_key_refused(self):
        for change in ("bytes", "extra-pin-field"):
            m = load()
            e, blobs, reader, _calls = fixture(m)
            if change == "bytes":
                blobs[(m.SOURCE, "server/public-fixture.ts")] += b" "
            else:
                e["sourcePins"]["server/public-fixture.ts"]["kind"] = "typescript"
                blobs[(TOOL, m.HERE + "database-observation-inputs.json")] = m.canonical(e)
            with self.subTest(change=change), self.assertRaisesRegex(ValueError, "SOURCE_CHANGED"):
                m.assemble(TOOL, reader)

    def test_preparer_sql_ledger_observation_and_source_commit_drift_refused(self):
        for field, code in (
            ("preparer", "PREPARER_NOT_COMMITTED"),
            ("sql", "SQL"),
            ("ledger", "LEDGER"),
            ("observation", "PREVIEW_CHANGED"),
            ("source", "SOURCE"),
        ):
            m = load()
            e, blobs, reader, _calls = fixture(m)
            if field == "preparer":
                blobs[(TOOL, m.HERE + "prepare-database-observation.py")] += b"\n"
            elif field == "sql":
                blobs[(TOOL, m.HERE + "database-activity.sql")] += b" "
            elif field == "ledger":
                blobs[(TOOL, m.HERE + "database-ledger-evidence.json")] = b'{"ledger":[]}'
            elif field == "observation":
                blobs[(m.OBSERVED, m.HERE + "observed-runtime-preview.json")] += b" "
            else:
                e["sourceCommit"] = "b" * 40
                blobs[(TOOL, m.HERE + "database-observation-inputs.json")] = m.canonical(e)
            with self.subTest(field=field), self.assertRaisesRegex(ValueError, "DB_EXPORT_" + code):
                m.assemble(TOOL, reader)

    def test_wrapper_pins_utf8_byte_count_and_same_memory_execution(self):
        m = load()
        raw = '# 中文\nEXPECTED = {"value": "\\n"}\n'.encode()
        command = m.command(raw).decode()
        self.assertIn("info.st_size!=" + str(len(raw)), command)
        self.assertIn("stream.read(" + str(len(raw) + 1) + ")", command)
        self.assertIn(hashlib.sha256(raw).hexdigest(), command)
        self.assertIn("exec(compile(raw,", command)
        self.assertNotIn("runpy", command)
        self.assertNotIn("chmod", command)

    def test_export_refuses_existing_destination_without_modifying_sentinel(self):
        m = load()
        with scratch() as root:
            destination = Path(root) / "existing"
            destination.mkdir()
            sentinel = destination / "existing-public.txt"
            sentinel.write_bytes(b"untouched")
            with patch.object(m, "assemble", return_value=({"new.txt": b"new"}, {})):
                with self.assertRaisesRegex(ValueError, "DESTINATION_EXISTS"):
                    m.export(TOOL, destination)
            self.assertEqual(sentinel.read_bytes(), b"untouched")
            self.assertEqual([p.name for p in destination.iterdir()], [sentinel.name])

    def test_export_writes_exact_bytes_and_rejects_second_export(self):
        m = load()
        with scratch() as root:
            destination = Path(root) / "new"
            files = {"public.py": b"# public\r\n", "public.json": b'{"ok":true}\n'}
            with patch.object(m, "assemble", return_value=(copy.deepcopy(files), {"ok": True})):
                self.assertEqual(m.export(TOOL, destination), {"ok": True})
                with self.assertRaisesRegex(ValueError, "DESTINATION_EXISTS"):
                    m.export(TOOL, destination)
            self.assertEqual({p.name: p.read_bytes() for p in destination.iterdir()}, files)

    def test_real_public_inputs_validate_in_collector_without_query(self):
        code = (OPS / "database-observation.py").read_bytes()
        collector = types.ModuleType("collector_input_schema_only")
        exec(compile(code, "database-observation.py", "exec"), collector.__dict__)
        expected = json.loads((OPS / "database-observation-inputs.json").read_bytes())
        self.assertEqual(collector.inputs(expected), expected)
        self.assertEqual(len(expected["ledger"]), 127)
        self.assertEqual(expected["ledger"][-1]["id"], "0138_designer_order_intents")
        self.assertEqual(len(expected["sourcePins"]), 87)


if __name__ == "__main__":
    unittest.main()
