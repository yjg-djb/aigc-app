"""Fixed offline containers; private records stay in bounded in-memory pipes.

SOURCE_PINS is sealed by the packager, never supplied by a database row or CLI.
No CLI, service control, database command, host mount, image build or pull exists here.
"""

import base64
import hashlib
import json
import os
import re
import secrets
import selectors
import signal
import subprocess
import time

SOURCE_PINS = None
PYTHON_IMAGE = "sha256:261eb29af22158fae27e953539edb09929c76ca47dfb38d34bc1de97debed00d"
NODE_IMAGE = "sha256:f75c1fc8c360a8661b52e093ef82c4edba600a71affecf2d532dab037d2a2f37"
OLD = "72f56d825eb9724bd47c2dcf6f92e37c156c98a2"
NEW = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
API_SOURCE = "185e140a586dbfd07561ea8b4ee8efc74b1aa9fb"
PYTHON_WORKER = "/proof/process-scan-worker.py"
NODE_WORKER = "/proof/process-zone-worker.mjs"
CLASSIFIER = "/proof/rollback-zone-compatibility.mjs"
AGGREGATOR = "/proof/process-components/compatibility-process-scan.py"
PYTHON_PATHS = (
    {PYTHON_WORKER}
    | {
        "/proof/process-components/" + name
        for name in (
            "compatibility-zone-paths.py",
            "compatibility-composition-paths.py",
            "compatibility-process-scan.py",
            "rollback-composition-compatibility.py",
        )
    }
    | {
        f"/proof/composition-fixtures/{commit}/{path}"
        for commit in (OLD, NEW)
        for path in (
            "app/composition/zones.py",
            "app/composition/render.py",
            "app/schemas/composition.py",
        )
    }
)
NODE_PATHS = {NODE_WORKER, CLASSIFIER}
LABEL = "ido.review11.process-worker"
INSPECT = (
    '{"id":{{json .ID}},"image":{{json .Image}},"label":'
    '{{json (index .Config.Labels "ido.review11.process-worker")}},"status":{{json .State.Status}},'
    '"logDriver":{{json .HostConfig.LogConfig.Type}}}'
)
MAX_INPUT, MAX_OUTPUT = 32 * 1024 * 1024, 26 * 1024 * 1024
PYTHON_BOOTSTRAP = r"""
import base64,hashlib,json,os,sys
from pathlib import Path
pins=__PINS__
try:
    raw=sys.stdin.buffer.read(33554433)
    assert len(raw)<=33554432
    packet=json.loads(raw)
    assert set(packet)=={"files","payload"} and set(packet["files"])==set(pins)
    os.umask(0o077)
    for name,pin in pins.items():
        data=base64.b64decode(packet["files"][name],validate=True)
        assert len(data)==pin["bytes"] and hashlib.sha256(data).hexdigest()==pin["sha256"]
        path=Path(name); path.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
        with path.open("xb") as stream: stream.write(data)
    ns={"__name__":"verified_worker"}
    exec(compile(Path("/proof/process-scan-worker.py").read_bytes(),"verified-worker","exec"),ns)
    value=packet["payload"]
    if __MODE__=="extract-zones":
        data,digest=ns["validated"](value["snapshot"])
        result={"format":"ido-review11-private-zone-inputs-v1","snapshotSha256":digest,
                "zoneInputs":ns["zone_inputs"](data,digest),"internalPipeOnly":True,"rolloutReady":False}
    else: result=ns["scan"](value["snapshot"],value["rawZoneVerdicts"])
    raw=ns["canonical"](ns["bounded"](result)); assert len(raw)<=25165824
    sys.stdout.buffer.write(raw+b"\n")
except Exception:
    sys.stdout.write('{"status":"refused","code":"REVIEW11_TRANSPORT_BOOTSTRAP"}\n')
    sys.exit(1)
"""
NODE_BOOTSTRAP = r"""
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
const pins=__PINS__;
try {
 const chunks=[]; let size=0;
 for await (const chunk of process.stdin) {
   size+=chunk.length;if(size>33554432)throw Error();chunks.push(chunk);
 }
 const packet=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(Object.keys(packet).sort().join('|')!=='files|payload'
   ||Object.keys(packet.files).sort().join('|')!==Object.keys(pins).sort().join('|'))throw Error();
 process.umask(0o077);
 for(const [name,pin] of Object.entries(pins)) {
   const data=Buffer.from(packet.files[name],'base64');
   if(data.length!==pin.bytes
     ||createHash('sha256').update(data).digest('hex')!==pin.sha256)throw Error();
   mkdirSync(dirname(name),{recursive:true,mode:0o700});writeFileSync(name,data,{flag:'wx',mode:0o600});
 }
 const m=await import(pathToFileURL('/proof/process-zone-worker.mjs').href);
 const {classifier,old}=await m.loadContracts(
   '/app/server/context','/proof/rollback-zone-compatibility.mjs');
 const rawZoneVerdicts=m.classifyInputs(packet.payload.inputs,classifier,old);
 const raw=JSON.stringify({format:'ido-review11-zone-worker-v1',rawZoneVerdicts,
   oldApiModulesVerified:true,oldApiSourceCommit:'185e140a586dbfd07561ea8b4ee8efc74b1aa9fb',
   rawRowsEmitted:false,rolloutReady:false});
 if(Buffer.byteLength(raw)>25165824)throw Error();process.stdout.write(raw+'\n');
} catch {
 process.stdout.write('{"status":"refused","code":"REVIEW11_TRANSPORT_BOOTSTRAP"}\n');
 process.exitCode=1;
}
"""


