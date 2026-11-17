"""Local derivation regression over the exact previous 110-file runtime."""
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("launch_runtime_derive", Path(__file__).with_name("runtime-derive.py"))
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)
SOURCE = "de4d5d79092395dab8ed625f12ac5125c8773725"
# Synthetic IDs exercise pure byte derivation only, never Docker or a running service.
API = "sha256:" + "a" * 64
AGENT = "sha256:" + "b" * 64


class RuntimeDerivationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.before = M.read_runtime(ROOT / ".tmp/creation-display-release-20261111-v1/runtime", M.LOCAL_PINS)
        program = """import {aiExperienceReleaseMigrations as ledger} from './server/candidates/ai-experience-release-migrations.ts';
console.log(JSON.stringify(ledger.map(({id,checksum})=>({id,checksum}))));"""
        cls.ledger = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", program], cwd=ROOT, text=True))
        cls.after = cls.derive()

    @classmethod
    def derive(cls, before=None, pins=None, **overrides):
        options = dict(source_commit=SOURCE, api_image=API, agent_image=AGENT, ledger=cls.ledger)
        options.update(overrides)
        return M.derive_runtime(before or cls.before, pins or M.LOCAL_PINS, **options)

    def test_complete_runtime_has_only_ledger_and_explicit_journal_control_added(self):
        self.assertEqual(len(self.before), 110)
        self.assertEqual(set(self.after) - set(self.before), {M.LEDGER_FILE, M.JOURNAL_CONTROL_FILE})
        manifest = M.decode(self.after[M.MANIFEST])
        self.assertEqual(set(manifest["files"]), set(self.after) - {M.MANIFEST})
        for name, expected in manifest["files"].items():
            self.assertEqual(M.pin(self.after[name]), expected, name)
        self.assertEqual(manifest["schema"], M.NEW_SCHEMA)
        self.assertFalse(manifest["deploymentReady"])
        self.assertFalse(manifest["launch0149Release"]["migrationExecuted"])
        self.assertFalse(manifest["launch0149Release"]["policyPublished"])

    def test_journal_is_required_private_persistent_and_key_readonly_without_auto_creation(self):
        template = M.decode(self.after[M.TEMPLATE])
        api = template["compose"]["services"]["api"]
        self.assertEqual({k: api["environment"][k] for k in M.JOURNAL_ENV}, M.JOURNAL_ENV)
        self.assertEqual(api["volumes"][-2:], M.JOURNAL_MOUNTS)
        self.assertEqual(api["volumes"][-2]["source"], "/var/lib/ido-account-deletion/" + M.ID + "/journal")
        self.assertEqual(api["volumes"][-1]["source"], "/etc/ido-account-deletion/" + M.ID + "/key")
        self.assertFalse(api["volumes"][-2]["read_only"])
        self.assertTrue(api["volumes"][-1]["read_only"])
        for mount in api["volumes"][-2:]:
            self.assertFalse(mount["bind"]["create_host_path"])
        self.assertEqual(api["user"], "1000:1000")
        self.assertNotIn("--initialize-baseline", self.after[M.PREFIX + "api-start.mjs"].decode())
        manifest = M.decode(self.after[M.MANIFEST])["launch0149Release"]["accountDeletionRecovery"]
        self.assertFalse(manifest["keyIncluded"])
        self.assertFalse(manifest["automaticInitialization"])
        self.assertFalse(manifest["coverageVerified"])
        self.assertEqual(manifest["controlSha256"], M.sha(self.after[M.JOURNAL_CONTROL_FILE]))

    def test_actual_linux_journal_reader_and_explicit_init_fail_closed(self):
        # Networkless disposable tmpfs, synthetic in-container key only. No host credentials or DB.
        image = "sha256:a9f5f7c91a432850b2a8a7797adf5eadb6c733ceed61167806cee7ea7fbc29df"
        args = ["C:/Program Files/Docker/Docker/resources/bin/docker.exe", "--context", "desktop-linux",
                "run", "--rm", "-i", "--pull=never", "--network=none", "--read-only", "--user=1000:1000",
                "--cap-drop=ALL", "--security-opt=no-new-privileges", "--memory=256m", "--pids-limit=64",
                "--tmpfs", "/var/lib/ido-account-deletion:rw,uid=1000,gid=1000,mode=700,size=8m",
                "--tmpfs", "/run/ido-account-deletion:rw,uid=1000,gid=1000,mode=700,size=1m",
                "--mount", "type=bind,source=" + ROOT.as_posix() + ",target=/app,readonly",
                "--entrypoint=node", image, "--test-reporter=tap", "/app/ops/launch-release-20261112/test_journal_control.mjs"]
        api = M.decode(self.after[M.TEMPLATE])["compose"]["services"]["api"]
        result = subprocess.run(args, input=json.dumps(api["environment"]), text=True, encoding="utf-8",
                                capture_output=True, timeout=45, check=False)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("# fail 0", result.stdout)
        self.assertIn("actual-derived-runtime-journal-verified", result.stdout)

    def test_inputs_are_not_mutated(self):
        original = M.read_runtime(ROOT / ".tmp/creation-display-release-20261111-v1/runtime", M.LOCAL_PINS)
        self.assertEqual(self.before, original)
        self.assertEqual(M.capture_ledger(self.ledger), self.ledger)

    def test_template_reverses_exactly_except_authorized_changes(self):
        before = M.decode(self.before[M.TEMPLATE])
        after = M.decode(self.after[M.TEMPLATE])
        for name in ("identity", "identity-db", "app-db", "edge"):
            expected = M.decode(M.canonical(before["compose"]["services"][name]).replace(M.BEFORE.encode(), M.AFTER.encode()))
            if name in ("app-db", "identity-db"):
                user = expected["environment"]["POSTGRES_USER"]
                expected["healthcheck"]["test"] = ["CMD-SHELL", f"pg_isready -U {user} -d postgres"]
            self.assertEqual(after["compose"]["services"][name], expected, name)
        for key in ("networks", "volumes", "credentials", "realm", "lifecycle", "target", "origin"):
            self.assertEqual(after[key], before[key], key)
        old_env = before["compose"]["services"]["api"]["environment"]
        new_env = after["compose"]["services"]["api"]["environment"]
        changed = {k for k in set(old_env) | set(new_env) if old_env.get(k) != new_env.get(k)}
        self.assertEqual(changed, {"APP_RELEASE_SHA", "APP_SCHEMA_VERSION", "AI_SERVICE_MODE",
                                 "CANDIDATE_DESIGNER_ORDER_HOST_PROFILE", "CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE",
                                 "DESIGNER_DEPLOYMENT_CONTRACT_SHA256", *M.JOURNAL_ENV})
        self.assertEqual(new_env["CANDIDATE_PRIVATE_OPERATIONS_SCOPE"], old_env["CANDIDATE_PRIVATE_OPERATIONS_SCOPE"])
        self.assertEqual(new_env["AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED"], "false")
        self.assertEqual(new_env["AI_SERVICE_MODE"], "internal-test")
        self.assertEqual(after["compose"]["services"]["agent"]["environment"],
                         {**before["compose"]["services"]["agent"]["environment"], "AI_SERVICE_MODE": "internal-test"})

    def test_contract_exact_serialization_and_launcher_digest(self):
        template = M.decode(self.after[M.TEMPLATE])
        env = template["compose"]["services"]["api"]["environment"]
        expected = {"format": "ido-designer-edge-contract-v1", "sourceCommit": SOURCE,
                    "submissionScope": env["CANDIDATE_PRIVATE_OPERATIONS_SCOPE"], "schema": M.NEW_SCHEMA,
                    "api": {"host": "0.0.0.0", "port": 8787, "publishedPorts": []},
                    "edge": {"host": "127.0.0.1", "port": 18443, "admission": "required"}}
        raw = self.after[M.PREFIX + "designer-deployment-contract.json"]
        self.assertEqual(raw, json.dumps(expected, separators=(",", ":")).encode())
        self.assertEqual(M.sha(raw), env["DESIGNER_DEPLOYMENT_CONTRACT_SHA256"])
        for row in template["launchers"]:
            self.assertEqual(M.pin(self.after[M.PREFIX + row["name"]]), {k: row[k] for k in ("bytes", "sha256")})

    def test_actual_mounted_binder_accepts_new_host_and_rejects_old_schema(self):
        env = M.decode(self.after[M.TEMPLATE])["compose"]["services"]["api"]["environment"]
        # The actual startup frame supplies these credentials before the mounted binder.
        # Synthetic values are parsed locally; no database/storage connection is attempted.
        env.update(DATABASE_URL="postgresql://synthetic:synthetic@localhost:5432/synthetic",
                   AGENT_APP_OSS_ACCESS_KEY_ID="syntheticAccessKey",
                   AGENT_APP_OSS_SECRET_ACCESS_KEY="syntheticSecretKey000000000000000")
        binder = self.after[M.PREFIX + "designer-bind-resources.mjs"].decode().replace(
            "'/app/server/candidates/designer-order-offline-check.ts'",
            json.dumps((ROOT / "server/candidates/designer-order-offline-check.ts").as_uri()))
        program = """import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs';
import {selectDesignerOrderHostProfile} from './server/candidates/designer-order-host-profile.ts';
const {env,binder}=JSON.parse(readFileSync(0,'utf8'));
const {bindDesignerOrderResources}=await import('data:text/javascript;base64,'+Buffer.from(binder).toString('base64'));
const bound=bindDesignerOrderResources(env),result=selectDesignerOrderHostProfile(bound);
assert.equal(result.id,'display-products-0149'); assert.equal(result.schema,'0149_ai_experience_admission');
assert.equal(bound.DESIGNER_ORDERS_STORAGE_IDENTITY,env.AGENT_APP_STORAGE_IDENTITY);
assert.throws(()=>bindDesignerOrderResources({...env,APP_SCHEMA_VERSION:'0148_display_payload_erasure_candidate'}));
assert.throws(()=>bindDesignerOrderResources({...env,CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:'display-products-0148'}));
assert.throws(()=>bindDesignerOrderResources({...env,DESIGNER_ORDERS_STORAGE_IDENTITY:'oss-v1:'+'a'.repeat(64)}));
console.log('0149-mounted-binder-host-accepted-mismatches-rejected');"""
        result = subprocess.run(["node", "--input-type=module", "-e", program],
                                input=json.dumps({"env": env, "binder": binder}), cwd=ROOT,
                                text=True, capture_output=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("0149-mounted-binder-host-accepted-mismatches-rejected", result.stdout)

    def test_actual_admission_pair_is_internal_and_rejects_public_mismatch(self):
        services = M.decode(self.after[M.TEMPLATE])["compose"]["services"]
        program = """import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs';
import {loadAiServiceAdmission,assertAiServiceRuntimePair} from './server/candidates/ai-service-admission.ts';
const {api,agent}=JSON.parse(readFileSync(0,'utf8')), admission=loadAiServiceAdmission(api);
assert.equal(admission.mode,'internal-test'); assertAiServiceRuntimePair(api,agent,admission);
assert.throws(()=>assertAiServiceRuntimePair(api,{...agent,AI_SERVICE_MODE:'public'},admission));
assert.throws(()=>assertAiServiceRuntimePair({...api,AI_SERVICE_READINESS_SHA256:'a'.repeat(64)},agent,admission));
console.log('internal-pair-verified');"""
        result = subprocess.run(["node", "--input-type=module", "-e", program],
                                input=json.dumps({k: services[k]["environment"] for k in ("api", "agent")}),
                                cwd=ROOT, text=True, capture_output=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("internal-pair-verified", result.stdout)

    def test_ledger_is_actual_api_ledger_and_not_a_migration_receipt(self):
        value = M.decode(self.after[M.LEDGER_FILE])
        self.assertEqual(value["ledger"], self.ledger)
        self.assertEqual(M.sha(M.canonical(value["ledger"][:-1])), M.OLD_LEDGER_SHA256)
        self.assertEqual(M.sha(M.canonical(value["ledger"])), M.NEW_LEDGER_SHA256)
        self.assertFalse(value["migrationExecuted"])
        self.assertFalse(value["policyPublished"])

    def test_edge_web_identity_and_payment_resources_remain_byte_equal(self):
        for name in self.before:
            if name.startswith("management-web/") or name.endswith((
                    "remote-edge.mjs", "ido-native-auth.jar", "ido-native-setup.json",
                    "agent-start.py", "linux-ai-credentials.py", "service-start.sh")):
                self.assertEqual(self.after[name], self.before[name], name)
        for name in self.before:
            if name.startswith("operations/"):
                self.assertEqual(self.after[name], self.before[name].replace(M.BEFORE.encode(), M.AFTER.encode()), name)

    def test_actual_runtime_reader_loads_new_template_and_rejects_tampering(self):
        with tempfile.TemporaryDirectory(prefix="launch-runtime-test-", dir=ROOT / ".tmp") as folder:
            directory = Path(folder)
            for name in ("linux-runtime.py", "linux-runtime-template.json"):
                (directory / name).write_bytes(self.after["runtime/" + name])
            code = compile((directory / "linux-runtime.py").read_bytes(), str(directory / "linux-runtime.py"), "exec")
            module = {"__file__": str(directory / "linux-runtime.py"), "__name__": "test_runtime"}
            exec(code, module)
            template = module["load_template"]()
            self.assertEqual(template["compose"]["services"]["api"]["image"], API)
            self.assertEqual(template["compose"]["services"]["agent"]["image"], AGENT)
            value = copy.deepcopy(template)
            value["compose"]["services"]["api"]["environment"]["APP_SCHEMA_VERSION"] = M.OLD_SCHEMA
            (directory / "linux-runtime-template.json").write_bytes(M.canonical(value))
            with self.assertRaisesRegex(Exception, "RUNTIME_TEMPLATE_MISMATCH"):
                module["load_template"]()

    def test_missing_extra_or_changed_baseline_files_refused(self):
        for operation in ("missing", "extra", "changed"):
            with self.subTest(operation=operation):
                bad = dict(self.before)
                if operation == "missing":
                    del bad[M.PREFIX + "api-start.mjs"]
                elif operation == "extra":
                    bad["unexpected.txt"] = b"unexpected"
                else:
                    bad[M.PREFIX + "api-start.mjs"] += b" "
                with self.assertRaisesRegex(ValueError, "LAUNCH_BASELINE_FILE"):
                    self.derive(before=bad)

    def test_changed_manifest_or_template_refused(self):
        for name in (M.MANIFEST, M.TEMPLATE):
            with self.subTest(name=name):
                with self.assertRaisesRegex(ValueError, "LAUNCH_BASELINE_PIN_CHANGED"):
                    self.derive(before={**self.before, name: self.before[name] + b" "})

    def test_invalid_image_or_source_refused(self):
        for options in ({"source_commit": "HEAD"}, {"api_image": "latest"},
                        {"agent_image": "registry/image:tag"}, {"source_commit": "a" * 39}):
            with self.subTest(options=options), self.assertRaises(ValueError):
                self.derive(**options)

    def test_unchanged_image_pair_refused(self):
        services = M.decode(self.before[M.TEMPLATE])["compose"]["services"]
        for options in ({"api_image": services["api"]["image"]}, {"agent_image": services["agent"]["image"]}):
            with self.subTest(options=options), self.assertRaisesRegex(ValueError, "LAUNCH_NEW_IMAGE_PAIR_REQUIRED"):
                self.derive(**options)

    def test_ledger_missing_reordered_corrupt_or_extra_refused(self):
        examples = [self.ledger[:-1], [*self.ledger, self.ledger[-1]]]
        reordered = copy.deepcopy(self.ledger)
        reordered[1], reordered[2] = reordered[2], reordered[1]
        examples.append(reordered)
        changed = copy.deepcopy(self.ledger)
        changed[0]["checksum"] = "0" * 64
        examples.append(changed)
        changed = copy.deepcopy(self.ledger)
        changed[-1]["checksum"] = "0" * 64
        examples.append(changed)
        for value in examples:
            with self.subTest(length=len(value)), self.assertRaisesRegex(ValueError, "LAUNCH_LEDGER"):
                self.derive(ledger=value)

    def test_duplicate_json_and_unsafe_member_names_refused(self):
        with self.assertRaisesRegex(ValueError, "LAUNCH_DUPLICATE_JSON_KEY"):
            M.decode(b'{"schema":1,"schema":2}')
        for name in ("../escape", "/absolute", "x/../y", "x\\y", "C:/file", "x//y"):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, "LAUNCH_PATH_INVALID"):
                M.safe_name(name)


if __name__ == "__main__":
    unittest.main()

