"""Real local API/Agent/edge startup for 0149; synthetic dependencies, no provider calls.

Consumes actual local image receipts. Reuses the existing simple startup fixture's
full/launch_api helpers, not the historic nested release derivation/controllers.
"""
import argparse
import ast
import base64
from datetime import datetime, timezone
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
import types
import uuid

ROOT = Path(__file__).resolve().parents[2]
DOCKER = "C:/Program Files/Docker/Docker/resources/bin/docker.exe"
CONTEXT = "desktop-linux"
LABEL = "io.ido.launch0149.local-rehearsal"
OLD_LABEL = "io.ido.cover.local-rehearsal=20261110"
BASE_FIXTURE = ROOT / "ops/crowdfunding-cover-20261110/rehearse-startup.py"
BASE_RUNTIME = ROOT / ".tmp/creation-display-release-20261111-v1/runtime"
BASE_SEALED = ROOT / ".tmp/creation-display-release-20261111-v1/sealed"
ROUTE_NAMES = ("checkout_health", "account_deletion_health", "unified_route_health", "material_edge_health",
               "recommendation_health", "management_domain_health", "mainline_route_health", "customization_health",
               "photo_route_health", "viewing_history_health", "crowdfunding_health", "model_card_edge_health")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


D = load("launch0149_runtime", Path(__file__).with_name("runtime-derive.py"))
P = load("launch0149_images", Path(__file__).with_name("prepare-images.py"))
M = load("launch0149_management", Path(__file__).with_name("management-web-derive.py"))


def require(ok, code):
    D.require(ok, code)


