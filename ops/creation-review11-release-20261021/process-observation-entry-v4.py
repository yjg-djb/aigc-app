"""Sealed offline-worker observation entry. PACK is supplied only by the exporter."""

import base64
import copy
import hashlib
import json
import os
import resource
import socket
import sys
import types

PACK = None
BINDING_FORMAT = "ido-review11-validated-mount-order-v1"


def require(ok):
    if ok is not True:
        raise ValueError("REVIEW11_PROCESS_PACKAGE_CHANGED")


def held_sources(pack):
    require(type(pack) is dict and set(pack) == {"format", "toolCommit", "files", "workerPaths"})
    require(pack["format"] == "ido-review11-process-package-v2")
    result = {}
    require(type(pack["files"]) is dict and len(pack["files"]) == 19)
    for name, item in pack["files"].items():
        require(type(item) is dict and set(item) == {"bytes", "sha256", "data", "source"})
        raw = base64.b64decode(item["data"], validate=True)
        require(len(raw) == item["bytes"] and len(raw) < 200000)
        require(hashlib.sha256(raw).hexdigest() == item["sha256"])
        result[name] = raw
    return result


def module(raw, name):
    value = types.ModuleType(name)
    sys.modules[name] = value
    exec(compile(raw, "sealed-public-module", "exec"), value.__dict__)
    return value


def configure(pack):
    sources = held_sources(pack)
    gates = module(sources["release-database-gates.py"], "review11_gates")
    namespace = gates.load_base(sources["base-v2.py"])
    projection = module(sources["process-snapshot-query.py"], "review11_projection")
    transport = module(sources["process-worker-transport.py"], "review11_transport")
    collector = module(sources["process-database-observation.py"], "review11_collector")
    paths = pack["workerPaths"]
    require(type(paths) is dict and len(paths) == 13)
    bundle = {path: sources[key] for path, key in paths.items()}
    require(transport.SOURCE_PINS is None)
    # Only this held, hash-checked package supplies pins. No CLI/env or DB field can set them.
    transport.SOURCE_PINS = {
        path: {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
        for path, raw in bundle.items()
    }

    def classify(snapshot_value, snapshot_guard):
        return transport.WorkerTransport(namespace, snapshot_guard, bundle).classify(snapshot_value)

    collector.configure(
        namespace,
        projection,
        classify,
        source_proof={
            "projectionModuleVerified": True,
            "pythonModuleProvenanceVerified": True,
            "nodeModuleProvenanceVerified": True,
        },
    )
    binding = module(sources["binding-order-observation.py"], "review11_binding_order")
    observations = []
    binding.install(namespace, observations)
    original_collect, original_main = namespace["collect"], namespace["main"]

    def collect(*args, **kwargs):
        result = original_collect(*args, **kwargs)
        # The original collector has completed all three binding checks here.
        # These describe comparison mechanics, not broader integrity acceptance.
        result.update(
            databaseBindingFormat=BINDING_FORMAT,
            bindingObservations=copy.deepcopy(observations),
            referenceIntegrityVerified=False,
        )
        return result

    def observed_main():
        observations.clear()
        returned = original_main()
        if returned != 0:
            print(json.dumps({
                "status": "creation-review11-process-binding-observations",
                "observationCompleted": False,
                "databaseBindingFormat": BINDING_FORMAT,
                "bindingObservations": copy.deepcopy(observations),
                "referenceIntegrityVerified": False,
                "automaticRetry": False,
                "databaseWrites": 0,
                "servicesChanged": False,
                "rawDatabaseRowsEmitted": False,
                "rolloutReady": False,
            }, sort_keys=True))
        return returned

    namespace["collect"], namespace["main"] = collect, observed_main
    return namespace


def main():
    try:
        require(
            sys.platform == "linux"
            and len(sys.argv) == 1
            and os.geteuid() == 0
            and socket.gethostname().split(".")[0] == "ido-staging-app-01"
        )
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        return configure(PACK)["main"]()
    except Exception:
        print(
            json.dumps(
                {
                    "status": "creation-review11-process-observation-refused",
                    "code": "REVIEW11_PROCESS_PACKAGE_REFUSED",
                    "rawDatabaseRowsEmitted": False,
                    "rolloutReady": False,
                }
            )
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
