import contextlib
import importlib.util
import io
import json
import runpy
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest

FOLDER = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("audit_packager", FOLDER / "prepare-saved-work-object-audit.py")
packager = importlib.util.module_from_spec(spec)
spec.loader.exec_module(packager)
command = packager.render()
source = command.split("\n", 1)[1].rsplit(packager.MARKER + "\n", 1)[0]


PACKAGED_PATH = None


@pytest.fixture(scope="module", autouse=True)
def packaged_script(tmp_path_factory):
    global PACKAGED_PATH
    PACKAGED_PATH = tmp_path_factory.mktemp("saved-work-audit") / "audit.py"
    PACKAGED_PATH.write_text(source, encoding="utf-8")


def module():
    return runpy.run_path(str(PACKAGED_PATH), run_name="saved_work_audit_test")["main"].__globals__


@pytest.mark.parametrize("boundary", ["ok", "identity", "runtime", "records", "count", "readonly"])
def test_output_waits_for_fixed_runtime_database_and_record_recheck(boundary):
    audit = module()
    base = audit["base"]
    generation = "11111111-1111-4111-8111-111111111111"
    snapshot = {"transactionReadOnly": "off" if boundary == "readonly" else "on",
                "checkedAt": "synthetic-time", "count": 21 if boundary == "count" else 1,
                "rows": [{"generation_id": generation, "object_key": "PRIVATE_OBJECT_KEY"}]}
    again = {**snapshot, "rows": []} if boundary == "records" else snapshot
    before = {"app-db": {"id": "a" * 64}, "api": {"id": "b" * 64}}
    ref = audit["hashlib"].md5(generation.encode()).hexdigest()[:12]
    report = {"summary": {}, "works": [{"ref": ref}], "lifecycle": {}, "lifecycleAfter": {},
              "lifecycleStable": True, "lifecycleReadyForRetention": True}
    output = io.StringIO()
    with mock.patch.object(audit["os"], "geteuid", create=True, return_value=0), \
         mock.patch.object(audit["socket"], "gethostname", return_value="ido-staging-app-01"), \
         mock.patch.object(base, "manifest"), \
         mock.patch.object(base, "inspect", side_effect=[before, {} if boundary == "runtime" else before]), \
         mock.patch.object(base, "query", side_effect=[{} if boundary == "identity" else base.EXPECTED_IDENTITY,
                                                     snapshot, again, base.EXPECTED_IDENTITY]), \
         mock.patch.dict(audit, {"object_audit": mock.Mock(return_value=report)}) as patched, \
         contextlib.redirect_stdout(output):
        result = audit["main"]()
        if boundary in ("count", "readonly", "identity"):
            patched["object_audit"].assert_not_called()
    assert result == (0 if boundary == "ok" else 1)
    assert ("IDO_SAVED_WORK_AUDIT_OK" in output.getvalue()) == (boundary == "ok")
    assert "PRIVATE_OBJECT_KEY" not in output.getvalue()
    assert generation not in output.getvalue()


def test_private_rows_and_credential_pair_only_travel_in_stdin():
    audit = module()
    report = {"status": "saved_work_object_audit"}
    response = mock.Mock(returncode=0, stdout=json.dumps(report), stderr="")
    secrets = {"accessKeyId": "SYNTHETIC_ACCESS", "secretAccessKey": "SYNTHETIC_SECRET"}
    with mock.patch.dict(audit, {"storage_credentials": lambda: dict(secrets)}), \
         mock.patch.object(audit["subprocess"], "run", return_value=response) as run:
        assert audit["object_audit"]("a" * 64, {"rows": [{"key": "PRIVATE_KEY"}]}) == report
    args = run.call_args.args[0]
    data = run.call_args.kwargs["input"]
    assert all(value not in " ".join(args) for value in [*secrets.values(), "PRIVATE_KEY"])
    assert json.loads(data)["credentials"] == secrets
    assert args[:6] == ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "exec", "-i", "a" * 64]
    assert run.call_args.kwargs["timeout"] == 115


