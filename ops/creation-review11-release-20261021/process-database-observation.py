"""Single-query observation library; no writer barrier or release authorization.
The trusted packager authenticates sources and provides offline classifiers.
"""

import copy
import hashlib
import json
import re

SOURCE = "631f201c90eafcd9560931a756e0b5f4a7f4556c"
BASE_QUERY_SHA = "7869973a6625c1600c13d4cddddfcfdc9d81c04cf7f1b583caf0575cb0ef02b1"
MAX_OUTPUT = 20 * 1024 * 1024
MAX_PROCESS = 18 * 1024 * 1024
PROOF_KEYS = (
    "projectionModuleVerified",
    "pythonModuleProvenanceVerified",
    "nodeModuleProvenanceVerified",
)
TABLES = (
    "product_templates",
    "ai_designer_turns",
    "ai_designer_generations",
    "ai_generation_jobs",
    "ai_agent_submissions",
    "agent_runtime_tasks",
)
FALSE_FLAGS = (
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
)


REASONS = frozenset(
    {
        "PROCESS_TRANSACTION",
        "PROCESS_CATALOG",
        "PROCESS_ROW_LIMIT",
        "PROCESS_STORAGE_LIMIT",
        "PROCESS_SERIALIZED_LIMIT",
        "PROCESS_OUTPUT_LIMIT",
    }
)
NUMBER_LIMITS = (
    "maxRows",
    "sentinelLimit",
    "maxRowBytes",
    "maxProjectedBytes",
    "maxOutputBytes",
    "serializedUpperBound",
    "serializedMaxRowBytes",
    "serializedOversizedRows",
    "storageUpperBound",
    "storageMaxRowBytes",
    "storageOversizedRows",
)
BOOLEAN_LIMITS = ("serializedTotalExceeded", "storageTotalExceeded")
CATALOG_FLAGS = ("verified", "roleBypassesRls", "bindingForeignKeyVerified")


def mapping(value):
    return value if type(value) is dict else {}


def number(value):
    return value if type(value) is int and 0 <= value < 2**63 else None


def boolean(value):
    return value if type(value) is bool else None


def refusal_detail(value):
    """Sanitize a rejected SQL envelope; never accept or re-run its validation."""
    value = mapping(value)
    status, reason = value.get("status"), value.get("reason")
    refused = type(status) is str and status == "refused"
    reason = (
        reason
        if refused and type(reason) is str and reason in REASONS
        else "PROCESS_RESULT_REJECTED"
    )
    catalog = mapping(value.get("catalog"))
    enumeration = mapping(value.get("enumeration"))
    limits = mapping(value.get("limits"))
    return {
        "format": "ido-review11-process-refusal-detail-v1",
        "reason": reason,
        "queryReportedRefusal": refused,
        "catalog": {key: boolean(catalog.get(key)) for key in CATALOG_FLAGS},
        "counts": {
            table: {
                key: number(mapping(enumeration.get(table)).get(key))
                for key in ("totalRows", "selectedRows")
            }
            for table in TABLES
        },
        "limits": {
            **{key: number(limits.get(key)) for key in NUMBER_LIMITS},
            **{key: boolean(limits.get(key)) for key in BOOLEAN_LIMITS},
        },
        "rawDatabaseRowsEmitted": False,
        "snapshotCompatibilityVerified": False,
        "rolloutReady": False,
    }


def require(condition, code):
    if not condition:
        raise ValueError("REVIEW11_DATABASE_PROCESS_" + code)


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def combined_sql(base, projection):
    require(type(base) is bytes and sha(base) == BASE_QUERY_SHA, "BASE_QUERY")
    require(type(projection) is str, "QUERY")
    query = projection.strip()
    require(query.startswith("WITH\n") and query.endswith(";") and query.count(";") == 1, "QUERY")
    prefix, statement = base.split(b"\nWITH ", 1)
    suffix = b";\nROLLBACK;\n"
    require(statement.endswith(suffix), "BASE_QUERY")
    sql = (
        prefix + b"\nSET LOCAL work_mem='8MB';\n"
        b"SET LOCAL max_parallel_workers_per_gather=0; SET LOCAL jit=off;\n"
        b"SELECT json_build_object('base',(WITH "
        + statement[: -len(suffix)]
        + b"),'process',("
        + query[:-1].encode("utf-8")
        + b"));\nROLLBACK;\n"
    )
    require(len(sql) <= 131072, "QUERY_LIMIT")
    return sql


