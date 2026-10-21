"""Offline synthetic closure tests; no live runtime, credentials, Docker or services."""

import ast
import copy
import io
import json
import tarfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

SOURCE = Path(__file__).with_name("derive-runtime.py").read_bytes()


def load():
    module = types.ModuleType("runtime_derivation_under_test")
    exec(compile(SOURCE, "derive-runtime.py", "exec"), module.__dict__)
    return module


def make_web(m):
    web = {f"assets/new-{i}.js": f"export default {i};\n".encode() for i in range(50)}
    web["index.html"] = b"<html>synthetic management build</html>\n"
    built = {
        "format": "ido-purchase-management-web-v1",
        "sourceManifestSha256": m.WEB_SOURCE,
        "sourceCommits": {"baseline": m.SOURCE, "pricing": m.SOURCE},
        "basePath": "/manage/",
        "environment": {"VITE_APP_RUNTIME_MODE": "staging"},
        "deploymentReady": False,
        "mobileBuilds": 0,
        "files": [dict(path=n, **m.pin(b)) for n, b in sorted(web.items())],
    }
    web[m.WEB_MANIFEST] = m.canonical(built)
    served = copy.deepcopy(built)
    served.update(format="ido-management-web-v1", origin="https://staging.fcztcx.com")
    m.WEB_BUILT = m.pin(web[m.WEB_MANIFEST])
    m.WEB_SERVED = m.pin(m.canonical(served))
    return web


def make_parent(m):
    files = {f"management-web/assets/old-{i}.js": f"old asset {i}\n".encode() for i in range(50)}
    files["management-web/" + m.WEB_MANIFEST] = b'{"synthetic":"old served web"}'
    m.OLD_WEB = m.sha(files["management-web/" + m.WEB_MANIFEST])
    files[m.EDGE] = f'const web = "{m.OLD_WEB}";\n'.encode()
    for name in ("remote-api.mjs", "remote-agent.mjs"):
        files["release/" + m.ID + "/" + name] = b"export const synthetic = true;\n"
    files["runtime/linux-release.py"] = (
        "ROOT_PARTS = "
        + repr(("srv", "ido-mobile-candidate-v1", m.BEFORE.rsplit("/", 1)[1], "release"))
        + "\n"
    ).encode()
    old_pins = {
        n.removeprefix("management-web/"): m.pin(b)
        for n, b in files.items()
        if n.startswith("management-web/")
    }
    files["runtime/linux-start.py"] = ("MOUNTED_WEB = " + repr(old_pins) + "\n").encode()
    template = {
        "compose": {
            "services": {
                "api": {
                    "image": m.OLD_IMAGE,
                    "environment": {
                        "VIEWING_HISTORY_ENABLED": "true",
                        "SYNTHETIC_IDENTITY": "keep-exactly",
                    },
                    "volumes": [m.BEFORE + "/runtime/data:/data:ro"],
                },
                "agent": {"image": m.OLD_AGENT_IMAGE, "environment": {"MODE": "unchanged"}},
                "database": {"image": "synthetic-postgres", "read_only": True},
            }
        },
        "launchers": [
            dict(name=n, **m.pin(files["release/" + m.ID + "/" + n]))
            for n in ("remote-api.mjs", "remote-agent.mjs", "remote-edge.mjs")
        ],
        "identity": "synthetic-public-fixture",
    }
    files[m.TEMPLATE] = m.canonical(template)
    m.OLD_TEMPLATE = m.sha(files[m.TEMPLATE])
    files["runtime/linux-runtime.py"] = f'TEMPLATE_SHA = "{m.OLD_TEMPLATE}"\n'.encode()
    for i in range(42):
        files[f"operations/retained-{i}.txt"] = f"{m.BEFORE}/synthetic/{i}\n".encode()
    assert len(files) == 100
    parent = {
        "destination": m.BEFORE,
        "executionId": m.ID,
        "newTemplateSha256": m.OLD_TEMPLATE,
        "apiSourceCommit": "preserved-historical-start-contract",
        "retainedHistoricalMetadata": {"identity": "synthetic-public-fixture"},
        "creationReview10Release": {
            "image": m.OLD_IMAGE,
            "agentImage": m.OLD_AGENT_IMAGE,
            "servedWebManifestSha256": m.OLD_WEB,
            "viewingHistoryEnabled": True,
        },
        "files": {n: m.pin(b) for n, b in sorted(files.items())},
    }
    files[m.MANIFEST] = m.canonical(parent)
    m.PARENT = m.sha(files[m.MANIFEST])
    return files