def test_decrypts_only_the_fixed_credential_and_forwards_only_storage_fields():
    audit = module()
    fake = SimpleNamespace(st_dev=1, st_ino=2, st_mode=0o100400, st_uid=0, st_gid=0,
                           st_nlink=1, st_size=9, st_mtime_ns=3, st_ctime_ns=4)
    secret = {"ALIYUN_ACCESS_KEY_ID": "LTAIsynthetic1234", "ALIYUN_SECRET_ACCESS_KEY": "syntheticSecret1234",
              "ARK_API_KEY": "MUST_NOT_FORWARD", "AGENT_SERVICE_TOKEN": "MUST_NOT_FORWARD"}
    response = mock.Mock(returncode=0, stdout=json.dumps({"format": "ido-ai-credentials-v1",
        "executionId": audit["base"].ID, "secrets": secret}).encode())
    with mock.patch.object(audit["Path"], "is_symlink", return_value=False), \
         mock.patch.object(audit["os"], "O_NOFOLLOW", 0, create=True), \
         mock.patch.object(audit["os"], "O_NONBLOCK", 0, create=True), \
         mock.patch.object(audit["os"], "open", return_value=3), \
         mock.patch.object(audit["os"], "fstat", return_value=fake), \
         mock.patch.object(audit["os"], "stat", return_value=fake), \
         mock.patch.object(audit["os"], "read", return_value=b"encrypted"), \
         mock.patch.object(audit["os"], "close"), \
         mock.patch.object(audit["subprocess"], "run", return_value=response) as run:
        assert audit["storage_credentials"]() == {"accessKeyId": secret["ALIYUN_ACCESS_KEY_ID"],
                                                 "secretAccessKey": secret["ALIYUN_SECRET_ACCESS_KEY"]}
    assert run.call_args.args[0] == ["/usr/bin/systemd-creds", "decrypt", "--name=ai", "--newline=no", "-", "-"]
    assert response.stdout == b""


def test_failure_never_prints_raw_docker_or_cloud_error():
    audit = module()
    response = mock.Mock(returncode=1, stdout="PRIVATE_OBJECT_KEY", stderr="SECRET Cloud error")
    with mock.patch.dict(audit, {"storage_credentials": dict}), \
         mock.patch.object(audit["subprocess"], "run", return_value=response), \
         pytest.raises(ValueError, match="^AUDIT_OBJECT_READ_UNVERIFIED$"):
        audit["object_audit"]("a" * 64, {})


def test_packaged_delivery_is_exact_and_pins_deployed_storage_modules():
    delivered = packager.OUTPUT.read_text(encoding="utf-8")
    assert delivered == command
    assert max(map(len, command.splitlines())) < 1024
    audit = module()
    assert audit["NODE_SOURCE"] == (FOLDER / "saved-work-object-audit.mjs").read_text(encoding="utf-8")
    assert audit["SQL"] == (FOLDER / "saved-work-object-audit.sql").read_text(encoding="utf-8")
    assert "server/engines/oss-private-result-storage.ts" in audit["SOURCE_PINS"]
    assert "server/context/ai-private-result.ts" in audit["SOURCE_PINS"]
    assert len(audit["SOURCE_PINS"]) >= 9
    assert "__AUDIT_SQL__" not in source


def node(program, data=""):
    import subprocess
    return subprocess.run(["node", "--input-type=module", "-e", program], input=data,
                          text=True, encoding="utf-8", capture_output=True, timeout=30,
                          cwd=packager.ROOT, check=False)


def test_deployed_inventory_pins_are_exact_and_fix_all_eleven_line_endings():
    pins = module()["SOURCE_PINS"]
    changed = 0
    for name, expected in pins.items():
        raw = packager.deployed_read(name)
        assert packager.pin(raw) == expected
        if b"\r\n" in raw:
            changed += 1
            assert packager.pin(raw.replace(b"\r\n", b"\n")) != expected
    assert len(pins) == 13 and changed == 11


@pytest.mark.parametrize("name", ["ai-operations-source.json", "designer-flow-source.json",
    "server/engines/oss-private-result-storage.ts"])
def test_packager_refuses_changed_pinned_inventory_or_physical_source(monkeypatch, name):
    original = packager.deployed_read
    def read(path):
        raw = original(path)
        return raw + b"\n" if path == name else raw
    monkeypatch.setattr(packager, "deployed_read", read)
    with pytest.raises(ValueError, match="AUDIT_DEPLOYED_(INVENTORY|FILE)_CHANGED"):
        packager.deployed_pins()


@pytest.mark.parametrize("change", [None, "git-line-endings", "corrupt", "missing", "traversal"])
def test_real_node_exact_sources_refuse_byte_changes(tmp_path, change):
    audit = module()
    pins = audit["SOURCE_PINS"].copy()
    for name in pins:
        path = tmp_path/name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(packager.deployed_read(name))
    path = tmp_path/"server/engines/oss-private-result-storage.ts"
    if change == "git-line-endings":
        path.write_bytes(path.read_bytes().replace(b"\r\n", b"\n"))
    elif change == "corrupt":
        raw = path.read_bytes()
        path.write_bytes(bytes([raw[0] ^ 1]) + raw[1:])
    elif change == "missing":
        path.unlink()
    elif change == "traversal":
        pins["server/../outside.ts"] = next(iter(pins.values()))
    source = audit["NODE_SOURCE"] + "\nconsole.log(JSON.stringify(verifySourcePins(" + json.dumps(pins) + "," + json.dumps(tmp_path.as_posix()) + ")));"
    result = node(source)
    if change is None:
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout) == {"status":"saved_work_audit_sources_verified", "files":13}
    else:
        assert result.returncode != 0 and not result.stdout


