"""Fingerprint all non-system application tables in an existing read-only snapshot.

Configure a private backup-rehearsal module before source dump and isolated restore.
No connections, backup execution, credentials or production restore entry point.
"""
import hashlib
import json
import re


def require(value):
    if value is not True:
        raise ValueError("REVIEW_BACKUP_TABLE_SET_INVALID")


def fingerprint(snapshot):
    tables = json.loads(snapshot.query("SELECT replace(coalesce(json_agg(json_build_array(schemaname,tablename) "
        "ORDER BY schemaname COLLATE \"C\",tablename COLLATE \"C\"),'[]')::text,chr(10),'') FROM pg_tables "
        "WHERE schemaname <> 'information_schema' AND schemaname !~ '^pg_';"))
    require(type(tables) is list and 0 < len(tables) <= 550)
    for pair in tables:
        require(type(pair) is list and len(pair) == 2 and all(type(v) is str and
            re.fullmatch(r"[a-z_][a-z0-9_]*", v) is not None for v in pair))
        require(pair[0] != "information_schema" and not pair[0].startswith("pg_"))
    require(tables == sorted(tables) and len({tuple(pair) for pair in tables}) == len(tables))
    parts = []
    for schema, table in tables:
        name = schema + "." + table
        parts.append("SELECT '" + name + "' name,count(*) n,encode(sha256(convert_to("
            "coalesce(string_agg(h,'' ORDER BY h),''),'UTF8')),'hex') h FROM "
            "(SELECT encode(sha256(convert_to(row_to_json(r)::text,'UTF8')),'hex') h "
            'FROM "' + schema + '"."' + table + '" r) rows')
    rows = json.loads(snapshot.query("SELECT replace(json_agg(t ORDER BY name COLLATE \"C\")::text,chr(10),'') FROM (" +
                                     ' UNION ALL '.join(parts) + ') t;'))
    require(type(rows) is list and len(rows) == len(tables))
    for row, pair in zip(rows, tables, strict=True):
        require(type(row) is dict and set(row) == {"name", "n", "h"} and row["name"] == ".".join(pair))
        require(type(row["n"]) is int and row["n"] >= 0 and type(row["h"]) is str and
                re.fullmatch(r"[a-f0-9]{64}", row["h"]) is not None)
    encoded = json.dumps(rows, sort_keys=True, separators=(',', ':')).encode()
    return {"format": "ido-review-policy-snapshot-v1", "tables": len(rows),
            "rows": sum(row["n"] for row in rows), "sha256": hashlib.sha256(encoded).hexdigest()}


def configure_backup_owner(backup):
    require(callable(getattr(backup, "fingerprint", None)) and callable(getattr(backup, "restore", None)))
    backup.fingerprint = fingerprint