def checked_report(value, snapshot, digest):
    """Allow only the fixed aggregate worker receipt, never arbitrary callback data."""
    require(type(value) is dict, "CLASSIFICATION")
    fixed = {
        "format": "ido-review11-process-scan-v1",
        "status": "process-projections-scanned",
        "scope": "six-table-process-projections-in-memory",
        "snapshotSha256": digest,
        "workerFormat": "ido-review11-process-worker-v1",
    }
    true_flags = (
        "suppliedRowCountsAccounted",
        "pythonModuleProvenanceVerified",
        "rawZoneVerdictsDigestBound",
    )
    numbers = (
        "rowsClassified",
        "valuesClassified",
        "incompatibleRows",
        "unknownRows",
        "rawZoneVerdictCount",
    )
    require(
        set(value)
        == set(fixed)
        | set(true_flags)
        | set(FALSE_FLAGS)
        | set(numbers)
        | {"tables", "processBlockersPresent"},
        "CLASSIFICATION",
    )
    require(all(value[key] == item for key, item in fixed.items()), "CLASSIFICATION")
    require(
        all(value[key] is True for key in true_flags)
        and all(value[key] is False for key in FALSE_FLAGS),
        "CLASSIFICATION",
    )
    require(
        all(type(value[key]) is int and 0 <= value[key] <= 20000 for key in numbers),
        "CLASSIFICATION",
    )
    require(type(value["tables"]) is dict and set(value["tables"]) == set(TABLES), "CLASSIFICATION")
    for name, count in value["tables"].items():
        require(
            type(count) is dict
            and set(count)
            == {"rows", "compatible", "incompatible", "unknown", "absent", "valuesClassified"},
            "CLASSIFICATION",
        )
        require(all(type(n) is int and 0 <= n <= 20000 for n in count.values()), "CLASSIFICATION")
        require(
            count["rows"]
            == snapshot["tables"][name]["totalRows"]
            == sum(count[k] for k in ("compatible", "incompatible", "unknown", "absent")),
            "CLASSIFICATION",
        )
        require(
            count["compatible"] + count["incompatible"]
            <= count["valuesClassified"]
            <= count["rows"] * (1 if name in TABLES[:2] else 32),
            "CLASSIFICATION",
        )
    for key, column in (
        ("rowsClassified", "rows"),
        ("valuesClassified", "valuesClassified"),
        ("incompatibleRows", "incompatible"),
        ("unknownRows", "unknown"),
    ):
        require(
            value[key] == sum(row[column] for row in value["tables"].values()), "CLASSIFICATION"
        )
    require(
        value["rawZoneVerdictCount"]
        == sum(value["tables"][name]["valuesClassified"] for name in TABLES[:2]),
        "CLASSIFICATION",
    )
    require(
        value["processBlockersPresent"] is bool(value["incompatibleRows"] or value["unknownRows"]),
        "CLASSIFICATION",
    )
    return copy.deepcopy(value)


