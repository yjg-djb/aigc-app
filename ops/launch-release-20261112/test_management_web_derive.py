"""Pure launch0149 assembly plus real local HTTP serving of the pinned website.

Synthetic image IDs are used only for in-memory runtime transformation, never built,
saved as a release, or deployed. Tests do not connect to a database or remote host.
"""
import ast
import copy
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import tarfile
import tempfile
import types
import unittest

ROOT = Path(__file__).resolve().parents[2]
BUILD = ROOT / ".tmp/launch0149-management-20261114-v1"


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), Path(__file__).with_name(name + ".py"))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


M = load("management-web-derive")
D = load("runtime-derive")


class ManagementWebDerivationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        before = D.read_runtime(ROOT / ".tmp/creation-display-release-20261111-v1/runtime", D.LOCAL_PINS)
        program = "import {aiExperienceReleaseMigrations as l} from './server/candidates/ai-experience-release-migrations.ts';console.log(JSON.stringify(l.map(({id,checksum})=>({id,checksum}))));"
        ledger = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", program], cwd=ROOT))
        cls.before = D.derive_runtime(before, D.LOCAL_PINS, source_commit=M.SOURCE_COMMIT,
                                     api_image="sha256:" + "a" * 64, agent_image="sha256:" + "b" * 64,
                                     ledger=ledger)
        cls.pins = D.runtime_pins(cls.before)
        cls.web = M.read_regular_tree(BUILD / "web")
        cls.source = (BUILD / "source/purchase-source-manifest.json").read_bytes()
        cls.after = cls.derive()

    @classmethod
    def derive(cls, before=None, web=None, source=None, **overrides):
        options = {"source_commit": M.SOURCE_COMMIT, "expected_runtime_pins": cls.pins}
        options.update(overrides)
        return M.derive_management_web(cls.before if before is None else before,
                                      cls.web if web is None else web,
                                      cls.source if source is None else source, **options)

    def test_exact_non_web_delta_and_no_business_or_route_change(self):
        expected = {M.MANIFEST, M.TEMPLATE, M.EDGE, M.START, M.READER}
        changed = {n for n, b in self.after.items() if not n.startswith("management-web/") and b != self.before[n]}
        self.assertEqual(changed, expected)
        old, new = M.decode(self.before[M.TEMPLATE]), M.decode(self.after[M.TEMPLATE])
        self.assertEqual(old["compose"], new["compose"])
        for row in new["launchers"]:
            if row["name"] == "remote-edge.mjs":
                row.update(M.pin(self.before[M.EDGE]))
        self.assertEqual(old, new)
        oldsha = M.sha(self.before["management-web/" + M.WEB_MANIFEST])
        newsha = M.sha(self.after["management-web/" + M.WEB_MANIFEST])
        self.assertEqual(self.after[M.EDGE], self.before[M.EDGE].replace(oldsha.encode(), newsha.encode()))
        self.assertEqual(self.after, self.derive())

    def test_complete_replacement_and_receipt_bound_to_actual_build(self):
        served = M.decode(self.after["management-web/" + M.WEB_MANIFEST])
        self.assertEqual(served, {**M.decode(self.web[M.WEB_MANIFEST]), "format": "ido-management-web-v1", "origin": M.ORIGIN})
        actual = {n.removeprefix("management-web/"): b for n, b in self.after.items() if n.startswith("management-web/")}
        self.assertEqual(set(actual), set(self.web))
        self.assertEqual({n: b for n, b in actual.items() if n != M.WEB_MANIFEST},
                         {n: b for n, b in self.web.items() if n != M.WEB_MANIFEST})
        manifest = M.decode(self.after[M.MANIFEST])
        self.assertEqual(manifest["files"], {n: M.pin(b) for n, b in self.after.items() if n != M.MANIFEST})
        evidence = manifest["launch0149ManagementWeb"]
        self.assertEqual(evidence["sourceCommit"], M.SOURCE_COMMIT)
        self.assertEqual(evidence["builtManifestSha256"], M.BUILD_MANIFEST_SHA256)
        self.assertFalse(evidence["deployed"])
        self.assertFalse(evidence["browserAcceptance"])
        self.assertFalse(evidence["edgeRoutesChanged"])
        self.assertTrue(manifest["launch0149Release"]["webChanged"])
        self.assertFalse(manifest["launch0149Release"]["policyPublished"])

    def test_each_web_byte_or_membership_tampering_refused(self):
        for name in self.web:
            with self.subTest(name=name):
                with self.assertRaises(ValueError):
                    self.derive(web={**self.web, name: self.web[name] + b" "})
        for name in ("../outside.js", "assets/extra.js", "assets\\escape.js", "/index.html"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.derive(web={**self.web, name: b"unexpected"})
        missing = dict(self.web); del missing["index.html"]
        with self.assertRaises(ValueError):
            self.derive(web=missing)

    def test_source_commit_source_manifest_and_build_manifest_refused(self):
        for options in ({"source_commit": "HEAD"}, {"source_commit": "f" * 40}):
            with self.assertRaisesRegex(ValueError, "WEB_BIND_SOURCE_PIN"):
                self.derive(**options)
        with self.assertRaisesRegex(ValueError, "WEB_BIND_SOURCE_PIN"):
            self.derive(source=self.source + b" ")
        altered = M.decode(self.web[M.WEB_MANIFEST])
        altered["environment"]["VITE_API_BASE_URL"] = "https://unapproved.example/api"
        with self.assertRaisesRegex(ValueError, "WEB_BIND_BUILD_PIN"):
            self.derive(web={**self.web, M.WEB_MANIFEST: M.canonical(altered)})

    def test_runtime_bytes_membership_and_pins_refused(self):
        for name in self.before:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.derive(before={**self.before, name: self.before[name] + b" "})
        with self.assertRaises(ValueError):
            self.derive(before={**self.before, "unexpected.js": b"extra"})
        with self.assertRaisesRegex(ValueError, "WEB_BIND_RUNTIME_PIN"):
            self.derive(expected_runtime_pins={"manifest": "f" * 64, "template": self.pins["template"]})

    def repin(self, before):
        manifest = M.decode(before[M.MANIFEST])
        manifest["files"] = {n: M.pin(b) for n, b in before.items() if n != M.MANIFEST}
        manifest["newTemplateSha256"] = M.sha(before[M.TEMPLATE])
        before[M.MANIFEST] = M.canonical(manifest)
        return before, D.runtime_pins(before)

    def test_ambiguous_or_missing_start_anchor_refused_even_with_updated_parent_pin(self):
        for replacement in (b"# none", self.before[M.START] + self.before[M.START]):
            before, pins = self.repin({**self.before, M.START: replacement})
            with self.assertRaisesRegex(ValueError, "WEB_BIND_START_ANCHOR"):
                self.derive(before=before, expected_runtime_pins=pins)

    def test_new_origin_or_broadened_web_mount_refused(self):
        template = M.decode(self.before[M.TEMPLATE])
        mount = next(m for m in template["compose"]["services"]["edge"]["volumes"] if m["target"] == "/candidate-management-web")
        mount["read_only"] = False
        before, pins = self.repin({**self.before, M.TEMPLATE: M.canonical(template)})
        with self.assertRaisesRegex(ValueError, "WEB_BIND_MOUNT"):
            self.derive(before=before, expected_runtime_pins=pins)
        web = M.decode(self.before["management-web/" + M.WEB_MANIFEST])
        web["origin"] = "https://unapproved.example"
        before, pins = self.repin({**self.before, "management-web/" + M.WEB_MANIFEST: M.canonical(web)})
        with self.assertRaisesRegex(ValueError, "WEB_BIND_OLD_ORIGIN"):
            self.derive(before=before, expected_runtime_pins=pins)

    def test_already_bound_runtime_rejected_without_modifying_inputs(self):
        before = dict(self.before)
        web = dict(self.web)
        with self.assertRaisesRegex(ValueError, "WEB_BIND_ALREADY_BOUND"):
            self.derive(before=self.after, expected_runtime_pins=D.runtime_pins(self.after))
        self.assertEqual(before, self.before)
        self.assertEqual(web, self.web)

    def test_generated_runtime_reader_accepts_new_template(self):
        with tempfile.TemporaryDirectory(prefix="management-runtime-") as directory:
            p = Path(directory)
            for name in ("linux-runtime.py", "linux-runtime-template.json"):
                (p / name).write_bytes(self.after["runtime/" + name])
            scope = {"__file__": str(p / "linux-runtime.py"), "__name__": "isolated_runtime"}
            exec(compile(self.after[M.READER], str(p / "linux-runtime.py"), "exec"), scope)
            loaded = scope["load_template"]()
            self.assertEqual(loaded, M.decode(self.after[M.TEMPLATE]))
            (p / "linux-runtime-template.json").write_bytes(self.before[M.TEMPLATE])
            with self.assertRaisesRegex(Exception, "RUNTIME_TEMPLATE_MISMATCH"):
                scope["load_template"]()

    def test_actual_mount_validator_accepts_new_files_and_rejects_tampering(self):
        source = self.after[M.START].decode()
        begin = source.index("SPEC = importlib.util.spec_from_file_location(")
        end = source.index("FRAME_LIMIT =", begin)
        scope = {"__file__": "/not-installed/linux-start.py", "DOCKER": types.SimpleNamespace(resource_id=lambda value: value)}
        exec(compile(source[:begin] + source[end:], "<actual-start-validator>", "exec"), scope)
        service = copy.deepcopy(M.decode(self.after[M.TEMPLATE])["compose"]["services"]["edge"])
        service["volumes"] = [m for m in service["volumes"] if m["target"] == "/candidate-management-web"]
        container = {"Id": "1" * 64, "Mounts": [{"Destination": "/candidate-management-web", "Type": "bind",
                     "RW": False, "Source": M.DESTINATION + "/management-web"}]}
        content = {n.removeprefix("management-web/"): b for n, b in self.after.items() if n.startswith("management-web/")}
        calls = []
        def cp(args):
            self.assertEqual(args[:2], ["container", "cp"])
            name = args[2].split("/candidate-management-web/", 1)[1]
            calls.append(name)
            stream = io.BytesIO()
            with tarfile.open(fileobj=stream, mode="w") as archive:
                member = tarfile.TarInfo(Path(name).name); member.size = len(content[name])
                archive.addfile(member, io.BytesIO(content[name]))
            return stream.getvalue()
        scope["inspect_public_mounts"](cp, container, service, [])
        self.assertEqual(set(calls), set(content))
        content["index.html"] += b" "
        with self.assertRaisesRegex(scope["StartError"], "START_MOUNT_FILE"):
            scope["inspect_public_mounts"](cp, container, service, [])

    def test_real_http_serving_pinned_artifact_deep_links_hidden_paths_and_tamper(self):
        # Real Node HTTP on loopback, actual existing loadManagementWeb; no auth/database or browser claims.
        with tempfile.TemporaryDirectory(prefix="management-http-") as directory:
            p = Path(directory)
            for name, raw in self.after.items():
                if name.startswith("management-web/"):
                    target = p / name.removeprefix("management-web/")
                    target.parent.mkdir(parents=True, exist_ok=True); target.write_bytes(raw)
            program = """
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile,writeFile} from 'node:fs/promises';
import {loadManagementWeb} from './ops/management/web-assets.mjs';
const [directory,pin]=process.argv.slice(1);
const serve=await loadManagementWeb(directory,pin,'https://staging.fcztcx.com');
const server=createServer((req,res)=>{if(!serve(req,res)){res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
 const base='http://127.0.0.1:'+server.address().port;
 for(const path of ['/manage/platform/ai-experience','/manage/platform/users']){
  const r=await fetch(base+path);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(await r.text(),await readFile(directory+'/index.html','utf8'));
 }
 const manifest=JSON.parse(await readFile(directory+'/management-web-manifest.json','utf8'));
 const targets=manifest.files.filter(f=>/AiExperienceSettings.*\\.js$|UserManagement.*\\.js$/.test(f.path));
 assert.equal(targets.length,2);
 for(const file of targets){
  const r=await fetch(base+'/manage/'+file.path);assert.equal(r.status,200);
  assert.equal(await r.text(),await readFile(directory+'/'+file.path,'utf8'));
 }
 for(const path of ['/manage/.vite/manifest.json','/manage/management-web-manifest.json','/manage/assets/missing.js'])
  assert.equal((await fetch(base+path)).status,404);
 assert.equal((await fetch(base+'/manage/',{method:'POST'})).status,405);
 await writeFile(directory+'/index.html','tampered');
 await assert.rejects(loadManagementWeb(directory,pin,'https://staging.fcztcx.com'),/WEB_FILE_MISMATCH/);
 console.log('actual-management-http-verified');
} finally {await new Promise(resolve=>server.close(resolve));}
"""
            r = subprocess.run(["node", "--input-type=module", "-e", program, str(p),
                                M.sha(self.after["management-web/" + M.WEB_MANIFEST])],
                               cwd=ROOT, text=True, encoding="utf-8", capture_output=True, timeout=30)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertIn("actual-management-http-verified", r.stdout)


if __name__ == "__main__":
    unittest.main()