class TransportRefused(ValueError):
    pass


def require(ok, code):
    if not ok:
        raise TransportRefused("REVIEW11_PROCESS_TRANSPORT_" + code)


def canonical(value):
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode()


def decode(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, "JSON")
            result[key] = value
        return result

    try:
        return json.loads(
            raw, object_pairs_hook=pairs, parse_constant=lambda _: require(False, "JSON")
        )
    except Exception:
        raise TransportRefused("REVIEW11_PROCESS_TRANSPORT_JSON") from None


def bounded_start(ns, guard, identifier, data):
    """Only this separate start pipe accepts large data; ns.run stays unchanged."""
    require(
        re.fullmatch("[a-f0-9]{64}", identifier) and type(data) is bytes and len(data) <= MAX_INPUT,
        "INPUT_LIMIT",
    )
    process = None
    try:
        ns["no_config"](guard)
        process = subprocess.Popen(
            [
                "/usr/bin/docker",
                "--config",
                ns["CONFIG"],
                "--host",
                "unix:///var/run/docker.sock",
                "start",
                "--attach",
                "--interactive",
                identifier,
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=ns["ENVIRONMENT"],
            start_new_session=True,
        )
        os.set_blocking(process.stdin.fileno(), False)
        os.set_blocking(process.stdout.fileno(), False)
        output, sent, deadline = bytearray(), 0, time.monotonic() + 60
        with selectors.DefaultSelector() as selector:
            selector.register(process.stdout, selectors.EVENT_READ)
            selector.register(process.stdin, selectors.EVENT_WRITE)
            while selector.get_map():
                remaining = deadline - time.monotonic()
                require(remaining > 0, "TIMEOUT")
                events = selector.select(remaining)
                require(bool(events), "TIMEOUT")
                for key, _ in events:
                    if key.fileobj is process.stdin:
                        sent += os.write(process.stdin.fileno(), data[sent : sent + 4096])
                        if sent == len(data):
                            selector.unregister(process.stdin)
                            process.stdin.close()
                    else:
                        chunk = os.read(
                            process.stdout.fileno(), min(4096, MAX_OUTPUT + 1 - len(output))
                        )
                        if not chunk:
                            selector.unregister(process.stdout)
                        output.extend(chunk)
                        require(len(output) <= MAX_OUTPUT, "OUTPUT_LIMIT")
        require(process.wait(timeout=max(0.001, deadline - time.monotonic())) == 0, "WORKER_FAILED")
        ns["no_config"](guard)
        return bytes(output)
    except TransportRefused:
        raise
    except Exception:
        raise TransportRefused("REVIEW11_PROCESS_TRANSPORT_WORKER_FAILED") from None
    finally:
        if process is not None:
            if process.poll() is None:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait(timeout=2)
            for stream in (process.stdin, process.stdout):
                if stream is not None:
                    stream.close()


class WorkerTransport:
    def __init__(self, ns, guard, source_bundle):
        self.ns, self.guard = ns, guard
        paths = PYTHON_PATHS | NODE_PATHS
        require(
            type(SOURCE_PINS) is dict
            and set(SOURCE_PINS) == paths
            and type(source_bundle) is dict
            and set(source_bundle) == paths,
            "SOURCE_SCOPE",
        )
        self.sources, self.pins = {}, {}
        for name in sorted(paths):
            pin, raw = SOURCE_PINS[name], source_bundle[name]
            require(
                type(pin) is dict
                and set(pin) == {"bytes", "sha256"}
                and type(pin["bytes"]) is int
                and 0 < pin["bytes"] <= 262144
                and type(pin["sha256"]) is str
                and re.fullmatch("[a-f0-9]{64}", pin["sha256"])
                and type(raw) is bytes
                and len(raw) == pin["bytes"]
                and hashlib.sha256(raw).hexdigest() == pin["sha256"],
                "SOURCE_HASH",
            )
            self.sources[name], self.pins[name] = raw, dict(pin)
        require(sum(map(len, self.sources.values())) <= 1024 * 1024, "SOURCE_LIMIT")
        self.aggregate = {"__name__": "verified_process_aggregate"}
        exec(
            compile(self.sources[AGGREGATOR], "verified-process-aggregate", "exec"), self.aggregate
        )

    def bounded(self, value):
        try:
            return self.aggregate["copy_json"](value)
        except Exception:
            raise TransportRefused("REVIEW11_PROCESS_TRANSPORT_INPUT_LIMIT_OR_SHAPE") from None

    def invoke(self, mode, payload):
        node = mode == "node"
        require(mode in ("node", "extract-zones", "scan"), "MODE")
        payload = self.bounded(payload)[0]
        paths = NODE_PATHS if node else PYTHON_PATHS
        pins = {name: self.pins[name] for name in sorted(paths)}
        boot = NODE_BOOTSTRAP if node else PYTHON_BOOTSTRAP.replace("__MODE__", repr(mode))
        boot = boot.replace("__PINS__", json.dumps(pins, sort_keys=True))
        packet = canonical(
            {
                "files": {name: base64.b64encode(self.sources[name]).decode() for name in pins},
                "payload": payload,
            }
        )
        require(len(packet) <= MAX_INPUT, "INPUT_LIMIT")
        image = NODE_IMAGE if node else PYTHON_IMAGE
        nonce = secrets.token_hex(16)
        args = [
            "create",
            "--pull=never",
            "--interactive",
            "--network",
            "none",
            "--read-only",
            "--log-driver",
            "none",
            "--cap-drop",
            "ALL",
            "--security-opt",
            "no-new-privileges",
            "--pids-limit",
            "32",
            "--memory",
            "384m",
            "--cpus",
            "1",
            "--user",
            "1000:1000",
            "--tmpfs",
            "/proof:rw,noexec,nosuid,nodev,size=16777216,uid=1000,gid=1000,mode=0700",
            "--label",
            LABEL + "=" + nonce,
            "--entrypoint",
            "node" if node else "python",
            image,
        ]
        args += (
            ["--no-warnings", "--experimental-strip-types", "--input-type=module", "-e", boot]
            if node
            else ["-I", "-B", "-c", boot]
        )
        identifier, owned = None, False
        try:
            raw = self.ns["run"](self.guard, args, data=b"", timeout=20, limit=128)
            require(type(raw) is bytes and re.fullmatch(rb"[a-f0-9]{64}\n?", raw), "CREATE_RESULT")
            identifier = raw.decode().strip()
            proof = decode(
                self.ns["run"](
                    self.guard,
                    ["inspect", "--type", "container", "--format", INSPECT, identifier],
                    data=b"",
                    timeout=20,
                    limit=2048,
                )
            )
            require(
                proof
                == {
                    "id": identifier,
                    "image": image,
                    "label": nonce,
                    "status": "created",
                    "logDriver": "none",
                },
                "CONTAINER_BINDING",
            )
            owned = True
            return decode(bounded_start(self.ns, self.guard, identifier, packet))
        except TransportRefused:
            raise
        except Exception:
            raise TransportRefused("REVIEW11_PROCESS_TRANSPORT_COMMAND_FAILED") from None
        finally:
            if owned:
                try:
                    removed = self.ns["run"](
                        self.guard, ["rm", "--force", identifier], data=b"", timeout=20, limit=128
                    )
                    require(removed == (identifier + "\n").encode(), "CLEANUP")
                except Exception:
                    raise TransportRefused(
                        "REVIEW11_PROCESS_TRANSPORT_CLEANUP_UNCONFIRMED"
                    ) from None

    def classify(self, snapshot):
        try:
            self.guard.verify()
            data, digest = self.bounded(snapshot)
            extracted = self.invoke("extract-zones", {"snapshot": data})
            require(
                type(extracted) is dict
                and set(extracted)
                == {"format", "snapshotSha256", "zoneInputs", "internalPipeOnly", "rolloutReady"}
                and extracted["format"] == "ido-review11-private-zone-inputs-v1"
                and extracted["snapshotSha256"] == digest
                and extracted["internalPipeOnly"] is True
                and extracted["rolloutReady"] is False
                and type(extracted["zoneInputs"]) is list,
                "EXTRACT_RESULT",
            )
            self.bounded(extracted)
            node = self.invoke("node", {"inputs": extracted["zoneInputs"]})
            require(
                type(node) is dict
                and set(node)
                == {
                    "format",
                    "rawZoneVerdicts",
                    "oldApiModulesVerified",
                    "oldApiSourceCommit",
                    "rawRowsEmitted",
                    "rolloutReady",
                }
                and node["format"] == "ido-review11-zone-worker-v1"
                and node["oldApiModulesVerified"] is True
                and node["oldApiSourceCommit"] == API_SOURCE
                and node["rawRowsEmitted"] is False
                and node["rolloutReady"] is False
                and type(node["rawZoneVerdicts"]) is list,
                "NODE_RESULT",
            )
            result = self.invoke(
                "scan",
                self.bounded({"snapshot": data, "rawZoneVerdicts": node["rawZoneVerdicts"]})[0],
            )
            self.validate_result(result, data, digest, len(extracted["zoneInputs"]))
            self.guard.verify()
            return result
        except TransportRefused:
            raise
        except Exception:
            raise TransportRefused("REVIEW11_PROCESS_TRANSPORT_REFUSED") from None

    def validate_result(self, result, data, digest, zones):
        # Reconstruct the public receipt from counts, rejecting any additional/raw field.
        require(
            type(result) is dict
            and type(result.get("tables")) is dict
            and set(result["tables"]) == set(self.aggregate["TABLES"]),
            "SCAN_RESULT",
        )
        totals = {key: 0 for key in ("rows", "valuesClassified", "incompatible", "unknown")}
        for name, counts in result["tables"].items():
            require(
                type(counts) is dict
                and set(counts)
                == {"rows", "compatible", "incompatible", "unknown", "absent", "valuesClassified"}
                and all(type(value) is int and 0 <= value <= 20000 for value in counts.values())
                and counts["rows"] == data["tables"][name]["totalRows"]
                and counts["rows"]
                == sum(counts[k] for k in ("compatible", "incompatible", "unknown", "absent")),
                "SCAN_RESULT",
            )
            for key in totals:
                totals[key] += counts[key]
            require(counts["valuesClassified"] <= counts["rows"] * 32, "SCAN_RESULT")
        require(totals["rows"] <= 5000 and totals["valuesClassified"] <= 20000, "SCAN_RESULT")
        expected = {
            "format": "ido-review11-process-scan-v1",
            "status": "process-projections-scanned",
            "scope": "six-table-process-projections-in-memory",
            "snapshotSha256": digest,
            "tables": result["tables"],
            "rowsClassified": totals["rows"],
            "valuesClassified": totals["valuesClassified"],
            "incompatibleRows": totals["incompatible"],
            "unknownRows": totals["unknown"],
            "processBlockersPresent": bool(totals["incompatible"] or totals["unknown"]),
            "suppliedRowCountsAccounted": True,
            "pythonModuleProvenanceVerified": True,
            "rawZoneVerdictsDigestBound": True,
            "rawZoneVerdictCount": zones,
            "workerFormat": "ido-review11-process-worker-v1",
        }
        expected.update(
            dict.fromkeys(
                (
                    "databaseEnumerationVerified",
                    "databaseCatalogVerified",
                    "moduleProvenanceVerified",
                    "sharedDtoCompatibilityVerified",
                    "referenceIntegrityVerified",
                    "compatibilityScopeComplete",
                    "writerBarrierEstablished",
                    "formalPreflightPassed",
                    "rolloutReady",
                    "rawRowsEmitted",
                    "nodeModuleProvenanceVerified",
                ),
                False,
            )
        )
        require(canonical(result) == canonical(expected), "SCAN_RESULT")