def write_new(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as stream:
        stream.write(data)


class Rehearsal:
    def __init__(self, receipt_path, management_build):
        require(sys.platform == "win32", "LOCAL_WINDOWS_FIXTURE_ONLY")
        receipt_path = receipt_path.resolve(strict=True)
        require(receipt_path.is_relative_to((ROOT / ".tmp").resolve()), "LOCAL_RECEIPT_REQUIRED")
        self.receipt_raw = receipt_path.read_bytes()
        self.receipt = D.decode(self.receipt_raw)
        require(self.receipt["status"] == "launch-images-built-local-only"
                and self.receipt["serverChanged"] is False and self.receipt["hostPins"] is False,
                "LOCAL_IMAGE_RECEIPT_REQUIRED")
        require(set(self.receipt.get("localImageTags", {})) == {"api", "agent"}, "LOCAL_PERSISTENT_ARTIFACT_TAGS_REQUIRED")
        self.management_build = management_build.resolve(strict=True)
        require(self.management_build.is_relative_to((ROOT / ".tmp").resolve()), "LOCAL_MANAGEMENT_BUILD_REQUIRED")
        require(self.receipt["sourceCommit"] == M.SOURCE_COMMIT, "LOCAL_FIXED_SOURCE_REQUIRED")
        self.session = uuid.uuid4().hex
        self.prefix = "ido-launch0149-" + self.session[:12]
        self.work = ROOT / ".tmp" / self.prefix
        self.work.mkdir(exist_ok=False)
        self.runtime = self.work / "runtime"
        self.fixture = self.work / "startup-fixture"
        self.fixture.mkdir()
        self.observations = []
        self.checks = []
        self.tags = {}
        self.processes = []
        self.fixture_image = None
        # Select a known local named pipe explicitly; ignore ambient DOCKER_HOST.
        context = subprocess.run([DOCKER, "context", "inspect", CONTEXT], capture_output=True, check=True, env=P.local_docker_env())
        value = D.decode(context.stdout)[0]
        require(value["Endpoints"]["docker"]["Host"] in (
            "npipe:////./pipe/dockerDesktopLinuxEngine", "npipe:////./pipe/docker_engine"), "NONLOCAL_DOCKER_REFUSED")
        self.h = load("launch0149_base_fixture_" + self.session, BASE_FIXTURE)
        self.h.W, self.h.R, self.h.S, self.h.F = self.work, self.runtime, BASE_SEALED, self.fixture
        self.h.PREFIX = self.prefix
        self.h.NET = self.prefix + "-net"
        self.h.API = self.receipt["apiImage"]
        self.h.call = self.call
        self.h.start = self.start
        self.base_create = self.h.create
        self.h.create = self.create

    def create(self, role, image, args, env=None, extra=None):
        if role == "api":
            require(all(env.get(key) == value for key, value in D.JOURNAL_ENV.items()), "LOCAL_API_JOURNAL_ENV_REQUIRED")
            require(getattr(self, "journal", {}).get("explicitInitialization") is True, "LOCAL_API_JOURNAL_BASELINE_REQUIRED")
            extra = [*(extra or []), *self.journal_mounts]
        return self.base_create(role, image, args, env, extra)

    def call(self, args, data=None, timeout=180, check=True):
        args = [a.replace(OLD_LABEL, LABEL + "=" + self.session) for a in args]
        if args and args[0] in ("run", "create"):
            network = next((a.split("=", 1)[1] for a in args if a.startswith("--network=")), None)
            if network is None and "--network" in args:
                network = args[args.index("--network") + 1]
            require(network in ("none", self.h.NET), "LOCAL_CONTAINER_NETWORK_REQUIRED")
            require(not any(a in ("-p", "-P", "--publish", "--publish-all", "--add-host")
                            or a.startswith(("--publish=", "--add-host=")) for a in args),
                    "LOCAL_CONTAINER_PUBLISHED_PORT_REFUSED")
            if network != "none":
                identity = D.decode(self.run(["network", "inspect", network]))[0]
                require(identity["Internal"] is True and identity["Labels"].get(LABEL) == self.session,
                        "LOCAL_CONTAINER_NETWORK_NOT_OWNED_INTERNAL")
            if "--pull=never" not in args:
                args[1:1] = ["--pull=never"]
            if LABEL + "=" + self.session not in args:
                args[1:1] = ["--label", LABEL + "=" + self.session]
        if args and args[0] == "build":
            require("--network=none" in args and "--pull=false" in args, "LOCAL_BUILD_REQUIRED")
            args[1:1] = ["--builder=" + CONTEXT, "--label", LABEL + "=" + self.session]
        command = P.local_docker_command(*args) if args and args[0] == "build" else [DOCKER, "--context", CONTEXT, *args]
        result = subprocess.run(command, input=data, env=P.local_docker_env(),
                                capture_output=True, timeout=timeout)
        if check and result.returncode:
            raise RuntimeError("LOCAL_DOCKER_FAILED " + " ".join(args[:3]) + "\n"
                               + result.stderr.decode(errors="replace")[-5000:]
                               + result.stdout.decode(errors="replace")[-2000:])
        if result.returncode == 0 and args and args[0] == "tag":
            require(args[2].startswith(self.prefix + "-"), "LOCAL_TAG_SCOPE")
            self.tags[args[2]] = args[1]
        if result.returncode == 0 and args and args[0] == "build":
            tag = args[args.index("-t") + 1]
            require(tag.startswith(self.prefix + "-"), "LOCAL_TAG_SCOPE")
            self.tags[tag] = None
        return result

    def run(self, args, data=None, **kwargs):
        return self.call(args, data, **kwargs).stdout

    def start(self, name, data=b""):
        with (self.fixture / (name + ".stdout")).open("wb") as stdout, (self.fixture / (name + ".stderr")).open("wb") as stderr:
            process = subprocess.Popen([DOCKER, "--context", CONTEXT, "start", "-ai", name],
                                       stdin=subprocess.PIPE, stdout=stdout, stderr=stderr, env=P.local_docker_env())
        process.stdin.write(data)
        process.stdin.close()
        self.processes.append(process)
        return process

    def inspect_image(self, image):
        require(re.fullmatch(r"sha256:[a-f0-9]{64}", image) is not None, "LOCAL_IMAGE_DIGEST_REQUIRED")
        value = D.decode(self.run(["image", "inspect", image]))[0]
        require(value["Id"] == image and value["Os"] == "linux" and value["Architecture"] == "amd64",
                "LOCAL_CACHED_IMAGE_REQUIRED")
        return value

    def derive(self):
        for image in (self.receipt["apiImage"], self.receipt["agentImage"], self.h.PG):
            self.inspect_image(image)
        for role in ("api", "agent"):
            item = self.inspect_image(self.receipt[role + "Image"])
            require(self.receipt["localImageTags"][role] in item["RepoTags"], "LOCAL_ARTIFACT_TAG_MISMATCH")
        program = "import {aiExperienceReleaseMigrations as m} from '/app/server/candidates/ai-experience-release-migrations.ts';console.log(JSON.stringify(m.map(({id,checksum})=>({id,checksum}))));"
        self.ledger = D.decode(self.run(["run", "--rm", "--network=none", "--read-only", "--user=1000:1000",
                                      "--entrypoint=node", self.h.API, "--input-type=module", "-e", program]))
        self.files = D.derive_runtime(D.read_runtime(BASE_RUNTIME, D.LOCAL_PINS), D.LOCAL_PINS,
                                     source_commit=self.receipt["sourceCommit"], api_image=self.h.API,
                                     agent_image=self.receipt["agentImage"], ledger=self.ledger)
        self.web_files = M.read_regular_tree(self.management_build / "web")
        source = (self.management_build / "source/purchase-source-manifest.json").read_bytes()
        self.files = M.derive_management_web(self.files, self.web_files, source,
                                             source_commit=self.receipt["sourceCommit"],
                                             expected_runtime_pins=D.runtime_pins(self.files))
        for name, raw in self.files.items():
            write_new(self.runtime / name, raw)
        write_new(self.fixture / "ledger.json", D.canonical(self.ledger))
        self.h.T = D.decode(self.files[D.TEMPLATE])["compose"]["services"]
        self.inspect_image(self.h.T["edge"]["image"])
        self.checks.append("actual-image-0149-ledger-runtime-derived")
        self.checks.append("same-fixed-source-management-web-runtime-bound")

    def journal_control(self, mode, check=True):
        arguments = ["run", "--rm", "--network=none", "--read-only", "--user=1000:1000",
                     "--cap-drop=ALL", "--security-opt=no-new-privileges", *self.journal_mounts,
                     *self.h.bind(self.runtime / D.JOURNAL_CONTROL_FILE, "/journal-control.mjs")]
        for key, value in D.JOURNAL_ENV.items():
            arguments.extend(["--env", key + "=" + value])
        return self.call([*arguments, "--entrypoint=node", self.h.API, "/journal-control.mjs", mode], check=check)

    def prepare_journal(self):
        self.journal_volume = self.prefix + "-deletion-journal"
        self.key_volume = self.prefix + "-deletion-journal-key"
        for name in (self.journal_volume, self.key_volume):
            self.run(["volume", "create", "--label", LABEL + "=" + self.session, name])
        journal_mount = f"type=volume,source={self.journal_volume},target={D.JOURNAL_ENV['ACCOUNT_DELETION_JOURNAL_DIRECTORY']}"
        key_mount = f"type=volume,source={self.key_volume},target=/run/ido-account-deletion"
        self.journal_mounts = ["--mount", journal_mount, "--mount", key_mount + ",readonly"]
        # Linux-owned metadata, fresh random synthetic key never in env, stdout or host artifacts.
        provision = """const fs=require('node:fs'),crypto=require('node:crypto');
const root='/var/lib/ido-account-deletion/journal',dir='/run/ido-account-deletion',key=dir+'/key';
if(fs.readdirSync(root).length||fs.readdirSync(dir).length)throw Error('JOURNAL_FIXTURE_NOT_EMPTY');
fs.chmodSync(root,0o700);fs.chownSync(root,1000,1000);fs.chmodSync(dir,0o755);
fs.writeFileSync(key,crypto.randomBytes(32).toString('base64'),{flag:'wx',mode:0o400});fs.chownSync(key,1000,1000);
console.log('SYNTHETIC_JOURNAL_STORAGE_READY');"""
        self.run(["run", "--rm", "--network=none", "--read-only", "--user=0:0", "--cap-drop=ALL", "--cap-add=CHOWN",
                  "--security-opt=no-new-privileges", "--mount", journal_mount, "--mount", key_mount,
                  "--entrypoint=node", self.h.API, "-e", provision])
        refusal = self.journal_control("--check", check=False)
        require(refusal.returncode == 1 and D.decode(refusal.stderr).get("code") == "DELETION_RECOVERY_BASELINE_REQUIRED",
                "LOCAL_MISSING_JOURNAL_BASELINE_NOT_REFUSED")
        # The new source preserves the prior optional loader contract. The new runtime is mandatory.
        legacy = """import assert from 'node:assert/strict';
import {loadAccountDeletionRecovery as load} from '/app/server/candidates/account-deletion-recovery-runtime.ts';
const db=new Proxy({},{get(){throw Error('UNEXPECTED_DATABASE_ACCESS');}});
assert.equal(load({},db),undefined);assert.throws(()=>load({ACCOUNT_DELETION_RECOVERY_REQUIRED:'true'},db),/DELETION_RECOVERY_CONFIGURATION_INVALID/);
console.log('LEGACY_OPTIONAL_AND_NEW_REQUIRED_CONTRACT_PASSED');"""
        self.run(["run", "--rm", "--network=none", "--read-only", "--user=1000:1000", "--cap-drop=ALL",
                  "--entrypoint=node", self.h.API, "--input-type=module", "-e", legacy])
        initialized = D.decode(self.journal_control("--initialize-baseline").stdout)
        checked = D.decode(self.journal_control("--check").stdout)
        require(initialized["initialized"] is True and checked["initialized"] is False
                and initialized["coverage"] == checked["coverage"] and initialized["checkpoint"] == checked["checkpoint"],
                "LOCAL_JOURNAL_INITIALIZATION_NOT_PERSISTENT")
        self.journal = dict(missingBaselineRefused=True, explicitInitialization=True, legacyOptionalContractVerified=True,
                            scope=D.JOURNAL_SCOPE, baseline=checked, syntheticKey=True, keyIncluded=False,
                            hostProvisioningVerified=False, hostWriterQuiescenceVerified=False, hostBackupVerified=False)
        self.checks.append("journal-missing-baseline-refused-explicit-init-persistent-check")
        print("REAL_JOURNAL_EXPLICIT_BASELINE_VERIFIED", flush=True)

    def prepare(self):
        h = self.h
        for name in ("external.mjs", "seed-startup.mjs", "seed-catalog.sql", "check-web.mjs"):
            shutil.copyfile(ROOT / "ops/crowdfunding-cover-20261110/fixtures" / name, self.fixture / name)
        shutil.copyfile(ROOT / "ops/creation-review18-release-20261029/mobile-auth-install.sql", self.fixture / "mobile-auth-install.sql")
        shutil.copyfile(ROOT / "ops/crowdfunding-cover-20261110/fixtures/database.mjs", self.fixture / "database-baseline.mjs")
        # Apply the existing migration module against the installed, exact 0148 baseline.
        # This is a tmpfs-only DB. Public admission stays closed and no service has started yet.
        database = """import './database-baseline.mjs';
import assert from 'node:assert/strict'; import {randomUUID} from 'node:crypto'; import {readFile} from 'node:fs/promises';
import {createPostgresDatabase} from '/app/server/storage/postgres/database.ts';
import {planMigration0149,applyMigration0149} from '/app/ops/launch-readiness-20261111/migration0149.ts';
const db=createPostgresDatabase({connectionString:'postgresql://postgres:'+'1'.repeat(64)+'@app-db:5432/ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'});
try {
 const plan=await planMigration0149(db,randomUUID(),'require-installed');
 const result=await applyMigration0149(db,plan); assert.equal(result.status,'migration0149-applied');
 assert.deepEqual(result.migrationsApplied,['0149_ai_experience_admission']);
 const ledger=(await db.query('select id,checksum from app_schema_migrations order by id')).rows;
 assert.deepEqual(ledger,JSON.parse(await readFile('/fixture/ledger.json','utf8')));
 console.log(JSON.stringify({status:'local-real0148-to0149-migrated',ledgerRows:ledger.length,schema:result.schema,policyChanged:result.policyChanged}));
} finally {await db.close();}
"""
        write_new(self.fixture / "database.mjs", database.encode())
        h.run(["network", "create", "--internal", "--label", LABEL + "=" + self.session, h.NET])
        self.network_identity = D.decode(h.run(["network", "inspect", h.NET]))[0]
        require(self.network_identity["Internal"] is True, "LOCAL_NETWORK_NOT_INTERNAL")
        db = h.create("app-db", h.PG, ["/usr/local/bin/docker-entrypoint.sh", "postgres"],
                      dict(POSTGRES_DB=h.DB, POSTGRES_PASSWORD="1" * 64),
                      ["--user=postgres", "--tmpfs", "/var/lib/postgresql/data:rw,uid=999,gid=999,mode=700",
                       "--tmpfs", "/var/run/postgresql:rw,uid=999,gid=999,mode=755", "--tmpfs", "/tmp:rw"])
        h.run(["start", db])
        for _ in range(60):
            if h.call(["exec", db, "psql", "-U", "postgres", "-d", h.DB, "-Atc", "select 1"], check=False).returncode == 0:
                break
            time.sleep(.5)
        else:
            raise RuntimeError("LOCAL_DB_START_TIMEOUT")
        result = h.run(["run", "--rm", "--network", h.NET, "--read-only", "--user=1000:1000",
                        *h.bind(self.fixture, "/fixture"), *h.bind(BASE_SEALED, "/sealed"),
                        *h.bind(ROOT / "ido-ai-engine/backend/migrations", "/engine-migrations"),
                        "--entrypoint=node", h.API, "/fixture/database.mjs"])
        self.migration = next(D.decode(line) for line in reversed(result.splitlines()) if line.startswith(b'{"status":"local-real0148'))
        print(json.dumps(self.migration), flush=True)
        h.run(["exec", "-i", db, "psql", "-X", "-U", "postgres", "-d", h.DB, "-qAt", "-v", "ON_ERROR_STOP=1"],
              (self.fixture / "seed-catalog.sql").read_bytes())
        self.prepare_journal()
        release = self.runtime / "release" / h.ID
        agent = h.create("agent", self.receipt["agentImage"], ["python", "-I", "-B", "/candidate-start.py"],
                         h.T["agent"]["environment"], ["--user=1000:1000", *h.bind(release / "agent-start.py", "/candidate-start.py"),
                         *h.bind(release / "linux-ai-credentials.py", "/linux-ai-credentials.py")])
        h.start(agent, h.frame("agent"))
        for _ in range(100):
            response = h.call(["exec", agent, "python", "-c", "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/api/v1/health/ready').read().decode())"], check=False)
            if response.returncode == 0:
                self.agent_ready = D.decode(response.stdout)
                break
            if not D.decode(h.run(["inspect", agent]))[0]["State"]["Running"]:
                raise RuntimeError("LOCAL_AGENT_STOPPED " + h.run(["logs", agent]).decode(errors="replace")[-3000:])
            time.sleep(.5)
        else:
            raise RuntimeError("LOCAL_AGENT_READY_TIMEOUT")
        print("REAL_0149_AGENT_STARTED", flush=True)
        self.checks.append("real-0148-to0149-migration-and-agent-ready")

    def request(self, method, path, headers=None, limit=262144, api=True):
        program = """const https=require('node:https'),fs=require('node:fs'),x=JSON.parse(process.argv[1]);
const r=https.request({hostname:'127.0.0.1',servername:'staging.fcztcx.com',ca:fs.readFileSync('/fixture/ca.pem'),path:(x.api?'/mobile-candidate/app-api':'')+x.path,method:x.method,headers:{Host:'staging.fcztcx.com',Connection:'close','Accept-Encoding':'identity',...x.headers}},v=>{const b=[];v.on('data',x=>b.push(x));v.on('end',()=>console.log(JSON.stringify({status:v.statusCode,body:Buffer.concat(b).toString('base64'),cache:v.headers['cache-control']})));});r.setTimeout(20000,()=>r.destroy(Error('timeout')));r.on('error',e=>{console.error(e.code);process.exitCode=1});r.end(x.method==='POST'?'':undefined);"""
        value = D.decode(self.run(["exec", self.prefix + "-external", "node", "-e", program,
                                  json.dumps(dict(method=method, path=path, headers=headers or {}, api=api))]))
        raw = base64.b64decode(value["body"])
        require(len(raw) <= limit, "LOCAL_ROUTE_BODY_LIMIT")
        self.observations.append(dict(method=method, path=path, status=value["status"]))
        return value, raw

    def verify_routes(self):
        h = self.h
        require(self.request("GET", "/api/crowdfunding?filter=live&limit=1")[0]["status"] == 503, "LOCAL_GATE_NOT_CLOSED")
        manifest_path = "/api/agent-runtime/api/v1/mobile-contract/manifest"
        response, raw = self.request("GET", manifest_path)
        require(response["status"] == 200, "LOCAL_AGENT_MANIFEST_UNAVAILABLE")
        manifest = D.decode(raw)
        require(manifest["managed_service_admission"] == {"mode": "internal-test"}
                and manifest["real_user_traffic_allowed"] is False, "LOCAL_AGENT_ADMISSION_MISMATCH")
        # Exercise the actual API admission matcher against the live Agent response.
        program = "import {readFileSync} from 'node:fs';import {loadAiServiceAdmission,assertAgentServiceAdmission,assertAiServiceRuntimePair} from '/app/server/candidates/ai-service-admission.ts';const v=JSON.parse(readFileSync(0,'utf8')),a=loadAiServiceAdmission(process.env);assertAgentServiceAdmission(v.manifest,a);assertAiServiceRuntimePair(process.env,v.agent,a);console.log(JSON.stringify({mode:a.mode,profile:process.env.CANDIDATE_DESIGNER_ORDER_HOST_PROFILE,schema:process.env.APP_SCHEMA_VERSION}));"
        contract = D.decode(h.run(["exec", "-i", self.prefix + "-api", "node", "--input-type=module", "-e", program],
                                 D.canonical(dict(manifest=manifest, agent=h.T["agent"]["environment"]))))
        require(contract == dict(mode="internal-test", profile="display-products-0149", schema=D.NEW_SCHEMA), "LOCAL_API_PROFILE_MISMATCH")
        self.checks.append("live-api-agent-internal-admission-profile-match")
        for route, version in (("wearable-display", "wearable_display_v1"), ("vehicle-catalog-film", "vehicle_catalog_film_v1")):
            response, raw = self.request("GET", "/api/agent-runtime/api/v1/mobile-contract/" + route)
            require(response["status"] == 200 and D.decode(raw) == dict(version=version, available=True), "LOCAL_AGENT_CAPABILITY_MISSING")
        self.checks.append("live-agent-wearable-vehicle-capabilities")
        record = D.canonical(dict(executionId=h.ID, format="ido-ai-admission-v1", open=True)).decode() + "\n"
        h.run(["run", "--rm", "--network=none", "--user=0:0", "--cap-drop=ALL", "--mount",
               f"type=volume,source={self.prefix}-gate,target=/candidate-admission", "--entrypoint=node", h.T["edge"]["image"],
               "-e", "require('node:fs').writeFileSync('/candidate-admission/open.json',process.argv[1],{flag:'wx',mode:0o444})", record])
        # Import only the prior release's unchanged HTTP method nodes; no controller execution.
        raw = (BASE_SEALED / "switch.py").read_bytes()
        tree = ast.parse(raw)
        factory = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == "host_class")
        klass = next(n for n in factory.body if isinstance(n, ast.ClassDef))
        namespace = dict(require=require, json=json, re=re, D=types.SimpleNamespace(canonical=D.canonical),
                         CAPABILITIES=dict(contract="commerce-checkout-v2", direct=True, cart=True, submissionIntents=True))
        host = types.SimpleNamespace(runtimes={"after": {"manifest": D.decode(self.files[D.MANIFEST])}})
        host.https = lambda *a, **k: (lambda v: (v[0]["status"], v[1]))(self.request(*a, **k))
        host.https_cache = lambda *a, **k: (lambda v: (v[0]["status"], v[0].get("cache")))(self.request(*a, **k))
        methods = {n.name: n for n in klass.body if isinstance(n, ast.FunctionDef) and n.name in ROUTE_NAMES}
        require(set(methods) == set(ROUTE_NAMES), "LOCAL_SEALED_HTTP_CHECKS_MISSING")
        for name in ROUTE_NAMES:
            exec(compile(ast.Module(body=[methods[name]], type_ignores=[]), "sealed-http-checks", "exec"), namespace)
            types.MethodType(namespace[name], host)()
            self.checks.append(name)
        ready = D.decode(self.request("GET", "/api/health/ready")[1])
        require(ready["expectedSchemaVersion"] == D.NEW_SCHEMA and ready["databaseSchemaVersion"] == D.NEW_SCHEMA
                and ready["schemaCompatible"] is True and ready["agentApp"]["schema"] == D.NEW_SCHEMA,
                "LOCAL_HEALTH_0149_MISMATCH")
        self.checks.append("http-health-0149-ledger-and-managed-host")
        identifier = "00000000-0000-4000-8000-000000000000"
        for family in ("wearable", "vehicle-product"):
            paths = [(f"/api/ai/{family}/sources/{kind}/{identifier}/content", 401) for kind in ("work", "favorite", "cart")]
            paths += [(f"/api/ai/{family}/source-media/content", 401), (f"/api/ai/{family}/source-media/content?access_token={'A' * 43}", 404)]
            for path, expected in paths:
                value, _ = self.request("GET", path)
                require(value["status"] == expected and value.get("cache") == "private, no-store", "LOCAL_PRIVATE_IMAGE_ROUTE_REGRESSION")
        self.checks.append("private-image-auth-cache-and-expired-grant")
        counts = D.decode(h.run(["exec", self.prefix + "-app-db", "psql", "-X", "-U", "postgres", "-d", h.DB, "-qAt", "-v", "ON_ERROR_STOP=1", "-c",
                              "select json_build_object('modelCalls',(select count(*) from agent_model_invocations),'generationJobs',(select count(*) from ai_generation_jobs),'ledgerRows',(select count(*) from app_schema_migrations))"]))
        require(counts == dict(modelCalls=0, generationJobs=0, ledgerRows=137), "LOCAL_UNEXPECTED_AI_WORK")
        for role in ("api", "agent", "edge", "external", "app-db"):
            item = D.decode(h.run(["inspect", self.prefix + "-" + role]))[0]
            require(item["State"]["Running"] is True and item["Config"]["Labels"].get(LABEL) == self.session
                    and set(item["NetworkSettings"]["Networks"]) == {h.NET}
                    and not any(item["NetworkSettings"]["Ports"].values()), "LOCAL_CONTAINER_ISOLATION_CHANGED")
        fixture = D.decode(h.run(["inspect", self.prefix + "-api"]))[0]["Image"]
        image = self.inspect_image(fixture)
        base = self.inspect_image(h.API)
        require(image["RootFS"]["Layers"][:-1] == base["RootFS"]["Layers"], "LOCAL_API_FIXTURE_PARENT_CHANGED")
        self.fixture_image = fixture
        self.checks.append("five-services-internal-only-no-model-or-generation-calls")
        api = D.decode(h.run(["inspect", self.prefix + "-api"]))[0]
        mounts = {row["Destination"]: row for row in api["Mounts"]}
        require(mounts[D.JOURNAL_ENV["ACCOUNT_DELETION_JOURNAL_DIRECTORY"]]["Name"] == self.journal_volume
                and mounts[D.JOURNAL_ENV["ACCOUNT_DELETION_JOURNAL_DIRECTORY"]]["RW"] is True
                and mounts["/run/ido-account-deletion"]["Name"] == self.key_volume
                and mounts["/run/ido-account-deletion"]["RW"] is False, "LOCAL_API_JOURNAL_MOUNT_MISMATCH")
        current = D.decode(self.journal_control("--check").stdout)
        require(current["coverage"] == self.journal["baseline"]["coverage"]
                and current["checkpoint"] == self.journal["baseline"]["checkpoint"], "LOCAL_API_JOURNAL_BASELINE_CHANGED")
        actual_env = dict(row.split("=", 1) for row in api["Config"]["Env"])
        require(all(actual_env.get(key) == value for key, value in D.JOURNAL_ENV.items()), "LOCAL_RUNNING_API_JOURNAL_ENV_MISMATCH")
        program = """import {loadAccountDeletionRecovery} from '/app/server/candidates/account-deletion-recovery-runtime.ts';
const noDatabase=new Proxy({},{get(){throw Error('UNEXPECTED_DATABASE_ACCESS');}});
const recovery=loadAccountDeletionRecovery(process.env,noDatabase);if(!recovery)throw Error('JOURNAL_REQUIRED');
console.log(JSON.stringify({coverage:recovery.journal.coverage(),checkpoint:await recovery.journal.checkpoint()}));"""
        actual = D.decode(h.run(["exec", self.prefix + "-api", "node", "--input-type=module", "-e", program]))
        require(actual["coverage"] == current["coverage"] and actual["checkpoint"] == current["checkpoint"],
                "LOCAL_RUNNING_API_JOURNAL_READ_MISMATCH")
        self.journal.update(apiReadOnlyKeyMountVerified=True, baselineSurvivedApiStartup=True,
                            actualApiEnvironmentVerified=True, actualApiJournalReadVerified=True)
        self.checks.append("real-api-mandatory-persistent-journal-readonly-key-ready")
        self.verify_management_web()

    def verify_background_workers(self):
        """2026-11-13 review F-006: the live (candidate) start path must run notification delivery itself.

        A fresh undelivered notice is inserted and must be claimed by the API process within seconds; no background
        task may log a failure. The standalone server/worker.ts is not part of this deployment.
        """
        h = self.h
        db = self.prefix + "-app-db"
        psql = ["exec", "-i", db, "psql", "-X", "-U", "postgres", "-d", h.DB, "-qAt", "-v", "ON_ERROR_STOP=1"]
        key = "rehearsal-maintenance:" + self.session
        h.run(psql, ("insert into commerce_outbox(event_key,event_type,aggregate_type,aggregate_id,user_id,payload) "
                     "values('" + key + "','notification.order.created','order',gen_random_uuid(),(select id from profiles order by created_at limit 1),"
                     "'{\"type\":\"order\",\"title\":\"rehearsal\",\"body\":\"\"}'::jsonb);").encode())
        state = None
        for _ in range(40):
            state = D.decode(h.run(psql + ["-c", "select json_build_object('status',status,'attempts',attempt_count,'worker',delivery_worker,'lease',lease_owner) "
                                                 "from commerce_outbox where event_key='" + key + "'"]))
            if state["status"] != "pending" or state["attempts"] > 0 or state["lease"]:
                break
            time.sleep(0.5)
        require(state is not None and (state["status"] != "pending" or state["attempts"] > 0 or state["lease"]), "LOCAL_COMMERCE_MAINTENANCE_NOT_RUNNING")
        require(str(state.get("worker") or state.get("lease") or "").startswith("commerce-maintenance-") or state["status"] in ("failed", "dead"),
                "LOCAL_COMMERCE_MAINTENANCE_WORKER_UNEXPECTED")
        logs = h.run(["logs", self.prefix + "-api"]).decode(errors="replace")
        for failure in ("notification_outbox_dispatch_failed", "notification_outbox_stale_retirement_failed", "commerce_pending_order_expiry_failed",
                        "commerce_receipt_reminder_failed", "commerce_receipt_auto_confirmation_failed", "crowdfunding_settle_failed"):
            require(failure not in logs, "LOCAL_BACKGROUND_TASK_FAILED_" + failure.upper())
        self.background = dict(outboxProbe=state)
        self.checks.append("candidate-start-runs-notification-delivery-expiry-receipts-and-crowdfunding-settlement")

    def verify_management_web(self):
        manifest = D.decode(self.files["management-web/management-web-manifest.json"])
        entries = {row["path"]: row for row in manifest["files"]}
        require(any("AiExperienceSettings-" in name for name in entries)
                and any("UserManagement-" in name for name in entries), "LOCAL_MANAGEMENT_NEW_PAGES_MISSING")
        paths = [("/manage/store", "index.html"), ("/manage/platform", "index.html")]
        paths += [(manifest["basePath"] + name, name) for name in entries if not name.startswith(".")]
        for path, name in paths:
            response, raw = self.request("GET", path, limit=8*1024*1024, api=False)
            require(response["status"] == 200 and response.get("cache") == "no-store"
                    and len(raw) == entries[name]["bytes"] and D.sha(raw) == entries[name]["sha256"],
                    "LOCAL_MANAGEMENT_STATIC_MISMATCH:" + name)
        for path in ("/manage/.vite/manifest.json", "/manage/management-web-manifest.json", "/manage/assets/absent.js"):
            require(self.request("GET", path, api=False)[0]["status"] == 404, "LOCAL_MANAGEMENT_PRIVATE_FILE_EXPOSED")
        require(self.request("POST", "/manage/platform", api=False)[0]["status"] == 405, "LOCAL_MANAGEMENT_METHOD_NOT_REFUSED")
        self.management = dict(sourceCommit=self.receipt["sourceCommit"], sourceManifestSha256=M.SOURCE_SHA256,
                               buildManifestSha256=M.BUILD_MANIFEST_SHA256,
                               servedManifestSha256=D.sha(self.files["management-web/management-web-manifest.json"]),
                               actualEdgeVerified=True, assetsVerified=len(paths), loginBrowserAccepted=False)
        self.checks.append("actual-edge-all-new-management-assets-hashes-and-private-files")

    def cleanup(self):
        cleaned = dict(containers=0, networks=0, volumes=0, localImageTags=0)
        for identifier in self.run(["ps", "-aq", "--filter", "label=" + LABEL + "=" + self.session]).decode().split():
            item = D.decode(self.run(["inspect", identifier]))[0]
            require(item["Config"]["Labels"].get(LABEL) == self.session, "LOCAL_CLEANUP_CONTAINER_CHANGED")
            self.run(["rm", "-f", identifier])
            cleaned["containers"] += 1
        for process in self.processes:
            process.wait(timeout=20)
        for name in self.run(["network", "ls", "-q", "--filter", "label=" + LABEL + "=" + self.session]).decode().split():
            item = D.decode(self.run(["network", "inspect", name]))[0]
            require(item["Labels"].get(LABEL) == self.session and item["Name"] == self.h.NET and item["Internal"] is True,
                    "LOCAL_CLEANUP_NETWORK_CHANGED")
            self.run(["network", "rm", name])
            cleaned["networks"] += 1
        for name in self.run(["volume", "ls", "-q", "--filter", "label=" + LABEL + "=" + self.session]).decode().split():
            item = D.decode(self.run(["volume", "inspect", name]))[0]
            require(item["Labels"].get(LABEL) == self.session and item["Name"].startswith(self.prefix + "-"), "LOCAL_CLEANUP_VOLUME_CHANGED")
            self.run(["volume", "rm", name])
            cleaned["volumes"] += 1
        for tag, original in self.tags.items():
            item = D.decode(self.run(["image", "inspect", tag]))[0]
            require(item["Id"] == original if original else item["Config"]["Labels"].get(LABEL) == self.session,
                    "LOCAL_CLEANUP_IMAGE_CHANGED")
            self.run(["image", "rm", tag])
            cleaned["localImageTags"] += 1
        for category, verb in (("container", "ps"), ("network", "network"), ("volume", "volume")):
            args = ["ps", "-aq"] if category == "container" else [verb, "ls", "-q"]
            require(not self.run([*args, "--filter", "label=" + LABEL + "=" + self.session]).strip(), "LOCAL_CLEANUP_REMAINS")
        for role in ("api", "agent"):
            item = self.inspect_image(self.receipt[role + "Image"])
            require(self.receipt["localImageTags"][role] in item["RepoTags"], "LOCAL_BUILD_ARTIFACT_REMOVED")
        cleaned["retainedBuildArtifactsVerified"] = 2
        return cleaned

    def execute(self):
        error = None
        cleanup_error = None
        started = datetime.now(timezone.utc).isoformat()
        try:
            self.derive()
            self.prepare()
            self.h.full()
            self.verify_routes()
            self.verify_background_workers()
        except Exception as caught:
            error = caught
        try:
            cleaned = self.cleanup()
        except Exception as caught:
            cleanup_error = caught
            cleaned = {"complete": False, "errorType": type(caught).__name__}
        proof = dict(status="launch0149-local-full-startup-passed" if error is None and cleanup_error is None else "launch0149-local-full-startup-failed",
                     session=self.session, startedAt=started, verifiedAt=datetime.now(timezone.utc).isoformat(),
                     sourceCommit=self.receipt["sourceCommit"], imageReceiptSha256=D.sha(self.receipt_raw),
                     localImages={"api": self.h.API, "agent": self.receipt["agentImage"], "apiFixture": self.fixture_image},
                     serverImages=None, serverDeploymentVerified=False, runtimePins=D.runtime_pins(self.files) if hasattr(self, "files") else None,
                     fixtureWrapperSha256=D.sha(Path(__file__).read_bytes()), baseFixtureSha256=D.sha(BASE_FIXTURE.read_bytes()),
                     migration=getattr(self, "migration", None), accountDeletionJournal=getattr(self, "journal", None),
                     managementWeb=getattr(self, "management", None), backgroundWorkers=getattr(self, "background", None), checks=self.checks, requests=self.observations, cleanup=cleaned,
                     externalProviders="isolated synthetic identity/object-store/signing", paidCalls=0, serverChanged=False, mobileBuilds=0,
                     errorType=type(error).__name__ if error else None)
        write_new(self.work / "startup-proof.json", json.dumps(proof, indent=2).encode() + b"\n")
        print(json.dumps(dict(status=proof["status"], checks=len(self.checks), requests=len(self.observations),
                              cleanup=cleaned, proof=str(self.work / "startup-proof.json"))), flush=True)
        if error is not None and cleanup_error is not None:
            raise ExceptionGroup("Local rehearsal and cleanup failed", [error, cleanup_error])
        if error is not None:
            raise error
        if cleanup_error is not None:
            raise cleanup_error


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--images", type=Path, required=True)
    parser.add_argument("--management-build", type=Path, required=True)
    args = parser.parse_args()
    Rehearsal(args.images, args.management_build).execute()


if __name__ == "__main__":
    main()
