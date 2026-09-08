"""Create/receive a new v2 archive and exercise the independently received Linux code.

Explicit --run creates only a new report directory under this workspace's .tmp.
The only privileged test is the reviewed receiver fixture's public --run mode,
which installs synthetic input into private tmpfs namespaces, never the host.
No service, Docker, nginx, private provider or internal controller is invoked.
"""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
OPS = ROOT / "ops/mobile-candidate"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C", "LC_ALL": "C"}
SPEC = importlib.util.spec_from_file_location("public_kit_v2", OPS / "runtime-kit-v2.py")
V2 = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(V2)


def git_prefix():
    pointer = ROOT / ".git"
    if pointer.is_file():
        value = pointer.read_text().strip().removeprefix("gitdir: ")
        if len(value) > 3 and value[1:3] == ":/":
            return ["git", "--git-dir=/mnt/" + value[0].lower() + value[2:], "--work-tree=" + str(ROOT)]
    return ["git"]


def write_new(path, raw):
    with path.open("xb") as stream:
        stream.write(raw)
        stream.flush()
        os.fsync(stream.fileno())


def run(output):
    if sys.platform != "linux" or os.geteuid() != 0:
        raise ValueError("KIT_V2_VERIFICATION_LINUX_ROOT_REQUIRED")
    if not output.is_absolute() or output.exists() or not output.resolve().is_relative_to(ROOT / ".tmp"):
        raise ValueError("KIT_V2_NEW_WORKSPACE_OUTPUT_REQUIRED")
    output.mkdir(mode=0o700, parents=True)
    kit = V2.engine()
    report = {"scope": "independent-public-kit-and-synthetic-linux-boundaries", "sourceCommit": V2.SOURCE_COMMIT,
              "servicesStarted": False, "hostCredentialsInstalled": False, "remoteExecuted": False,
              "target255Verified": False, "deploymentReady": False}
    def process(args, label, timeout=15, expect_json=True, input_data=None):
        result = subprocess.run(args, input=input_data, stdin=subprocess.DEVNULL if input_data is None else None,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, env=ENV, cwd=output)
        write_new(output / (label + ".stdout"), result.stdout)
        write_new(output / (label + ".stderr"), result.stderr)
        if result.returncode != 0:
            raise RuntimeError("KIT_V2_VERIFICATION_FAILED:" + label)
        return json.loads(result.stdout) if expect_json else result
    try:
        sent = output / "sent-v2"
        assembly = kit.assemble(OPS, OPS / "runtime-public", sent)
        report["assembly"] = assembly
        write_new(output / "independent-sender-receipt.json", kit.canonical(assembly))
        transfer = output / "transfer-v2.tar"
        archive = kit.read_file(output / "sent-v2.tar", kit.ARCHIVE_LIMIT)
        if kit.digest(archive) != assembly["archiveSha256"]:
            raise RuntimeError("KIT_V2_TRANSFER_MISMATCH")
        write_new(transfer, archive)
        bootstrap = output / "independent-verifier"
        bootstrap.mkdir()
        for name, pin in ((V2.TOOL_NAME, assembly["verifierSha256"]), ("runtime-kit.py", V2.PINS["runtime-kit.py"]["sha256"])):
            raw = kit.read_file(sent / name)
            if kit.digest(raw) != pin:
                raise RuntimeError("KIT_V2_BOOTSTRAP_MISMATCH")
            write_new(bootstrap / name, raw)
        received_root = output / "received-code"
        (received_root / "ops").mkdir(parents=True)
        received = received_root / "ops/mobile-candidate"
        report["receive"] = process([sys.executable, "-I", "-B", str(bootstrap / V2.TOOL_NAME), "--receive",
                                     str(transfer), assembly["manifestSha256"], str(received)], "independent-receive")
        report["receivedVerifier"] = process([sys.executable, "-I", "-B", str(received / V2.TOOL_NAME), "--verify",
                                              str(received), assembly["manifestSha256"]], "received-verify")
        report["receivedFileSha256"] = {path.name: kit.digest(kit.read_file(path)) for path in sorted(received.iterdir())}
        report["previews"] = {}
        for path in sorted(received.glob("*.py")):
            if path.name == "linux-health.py":
                result = process([sys.executable, "-I", "-B", str(path)], "library-linux-health", expect_json=False)
                if result.stdout or result.stderr:
                    raise RuntimeError("KIT_V2_LIBRARY_UNEXPECTED_OUTPUT")
                report["libraryOnlySilentLoad"] = [path.name]
                continue
            preview = process([sys.executable, "-I", "-B", str(path)], "preview-" + path.stem)
            if preview.get("status") != "preview" or any(preview.get(key) for key in
                    ("installed", "credentialsRead", "servicesStarted", "dockerActionsExecuted", "filesWritten")):
                raise RuntimeError("KIT_V2_DEFAULT_NOT_PREVIEW")
            report["previews"][path.name] = preview
        identifier, pin, address = "a" * 32, "b" * 64, "172.24.0.3"
        for name in ("linux-service", "linux-activation"):
            process([sys.executable, "-I", "-B", str(received / (name + ".py")), "--render", identifier, pin], name + "-render")
        process([sys.executable, "-I", "-B", str(received / "linux-runtime.py"), "--render", identifier, address, pin], "runtime-render")
        raw_plan = (output / "runtime-render.stdout").read_bytes()
        launchers = json.loads(raw_plan)["launchers"]
        if {row["name"] for row in launchers} != {"remote-edge.mjs", "api-start.mjs", "service-start.sh"}:
            raise RuntimeError("KIT_V2_LAUNCHER_SET_MISMATCH")
        for row in launchers:
            raw = kit.read_file(received / row["name"])
            if len(raw) != row["bytes"] or kit.digest(raw) != row["sha256"]:
                raise RuntimeError("KIT_V2_LAUNCHER_DEPENDENCY_MISMATCH")
        report["runtimeLauncherDependenciesVerified"] = True
        process([sys.executable, "-I", "-B", str(received / "linux-runtime.py"), "--check", identifier, address, pin,
                 kit.digest(raw_plan)], "runtime-check", input_data=raw_plan)
        report["publicRenderAndPlanCheck"] = True
        tests = received_root / "tests/ops"
        tests.mkdir(parents=True)
        report["testFixtureSource"] = {}
        for name in ("run_mobile_candidate_receive_tests.py", "test_mobile_candidate_linux_receive.py", "tls_fixtures.py",
                     "test_mobile_candidate_linux_activation.py", "test_mobile_candidate_linux_seal.py"):
            path = "tests/ops/" + name
            raw = subprocess.check_output([*git_prefix(), "show", V2.SOURCE_COMMIT + ":" + path], cwd=ROOT)
            write_new(tests / name, raw)
            report["testFixtureSource"][path] = {"sourceCommit": V2.SOURCE_COMMIT, "sha256": kit.digest(raw)}
        process([sys.executable, "-I", "-B", str(tests / "run_mobile_candidate_receive_tests.py"), "--run"],
                "received-receiver-boundaries", timeout=180, expect_json=False)
        report["receivedReceiverTests"] = 16
        code = ("import sys,unittest;sys.path.insert(0,sys.argv[1]);"
                "suite=unittest.TestLoader().loadTestsFromNames(['test_mobile_candidate_linux_seal.InvocationTests',"
                "'test_mobile_candidate_linux_activation.ActivationTests']);"
                "result=unittest.TextTestRunner(verbosity=2).run(suite);sys.exit(not result.wasSuccessful())")
        process([sys.executable, "-I", "-B", "-c", code, str(tests)], "received-cli-boundaries", expect_json=False)
        report["receivedCliBoundaryTests"] = 6
        # Tests cannot silently mutate the independently verified public payload.
        kit.verify_directory(received, assembly["manifestSha256"])
        report["publicPayloadUnchangedAfterTests"] = True
        report["error"] = None
    except Exception as error:
        report["error"] = type(error).__name__ + ":" + str(error)[:160]
    report["packagingSupportSha256"] = {path.relative_to(ROOT).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
                                       for path in (OPS / V2.TOOL_NAME, Path(__file__).resolve())}
    write_new(output / "report.json", kit.canonical(report))
    print(json.dumps(report))
    return 1 if report["error"] else 0


if __name__ == "__main__":
    if len(sys.argv) == 1:
        print(json.dumps({"status": "preview", "filesRead": False, "servicesStarted": False, "deploymentReady": False}))
    elif len(sys.argv) == 3 and sys.argv[1] == "--run":
        sys.exit(run(Path(sys.argv[2])))
    else:
        raise SystemExit("explicit --run NEW_WORKSPACE_REPORT_DIRECTORY required")
