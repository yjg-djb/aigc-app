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
source = command.split("\n", 1)[1].rsplit("IDO_SAVED_WORK_AUDIT\n", 1)[0]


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
    delivered = (packager.ROOT / "docs/optimizations/2026-10-02/saved-work-object-audit-command.txt").read_text(encoding="utf-8")
    assert delivered == command
    assert max(map(len, command.splitlines())) < 1024
    audit = module()
    assert audit["NODE_SOURCE"] == (FOLDER / "saved-work-object-audit.mjs").read_text(encoding="utf-8")
    assert audit["SQL"] == (FOLDER / "saved-work-object-audit.sql").read_text(encoding="utf-8")
    assert "server/engines/oss-private-result-storage.ts" in audit["SOURCE_PINS"]
    assert "server/context/ai-private-result.ts" in audit["SOURCE_PINS"]
    assert len(audit["SOURCE_PINS"]) >= 9
    assert "__AUDIT_SQL__" not in source