def make_spec(m):
    return {
        "format": "ido-review11-runtime-derivation-v1",
        "sourceCommit": m.SOURCE,
        "imageToolCommit": m.IMAGE_TOOL,
        "imageInputsSha256": "9" * 64,
        "imageReceiptSha256": "8" * 64,
        "apiImage": "sha256:" + "a" * 64,
        "agentImage": "sha256:" + "b" * 64,
        "engineSourcePolicy": copy.deepcopy(m.SOURCE_POLICY),
    }


def archive(web, change=None, extra=None):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz", format=tarfile.USTAR_FORMAT) as tar:
        for name, raw in sorted(web.items()):
            member = tarfile.TarInfo("web/" + name)
            member.size, member.mode = len(raw), 0o644
            if change is not None:
                change(member)
            tar.addfile(member, io.BytesIO(raw) if member.isreg() else None)
        if extra is not None:
            tar.addfile(extra, io.BytesIO(b"x" * extra.size) if extra.isreg() else None)
    return output.getvalue()


class RuntimeDerivationTests(unittest.TestCase):
    def setUp(self):
        self.m = load()
        self.parent = make_parent(self.m)
        self.web = make_web(self.m)
        self.spec = make_spec(self.m)

    def derive(self):
        return self.m.derive(self.parent.__getitem__, self.web, self.spec)

    def rebind_parent(self):
        parent = json.loads(self.parent[self.m.MANIFEST])
        parent["files"] = {
            n: self.m.pin(b) for n, b in sorted(self.parent.items()) if n != self.m.MANIFEST
        }
        self.parent[self.m.MANIFEST] = self.m.canonical(parent)
        self.m.PARENT = self.m.sha(self.parent[self.m.MANIFEST])

    def change_parent_manifest(self, mutate):
        parent = json.loads(self.parent[self.m.MANIFEST])
        mutate(parent)
        self.parent[self.m.MANIFEST] = self.m.canonical(parent)
        self.m.PARENT = self.m.sha(self.parent[self.m.MANIFEST])

    def change_template(self, mutate):
        template = json.loads(self.parent[self.m.TEMPLATE])
        mutate(template)
        previous = self.m.OLD_TEMPLATE
        self.parent[self.m.TEMPLATE] = self.m.canonical(template)
        self.m.OLD_TEMPLATE = self.m.sha(self.parent[self.m.TEMPLATE])
        name = "runtime/linux-runtime.py"
        self.parent[name] = self.parent[name].replace(
            previous.encode(), self.m.OLD_TEMPLATE.encode()
        )
        self.change_parent_manifest(lambda p: p.update(newTemplateSha256=self.m.OLD_TEMPLATE))
        self.rebind_parent()

    def assert_refused(self, code, call=None):
        with self.assertRaisesRegex(ValueError, "^" + code + "$"):
            (call or self.derive)()

    def test_full_closure_images_web_and_preserved_configuration(self):
        out = self.derive()
        manifest = json.loads(out[self.m.MANIFEST])
        old = json.loads(self.parent[self.m.MANIFEST])
        self.assertEqual(len(manifest["files"]), 101)
        self.assertEqual(set(out), set(manifest["files"]) | {self.m.MANIFEST})
        self.assertEqual(
            manifest["files"], {n: self.m.pin(b) for n, b in out.items() if n != self.m.MANIFEST}
        )
        self.assertEqual(manifest["apiSourceCommit"], old["apiSourceCommit"])
        self.assertEqual(manifest["creationReview10Release"], old["creationReview10Release"])
        release = manifest["creationReview11Release"]
        self.assertEqual(release["engineSourcePolicy"], self.spec["engineSourcePolicy"])
        self.assertEqual(release["imageReceiptSha256"], self.spec["imageReceiptSha256"])
        self.assertFalse(release["rolloutReady"])
        self.assertEqual(release["databaseSchemaChanges"], 0)
        services = json.loads(out[self.m.TEMPLATE])["compose"]["services"]
        self.assertEqual(services["api"]["image"], self.spec["apiImage"])
        self.assertEqual(services["agent"]["image"], self.spec["agentImage"])
        old_services = json.loads(self.parent[self.m.TEMPLATE])["compose"]["services"]
        self.assertEqual(services["api"]["environment"], old_services["api"]["environment"])
        self.assertEqual(services["database"], old_services["database"])
        self.assertEqual(services["agent"]["environment"], old_services["agent"]["environment"])
        self.assertTrue(all("old-" not in n for n in out))
        for n, raw in self.web.items():
            if n != self.m.WEB_MANIFEST:
                self.assertEqual(out["management-web/" + n], raw)
        self.assertEqual(
            self.m.pin(out["management-web/" + self.m.WEB_MANIFEST]), self.m.WEB_SERVED
        )

    def test_edge_launcher_mounted_pins_and_template_binding_match(self):
        out = self.derive()
        expected_web = {
            n.removeprefix("management-web/"): self.m.pin(b)
            for n, b in out.items()
            if n.startswith("management-web/")
        }
        tree = ast.parse(out["runtime/linux-start.py"])
        self.assertEqual(ast.literal_eval(tree.body[0].value), expected_web)
        new_web = self.m.WEB_SERVED["sha256"].encode()
        self.assertEqual(
            out[self.m.EDGE], self.parent[self.m.EDGE].replace(self.m.OLD_WEB.encode(), new_web)
        )
        template = json.loads(out[self.m.TEMPLATE])
        for launcher in template["launchers"]:
            self.assertEqual(
                {k: launcher[k] for k in ("bytes", "sha256")},
                self.m.pin(out["release/" + self.m.ID + "/" + launcher["name"]]),
            )
        self.assertIn(self.m.sha(out[self.m.TEMPLATE]).encode(), out["runtime/linux-runtime.py"])
        root = ast.literal_eval(ast.parse(out["runtime/linux-release.py"]).body[0].value)
        self.assertEqual(root[2], self.m.AFTER.rsplit("/", 1)[1])
        for n, raw in self.parent.items():
            if n.startswith("operations/"):
                self.assertEqual(out[n].replace(self.m.AFTER.encode(), self.m.BEFORE.encode()), raw)

    def test_no_inputs_mutated_repeat_deterministic_and_sealed_spec(self):
        before = copy.deepcopy((self.parent, self.web, self.spec))
        first = self.derive()
        self.assertEqual(first, self.derive())
        self.assertEqual((self.parent, self.web, self.spec), before)
        self.m.SPEC = self.spec
        self.assertEqual(first, self.m.derive(self.parent.__getitem__, self.web))
        self.m.SPEC = None
        self.assert_refused(
            "REVIEW11_RUNTIME_SPEC", lambda: self.m.derive(self.parent.__getitem__, self.web)
        )

    def test_every_parent_member_is_verified_before_derivation(self):
        for name in self.parent:
            if name == self.m.MANIFEST:
                continue
            with self.subTest(name=name):
                original = self.parent[name]
                self.parent[name] = original + b"tampered"
                self.assert_refused("REVIEW11_PARENT_FILE_CHANGED")
                self.parent[name] = original
        self.parent[self.m.MANIFEST] += b" "
        self.assert_refused("REVIEW11_PARENT_MANIFEST_CHANGED")

    def test_parent_scope_count_path_pin_and_read_errors_refused(self):
        cases = [
            (lambda p: p.update(destination="/unexpected"), "REVIEW11_PARENT_SCOPE"),
            (lambda p: p["files"].pop("operations/retained-0.txt"), "REVIEW11_PARENT_SCOPE"),
            (
                lambda p: p["files"].update(
                    {"../escape": p["files"].pop("operations/retained-0.txt")}
                ),
                "REVIEW11_RUNTIME_PATH",
            ),
            (
                lambda p: p["files"]["operations/retained-0.txt"].update(bytes=True),
                "REVIEW11_PARENT_FILE_CHANGED",
            ),
            (lambda p: p.update(creationReview11Release={}), "REVIEW11_PARENT_SCOPE"),
        ]
        for mutate, code in cases:
            with self.subTest(code=code):
                self.setUp()
                self.change_parent_manifest(mutate)
                self.assert_refused(code)
        self.setUp()
        del self.parent["operations/retained-0.txt"]
        self.assert_refused("REVIEW11_RUNTIME_INVALID")

    def test_spec_is_exact_and_cannot_mutate_historical_source_policy(self):
        for key, value in (
            ("format", "old"),
            ("sourceCommit", "1" * 40),
            ("imageToolCommit", "2" * 40),
            ("imageInputsSha256", True),
            ("imageReceiptSha256", "bad"),
            ("apiImage", self.m.OLD_IMAGE),
            ("agentImage", self.m.OLD_AGENT_IMAGE),
            ("engineSourcePolicy", {}),
            ("extra", False),
        ):
            with self.subTest(key=key):
                spec = dict(self.spec)
                spec[key] = value
                self.assert_refused(
                    "REVIEW11_RUNTIME_SPEC",
                    lambda spec=spec: self.m.derive(self.parent.__getitem__, self.web, spec),
                )

    def test_parent_release_pin_and_old_web_pin_refused(self):
        self.change_parent_manifest(
            lambda p: p["creationReview10Release"].update(agentImage="sha256:" + "c" * 64)
        )
        self.assert_refused("REVIEW11_PARENT_RELEASE_CHANGED")
        self.setUp()
        self.parent["management-web/" + self.m.WEB_MANIFEST] += b" "
        self.rebind_parent()
        self.assert_refused("REVIEW11_PARENT_WEB_CHANGED")

    def test_viewing_history_must_already_be_exact_true(self):
        for value in (None, False, "false", True):
            with self.subTest(value=value):
                self.setUp()

                def mutate(t, value=value):
                    env = t["compose"]["services"]["api"]["environment"]
                    if value is None:
                        env.pop("VIEWING_HISTORY_ENABLED")
                    else:
                        env["VIEWING_HISTORY_ENABLED"] = value

                self.change_template(mutate)
                self.assert_refused("REVIEW11_TEMPLATE_SCOPE")

    def test_template_old_images_and_canonical_bytes_required(self):
        self.change_template(lambda t: t["compose"]["services"]["agent"].update(image="unknown"))
        self.assert_refused("REVIEW11_TEMPLATE_SCOPE")
        self.setUp()
        self.parent[self.m.TEMPLATE] += b"\n"
        self.m.OLD_TEMPLATE = self.m.sha(self.parent[self.m.TEMPLATE])
        self.change_parent_manifest(lambda p: p.update(newTemplateSha256=self.m.OLD_TEMPLATE))
        self.rebind_parent()
        self.assert_refused("REVIEW11_TEMPLATE_CANONICAL")

    def test_duplicate_or_wrong_edge_launcher_and_pin_refused(self):
        for mutate, code in (
            (
                lambda t: t["launchers"].append(copy.deepcopy(t["launchers"][-1])),
                "REVIEW11_LAUNCHER_SCOPE",
            ),
            (lambda t: t["launchers"][-1].update(sha256="a" * 64), "REVIEW11_LAUNCHER_CHANGED"),
            (lambda t: t["launchers"].pop(), "REVIEW11_EDGE_LAUNCHER"),
        ):
            with self.subTest(code=code):
                self.setUp()
                self.change_template(mutate)
                self.assert_refused(code)

    def test_ambiguous_edge_and_template_binding_refused(self):
        for name, append, code in (
            (self.m.EDGE, self.m.OLD_WEB.encode(), "REVIEW11_EDGE_WEB_PIN"),
            (
                "runtime/linux-runtime.py",
                ('\nOTHER = "' + self.m.OLD_TEMPLATE + '"').encode(),
                "REVIEW11_TEMPLATE_BINDING",
            ),
        ):
            with self.subTest(name=name):
                before = self.parent[name]
                self.parent[name] += append
                self.rebind_parent()
                self.assert_refused(code)
                self.parent[name] = before
                self.rebind_parent()

    def test_release_root_and_mounted_pins_must_be_unique_literals(self):
        for name, code in (
            ("runtime/linux-release.py", "REVIEW11_RELEASE_ROOT"),
            ("runtime/linux-start.py", "REVIEW11_MOUNTED_WEB_PINS"),
        ):
            with self.subTest(name=name):
                self.setUp()
                self.parent[name] *= 2
                self.rebind_parent()
                self.assert_refused(code)

    def test_target_root_collision_and_modified_nonedge_launcher_refused(self):
        self.parent["operations/retained-0.txt"] += self.m.AFTER.encode()
        self.rebind_parent()
        self.assert_refused("REVIEW11_RUNTIME_ROOT_AMBIGUOUS")
        self.setUp()
        name = "release/" + self.m.ID + "/remote-api.mjs"
        self.parent[name] += self.m.BEFORE.encode()
        self.change_template(lambda t: t["launchers"][0].update(self.m.pin(self.parent[name])))
        self.assert_refused("REVIEW11_LAUNCHER_CHANGED")

    def test_complete_fixed_tar_is_memory_only_and_keeps_source_bytes(self):
        raw = archive(self.web)
        self.m.WEB_ARCHIVE = self.m.pin(raw)
        with patch("builtins.open", side_effect=AssertionError("filesystem forbidden")):
            got = self.m.web_from_archive(raw)
            out = self.m.derive(self.parent.__getitem__, got, self.spec)
        self.assertEqual(got, self.web)
        self.assertEqual(
            self.m.pin(out["management-web/" + self.m.WEB_MANIFEST]), self.m.WEB_SERVED
        )
        self.assert_refused(
            "REVIEW11_WEB_ARCHIVE_CHANGED", lambda: self.m.web_from_archive(raw + b"x")
        )

    def test_tar_unsafe_members_duplicates_links_and_metadata_refused(self):
        def change_first(member, **changes):
            if member.name == "web/assets/new-0.js":
                for key, value in changes.items():
                    setattr(member, key, value)

        for changes in (
            {"name": "web/../escape"},
            {"name": "/escape"},
            {"mode": 0o600},
            {"uid": 1},
            {"mtime": 1},
            {"type": tarfile.SYMTYPE, "linkname": "/sensitive"},
            {"type": tarfile.LNKTYPE, "linkname": "web/index.html"},
        ):
            with self.subTest(changes=changes):
                raw = archive(self.web, lambda m, changes=changes: change_first(m, **changes))
                self.m.WEB_ARCHIVE = self.m.pin(raw)
                with self.assertRaisesRegex(
                    ValueError, "^REVIEW11_(WEB_ARCHIVE_MEMBER|RUNTIME_PATH)$"
                ):
                    self.m.web_from_archive(raw)
        extra = tarfile.TarInfo("web/index.html")
        extra.mode, extra.size = 0o644, 1
        raw = archive(self.web, extra=extra)
        self.m.WEB_ARCHIVE = self.m.pin(raw)
        self.assert_refused("REVIEW11_WEB_ARCHIVE_MEMBER", lambda: self.m.web_from_archive(raw))

    def test_web_mapping_requires_exact_manifest_assets_and_no_extras(self):
        for mutate, code in (
            (lambda w: w.update(extra=b"x"), "REVIEW11_WEB_MEMBERSHIP"),
            (lambda w: w.pop("index.html"), "REVIEW11_WEB_MEMBERSHIP"),
            (lambda w: w.update({"index.html": b"tampered"}), "REVIEW11_WEB_CHANGED"),
            (lambda w: w.update({self.m.WEB_MANIFEST: b"{}"}), "REVIEW11_WEB_MANIFEST_CHANGED"),
        ):
            with self.subTest(code=code):
                web = dict(self.web)
                mutate(web)
                self.assert_refused(code, lambda web=web: self.m.served_web(web))

    def test_built_contract_wrong_scope_duplicate_rows_and_boolean_bytes_refused(self):
        for mutate, code in (
            (
                lambda b: b.update(sourceCommits={"baseline": "other", "pricing": "other"}),
                "REVIEW11_WEB_SCOPE",
            ),
            (
                lambda b: b["files"].__setitem__(0, copy.deepcopy(b["files"][1])),
                "REVIEW11_WEB_MEMBERSHIP",
            ),
            (lambda b: b["files"][0].update(bytes=True), "REVIEW11_WEB_CHANGED"),
        ):
            with self.subTest(code=code):
                web = dict(self.web)
                built = json.loads(web[self.m.WEB_MANIFEST])
                mutate(built)
                web[self.m.WEB_MANIFEST] = self.m.canonical(built)
                self.m.WEB_BUILT = self.m.pin(web[self.m.WEB_MANIFEST])
                self.assert_refused(code, lambda web=web: self.m.served_web(web))

    def test_served_pin_cannot_be_changed_and_invalid_archive_is_closed(self):
        self.m.WEB_SERVED = {"bytes": 1, "sha256": "a" * 64}
        self.assert_refused("REVIEW11_WEB_SERVED_CHANGED")
        raw = b"not a tar archive"
        self.m.WEB_ARCHIVE = self.m.pin(raw)
        self.assert_refused("REVIEW11_WEB_ARCHIVE_INVALID", lambda: self.m.web_from_archive(raw))

    def test_parent_reader_and_syntax_failures_do_not_expose_private_values(self):
        def reader(_name):
            raise OSError("synthetic-private-value-never-return")

        self.assert_refused(
            "REVIEW11_RUNTIME_INVALID", lambda: self.m.derive(reader, self.web, self.spec)
        )
        self.parent["runtime/linux-release.py"] = b"not valid python! synthetic-private-value"
        self.rebind_parent()
        self.assert_refused("REVIEW11_RUNTIME_INVALID")


if __name__ == "__main__":
    unittest.main()
