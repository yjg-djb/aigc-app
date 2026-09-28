"""Pinning, private composition and exact inherited-config containment regression."""
import hashlib
import tempfile
import types
import unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

import test_cleanup as F
import test_loader as T

M = F.F.load("maintenance_owner")
ROOT = Path(__file__).resolve().parents[2]
ORIGINAL = (ROOT / "ops" / M.SOURCE).read_bytes()


def module(name, raw, path):
    result = types.ModuleType(name); result.__file__ = str(path)
    exec(compile(raw, str(path), "exec"), result.__dict__)  # noqa: S102 - fixed repository source or verified single derivation.
    return result


class MaintenanceOwner(unittest.TestCase):
    def fixture(self):
        temporary = tempfile.TemporaryDirectory(); self.addCleanup(temporary.cleanup)
        f = F.Fixture(Path(temporary.name))
        f.runtime.sources = {M.SOURCE: ORIGINAL}
        original_module = f.runtime.entry.module
        f.runtime.entry.module = lambda name, raw, path: (module(name, raw, path)
            if name == "review_private_database_owner" else original_module(name, raw, path))
        original_inspect = f.C.inspect
        def inspect(kind, identifier):
            value = original_inspect(kind, identifier)
            if kind == "image": value["Config"]["WorkingDir"] = ""
            return value
        f.C.inspect = inspect
        M.configure(f.runtime)
        return f

    def test_derivation_is_one_change_and_original_module_remains_unchanged(self):
        old = F.F.D.DatabaseContainment
        f = self.fixture(); private = f.runtime.loaded["flow"].D
        self.assertEqual(M.derive(ORIGINAL).replace(M.REPLACEMENT, M.MARKER), ORIGINAL)
        self.assertIs(F.F.D.DatabaseContainment, old)
        self.assertIsNot(private.DatabaseContainment, old)
        self.assertEqual(private.__file__, F.F.D.__file__)
        self.assertEqual(f.runtime.sources[M.SOURCE], ORIGINAL)
        self.assertIs(private.DatabaseTakeover.ensure.__globals__["DatabaseContainment"], private.DatabaseContainment)

    def test_changed_source_or_marker_fails_before_private_module_loading(self):
        f = self.fixture(); old = f.runtime.loaded["flow"].D
        for raw in (ORIGINAL + b"# changed", ORIGINAL.replace(M.MARKER, b"True")):
            with self.subTest(raw_length=len(raw)), patch.object(f.runtime.entry, "module") as load:
                f.runtime.sources[M.SOURCE] = raw
                with self.assertRaisesRegex(ValueError, "SOURCE_CHANGED"): M.configure(f.runtime)
                load.assert_not_called(); self.assertIs(f.runtime.loaded["flow"].D, old)
        raw = ORIGINAL.replace(M.MARKER, b"True")
        with patch.object(M, "SOURCE_SHA", hashlib.sha256(raw).hexdigest()), self.assertRaisesRegex(ValueError, "MARKER_CHANGED"):
            M.derive(raw)

    def test_same_pinned_image_working_directory_passes_empty_root_or_owned_absolute_path(self):
        for directory in ("", "/", "/owned/postgres"):
            with self.subTest(directory=directory):
                f = self.fixture(); original = f.C.inspect
                def inspect(kind, identifier, original=original, directory=directory):
                    value = original(kind, identifier)
                    if kind == "image": value["Config"]["WorkingDir"] = directory
                    return value
                f.C.inspect = inspect
                for value in f.containers.values(): value["Config"]["WorkingDir"] = directory
                f.bind_plan()
                self.assertEqual(f.execute()["containersRemoved"], 2)

    def test_container_working_directory_override_refused_before_claim(self):
        f = self.fixture(); f.containers["a" * 64]["Config"]["WorkingDir"] = "/override"
        with self.assertRaises(ValueError): f.execute()
        self.assertEqual(f.actions, []); self.assertFalse(f.cleanup.folder.exists())

    def test_image_identity_and_malformed_working_directory_refused(self):
        expected = "sha256:" + "a" * 64
        for directory, image_id in (("/", "sha256:" + "b" * 64), (None, expected),
                                    ("relative", expected), ("/a/../b", expected), ("/bad\x00", expected)):
            with self.subTest(directory=directory, image_id=image_id):
                common = NS(inspect=lambda *_a, image_id=image_id, directory=directory: {"Id": image_id, "Config": {"WorkingDir": directory}})
                with self.assertRaises(ValueError): M.pinned_working_directory(common, expected)
        with self.assertRaises(KeyError):
            M.pinned_working_directory(NS(inspect=lambda *_a: {"Id": expected, "Config": {}}), expected)

    def test_network_mount_and_launcher_checks_are_retained(self):
        for field in ("network", "mount", "launcher"):
            with self.subTest(field=field):
                f = self.fixture(); value = f.containers["a" * 64]
                if field == "network": value["HostConfig"]["NetworkMode"] = "bridge"
                if field == "mount": value["Mounts"][0]["RW"] = True
                if field == "launcher": value["Config"]["Entrypoint"] = ["/bin/sh"]
                with self.assertRaises(ValueError): f.execute()
                self.assertFalse(f.cleanup.folder.exists()); self.assertEqual(f.actions, [])

    def test_private_configuration_load_failure_preserves_original_owner(self):
        f = self.fixture(); old = f.runtime.loaded["flow"].D
        with patch.object(f.runtime.entry, "module", side_effect=SyntaxError("SYNTHETIC_LOAD")), self.assertRaises(SyntaxError):
            M.configure(f.runtime)
        self.assertIs(f.runtime.loaded["flow"].D, old)

    def test_installed_host_composition_installs_private_owner_and_closes_on_failure(self):
        for failure in (False, True):
            with self.subTest(failure=failure):
                f = self.fixture()
                original_owner = f.runtime.loaded["flow"].D
                loader = T.L
                raw = T.P.seal("a" * 40, T.read, loader)
                own = loader.Bundle(raw, loader.sha(raw), T.read(loader.SOURCES["loader"])).modules()
                host = own["host_loader"]
                for name in ("designer-orders/maintenance-host-entry.py", "management/switch-management-login-runtime.py"):
                    f.runtime.sources[name] = (ROOT / "ops" / name).read_bytes()
                installer = NS(verify=lambda _sha, f=f: f.runtime.sources)
                config = NS(configure=lambda _installer: None)
                class FakeHost:
                    def __init__(self, *_args, f=f): self.__dict__.update(f.runtime.__dict__)
                def load(name, _raw, _path, installer=installer, config=config):
                    if name == "review_private_installer": return installer
                    if name == "review_private_config": return config
                    return NS()
                configured = own["maintenance_owner"].configure
                def configure(runtime, failure=failure, configured=configured):
                    if failure: raise ValueError("SYNTHETIC_OWNER_FAILURE")
                    return configured(runtime)
                with patch.object(own["stage_support"], "safe_read", side_effect=lambda path, host=host, **_kw:
                        (ROOT / "ops" / path.relative_to(host.OLD)).read_bytes()), patch.object(
                        own["stage_controller"], "module", side_effect=load), patch.object(
                        own["runtime_bridge"], "host_class", return_value=FakeHost), patch.object(
                        own["maintenance_owner"], "configure", side_effect=configure):
                    if failure:
                        with self.assertRaisesRegex(ValueError, "SYNTHETIC_OWNER_FAILURE"):
                            host.installed_runtime(own, own["delivery"], {})
                        self.assertEqual(f.base.events[-1], "close")
                        self.assertIs(f.runtime.loaded["flow"].D, original_owner)
                    else:
                        runtime = host.installed_runtime(own, own["delivery"], {})
                        self.assertIsNot(runtime.loaded["flow"].D, original_owner)
                        self.assertNotIn("close", f.base.events)