def configure(ns, projection, classify_snapshot, *, source_proof=None):
    """Install on gates.load_base(raw); provenance comes only from its trusted packager."""
    proof = (
        dict.fromkeys(PROOF_KEYS, False) if source_proof is None else copy.deepcopy(source_proof)
    )
    require(
        type(proof) is dict
        and set(proof) == set(PROOF_KEYS)
        and all(type(v) is bool for v in proof.values()),
        "SOURCE_PROOF",
    )
    require(projection.SOURCE_COMMIT == SOURCE and callable(classify_snapshot), "MODULE_SCOPE")
    original_sql, original_validate = ns["sql_for"], ns["validate_result"]
    original_collect, original_run = ns["collect"], ns["run"]
    expected_digest = sha(ns["canonical"](ns["EXPECTED"]))
    projection_sql = projection.build_projection_sql()
    sql = combined_sql(original_sql(ns["EXPECTED"]), projection_sql)
    active = None
    pending_detail = None
    original_main = ns["main"]

    def sql_for(expected):
        require(sha(ns["canonical"](expected)) == expected_digest, "INPUT_CHANGED")
        return sql

    def transport(snapshot, args, data=b"", timeout=20, limit=131072):
        # This exact DB socket command alone may return the larger private projection.
        is_query = (
            type(args) is list
            and len(args) == 21
            and args[:4] == ["exec", "-i", "--user", "postgres"]
            and type(args[4]) is str
            and re.fullmatch(r"[0-9a-f]{64}", args[4])
            and args[5:]
            == [
                "psql",
                "-X",
                "--no-password",
                "-h",
                "/var/run/postgresql",
                "-p",
                "5432",
                "-U",
                "postgres",
                "-d",
                ns["DATABASE"],
                "-qAt",
                "-v",
                "ON_ERROR_STOP=1",
                "-v",
                "VERBOSITY=sqlstate",
            ]
        )
        require(type(limit) is int and 0 < limit <= 131072, "TRANSPORT_LIMIT")
        if is_query:
            require(limit == 131072, "TRANSPORT_LIMIT")
            require(data == sql, "QUERY_CHANGED")
        return original_run(
            snapshot, args, data, timeout=timeout, limit=MAX_OUTPUT if is_query else limit
        )

    def validate_result(raw, expected):
        nonlocal pending_detail
        require(active is not None and "snapshot" not in active, "QUERY_COUNT")
        require(type(raw) is bytes and len(raw) <= MAX_OUTPUT, "OUTPUT_LIMIT")
        outer = ns["decode"](raw)
        require(set(outer) == {"base", "process"}, "RESULT_SHAPE")
        base_raw = ns["canonical"](outer["base"])
        require(len(base_raw) <= 131072, "BASE_OUTPUT_LIMIT")
        result = original_validate(base_raw, expected)
        try:
            require(len(ns["canonical"](outer["process"])) <= MAX_PROCESS, "OUTPUT_LIMIT")
            selected = projection.validate_projection_result(outer["process"])
        except Exception:
            pending_detail = refusal_detail(outer["process"])
            pending_detail.update(
                status="creation-review11-process-projection-refusal-detail",
                databaseWrites=0, servicesChanged=False, workerContainersStarted=0,
                postQueryBindingsRechecked=False,
            )
            raise ValueError("REVIEW11_DATABASE_PROCESS_PROJECTION_REFUSED") from None
        active["snapshot"] = selected
        active["digest"] = sha(ns["canonical"](selected))
        return result

    def observe(snapshot, docker, expected):
        nonlocal active
        require(active is None, "REENTRANT")
        active = {}
        try:
            result = original_collect(snapshot, docker, expected)
            require(set(active) == {"snapshot", "digest"}, "QUERY_COUNT")
            selected, digest = active["snapshot"], active["digest"]
            try:
                answer = classify_snapshot(selected, snapshot)
            except Exception:
                raise ValueError("REVIEW11_DATABASE_PROCESS_CLASSIFIER_FAILED") from None
            require(sha(ns["canonical"](selected)) == digest, "SNAPSHOT_CHANGED")
            scan = checked_report(answer, selected, digest)
            # Original before/after DB guards ran; now recheck after offline classification too.
            snapshot.verify()
            template_raw, state_raw = (snapshot.read(ns[key]) for key in ("TEMPLATE", "STATE"))
            require(
                sha(template_raw) == result["parentTemplateSha256"]
                and sha(state_raw) == result["ownerStateSha256"],
                "BINDING_CHANGED",
            )
            binding = ns["binding"](
                docker, ns["validate_state"](ns["decode"](state_raw)), ns["decode"](template_raw)
            )
            require(
                sha(ns["canonical"](binding)) == result["databaseBindingSha256"], "BINDING_CHANGED"
            )
            snapshot.verify()
            sources_verified = all(proof.values())
            for key, code in (
                ("incompatibleRows", "PROCESS_INCOMPATIBLE"),
                ("unknownRows", "PROCESS_UNKNOWN"),
            ):
                if scan[key]:
                    result["blockerCodes"].append(code)
            if not sources_verified:
                result["blockerCodes"].append("PROCESS_MODULE_SOURCES_UNVERIFIED")
            result.update(
                format="ido-review11-process-database-observation-v1",
                status="creation-review11-process-database-observed",
                partialScope="identity-ledger-four-catalogs-activity-and-added-process-inputs",
                processScan=scan,
                processSourceProof=proof.copy(),
                processDatabaseEnumerationVerified=True,
                processNecessaryCatalogVerified=True,
                processModuleSourcesVerified=sources_verified,
                allProcessStatusesIncluded=True,
                addedProcessScope="review11-added-process-execution-contract-v1",
                addedProcessScopeCompleteAtSnapshot=sources_verified,
                addedProcessRollbackCompatibleOnlyAtSnapshot=(
                    sources_verified and not scan["processBlockersPresent"]
                ),
                fullDatabaseIntegrityAudited=False,
                writerBarrierEstablished=False,
                formalPreflightPassed=False,
                rolloutReady=False,
                blockingCountsPresent=bool(result["blockerCodes"]),
                processSqlSources={
                    "baseQuerySha256": BASE_QUERY_SHA,
                    "projectionQuerySha256": sha(projection_sql.encode()),
                    "combinedQuerySha256": sha(sql),
                    "sourceCommit": SOURCE,
                },
                unverifiedGates=["WRITER_BARRIER", "FORMAL_PREFLIGHT"],
                databaseSnapshotCoversProcessInputs=True,
                fileAndDatabaseBindingsRecheckedAfterClassification=True,
            )
            return result
        finally:
            active = None

    def main():
        nonlocal pending_detail
        pending_detail = None
        try:
            code = original_main()
            if code == 1 and pending_detail is not None:
                print(json.dumps(pending_detail, sort_keys=True, ensure_ascii=True))
            return code
        finally:
            pending_detail = None

    ns["main"] = main
    ns["sql_for"], ns["validate_result"], ns["run"], ns["collect"] = (
        sql_for,
        validate_result,
        transport,
        observe,
    )
    return ns