@pytest.mark.parametrize("old_git_pins", [False, True])
def test_real_deployed_main_reproduces_old_failure_and_new_readonly_success(old_git_pins):
    import hashlib
    audit = module()
    source = audit["NODE_SOURCE"].replace('root = "/app"', "root = " + json.dumps(packager.MIRROR.as_posix()))
    for name in ("server/engines/oss-private-result-storage.ts", "server/engines/oss-private-transport.ts",
                 "server/context/ai-private-storage-identity.ts"):
        source = source.replace(json.dumps("/app/" + name), json.dumps((packager.MIRROR/name).as_uri()))
    pins = audit["SOURCE_PINS"]
    if old_git_pins:
        pins = {name:packager.pin(packager.deployed_read(name).replace(b"\r\n", b"\n")) for name in pins}
    fixture = (packager.ROOT/"tests/fixtures/oss-private-storage.ts").as_uri()
    setup = r"""
const {ossStorageFixture} = await import(__FIXTURE__);
const f=ossStorageFixture();
Object.assign(f.config,TARGET); Object.assign(f.controls,{bucket:TARGET.bucket,owner:TARGET.expectedBucketOwner});
const bytes=Buffer.from("synthetic retained original");
const row={user_id:"11111111-1111-4111-8111-111111111111",
 generation_id:"22222222-2222-4222-8222-222222222222",state:"active",binding_valid:true,
 expired:true,cleanup_state:null,cleanup_eligible:true,byte_length:bytes.length,content_type:"image/png",
 storage_identity:IDENTITY,sha256:sha(bytes)};
row.object_key="ai-private-results/"+row.user_id+"/"+row.generation_id+"/"+row.sha256+".png";
f.objects.set(row.object_key,{bytes,headers:new Headers({"content-length":String(bytes.length),
 "content-type":"image/png","cache-control":"private, no-store","x-oss-server-side-encryption":"AES256"})});
let calls=0;
globalThis.fetch=(address,init)=>{
 calls++; if(init?.method!=="GET")throw Error("WRITE_FORBIDDEN");
 const url=new URL(address);
 if(url.search==="?lifecycle")return Promise.resolve(new Response("<Error><Code>NoSuchLifecycle</Code></Error>",{status:404}));
 return f.fetcher(address,init);
};
Object.assign(process.env,{AGENT_APP_STORAGE_PROVIDER:TARGET.provider,AGENT_APP_OSS_REGION:TARGET.region,
 AGENT_APP_OSS_BUCKET:TARGET.bucket,AGENT_APP_OSS_EXPECTED_OWNER:TARGET.expectedBucketOwner,
 AGENT_APP_OSS_INTERNAL:"true",AGENT_APP_STORAGE_IDENTITY:IDENTITY});
process.on("exit",()=>{
 if(__OLD__ && calls!==0)throw Error("SOURCE_FAILURE_MUST_PRECEDE_CLOUD");
 if(!__OLD__ && (calls===0 || f.calls.some(c=>c.method!=="GET")))throw Error("READ_PROOF_REQUIRED");
});
await main(__PINS__);
"""
    setup = setup.replace("__FIXTURE__", json.dumps(fixture)).replace("__OLD__", json.dumps(old_git_pins)).replace("__PINS__", json.dumps(pins))
    raw = b"synthetic retained original"
    user, generation = "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
    digest = hashlib.sha256(raw).hexdigest()
    row = {"user_id":user, "generation_id":generation, "state":"active", "binding_valid":True,
        "expired":True,"cleanup_state":None,"cleanup_eligible":True,"byte_length":len(raw),"content_type":"image/png",
        "storage_identity":"oss-v1:bb1abf4352c739fab4274af35a85bb72783683f2a15a81e92888ba23e7e8a606",
        "sha256":digest,"object_key":f"ai-private-results/{user}/{generation}/{digest}.png"}
    data=json.dumps({"transactionReadOnly":"on","count":1,"rows":[row],
                     "credentials":{"accessKeyId":"syntheticAccessKey","secretAccessKey":"syntheticSecretAccessKey"}})
    result=node(source+setup,data)
    assert result.returncode == int(old_git_pins), result.stderr
    value=json.loads(result.stdout)
    if old_git_pins:
        assert value=={"status":"saved_work_object_audit_failed","stage":"source","code":"AUDIT_SOURCE_CHANGED"}
    else:
        assert value["summary"]=={"total":1,"verifiedPresent":1,"missing":0,"unverified":0,"recoveryCandidates":1}
        assert value["lifecycleReadyForRetention"] is True
    assert all(secret not in result.stdout+result.stderr for secret in (user,generation,row["object_key"],
        "syntheticAccessKey","syntheticSecretAccessKey"))
