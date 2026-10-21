"""Read-only refusal detail; reuse the exact uploaded v1 and stop before any worker."""

import contextlib
import hashlib
import io
import json
import os
import stat
import sys

PATH = "/home/ecs-user/creation-review11-process-observation-v1.py"
SHA = "a41f2e95b06593bdc7c721db97c8e8d5d0c707f85f875e1e1aeb1bc1210512be"
REASONS = ("PROCESS_TRANSACTION", "PROCESS_CATALOG", "PROCESS_ROW_LIMIT",
           "PROCESS_STORAGE_LIMIT", "PROCESS_SERIALIZED_LIMIT", "PROCESS_OUTPUT_LIMIT",
           "PROCESS_SNAPSHOT_COMPLETE")


def number(value):
    return value if type(value) is int and 0 <= value < 2**63 else None


def mapping(value):
    return value if type(value) is dict else {}


def details(value, projection, validate):
    result = {"validatorCode": "UNEXPECTED_VALIDATOR_ERROR", "projectionAccepted": False}
    try:
        validate(value)
        result.update(validatorCode="ACCEPTED_ON_RECHECK", projectionAccepted=True)
    except Exception as error:
        allowed = {"REVIEW11_PROCESS_QUERY_" + reason for reason in REASONS[:-1]}
        allowed.add("REVIEW11_PROCESS_QUERY_RESULT")
        if type(error) is ValueError and str(error) in allowed:
            result["validatorCode"] = str(error)
    value = mapping(value)
    reason = value.get("reason")
    result["reason"] = reason if type(reason) is str and reason in REASONS else "UNKNOWN_SHAPE"
    catalog = mapping(value.get("catalog"))
    result["catalog"] = {key: catalog.get(key) if type(catalog.get(key)) is bool else None
                         for key in ("verified", "roleBypassesRls", "bindingForeignKeyVerified")}
    result["catalogIssues"] = []
    tables = {**projection.TABLES, projection.BINDING: ("generation_id", (("agent", "text"),))}
    for table, (key, fields) in tables.items():
        for group, columns in (("tables", ((None, None),)), ("columns", ((key, "uuid"), *fields))):
            entries = catalog.get(group)
            entries = entries if type(entries) is list else []
            for column, kind in columns:
                matches = [item for item in entries if type(item) is dict
                           and item.get("table") == table
                           and (column is None or item.get("column") == column)]
                label = table + ("." + column if column else "")
                if len(matches) != 1:
                    result["catalogIssues"].append({"field": label, "issue": "MISSING_OR_DUPLICATE"})
                    continue
                item = matches[0]
                checks = ({"tableMatches": item.get("tableMatches") is True,
                           "primaryKeyVerified": item.get("primaryKeyVerified") is True}
                          if column is None else
                          {"typeMatches": item.get("actualType") == kind,
                           "notNull": item.get("notNull") is True,
                           "matches": item.get("matches") is True})
                if not all(checks.values()):
                    result["catalogIssues"].append({"field": label, **checks})
    counts = mapping(value.get("enumeration"))
    result["counts"] = {table: {key: number(mapping(counts.get(table)).get(key))
                                for key in ("totalRows", "selectedRows")}
                        for table in projection.TABLES}
    limits = mapping(value.get("limits"))
    result["limits"] = {key: number(limits.get(key)) for key in
                        ("maxRows", "sentinelLimit", "maxRowBytes", "maxProjectedBytes",
                         "maxOutputBytes", "serializedUpperBound")}
    return result


def diagnose(entry):
    report = {"status": "STOPPED_BEFORE_PROJECTION", "databaseWrites": 0,
              "servicesChanged": False, "workerContainersStarted": 0,
              "rawDatabaseRowsEmitted": False, "postQueryBindingsRechecked": False,
              "snapshotCompatibilityVerified": False, "rolloutReady": False}
    configure = entry["configure"]

    def install(pack):
        namespace = configure(pack)
        projection = sys.modules["review11_projection"]
        original = projection.validate_projection_result

        def observe(value):
            try:
                report.update(details(value, projection, original))
                report["status"] = "PROJECTION_REASON_OBSERVED"
            finally:
                raise ValueError("REVIEW11_DATABASE_DIAGNOSTIC_STOP")

        projection.validate_projection_result = observe
        return namespace

    entry["configure"] = install
    output = io.StringIO()
    try:
        with contextlib.redirect_stdout(output):
            entry["main"]()
    finally:
        entry["configure"] = configure
    if report["status"] == "STOPPED_BEFORE_PROJECTION":
        try:
            code = json.loads(output.getvalue()).get("code")
        except Exception:
            code = None
        allowed = ("REVIEW11_DATABASE_PROCESS_PROJECTION_REFUSED", "REVIEW11_PROCESS_PACKAGE_REFUSED")
        report["entryCode"] = code if type(code) is str and code in allowed else "OTHER_GUARD_STOP"
    return report


def main():
    try:
        fd = os.open(PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
        with os.fdopen(fd, "rb") as stream:
            meta = os.fstat(stream.fileno())
            if not stat.S_ISREG(meta.st_mode) or meta.st_nlink != 1 or meta.st_size != 362085:
                raise ValueError("UPLOAD_FILE")
            raw = stream.read(362086)
        if len(raw) != 362085 or hashlib.sha256(raw).hexdigest() != SHA:
            raise ValueError("UPLOAD_CHANGED")
        entry = {"__name__": "verified_process_diagnostic"}
        exec(compile(raw, "verified-process-check", "exec"), entry)
        result = diagnose(entry)
    except Exception:
        result = {"status": "DIAGNOSTIC_STOPPED", "rolloutReady": False}
    print(json.dumps(result, ensure_ascii=True, indent=2))


if __name__ == "__main__":
    main()
