"""Fixed staging inventory. Reads only; never installs schemas or runs checkout.

This is an inventory for the last reported deployed images, not the Phase25
structural verifier. Namespace presence is deliberately NOT called verified.
Use prepare-purchase-environment-readonly.py to embed the reviewed SQL first.
"""

import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import stat
import subprocess
import sys

DEPLOYMENT = "34bcd68236c945dcaa6c181b1d505867"
DATABASE = "ido_mobile_candidate_" + DEPLOYMENT
MANIFEST_PATH = Path("/srv/ido-mobile-candidate-v1/creation-repair-20261004-v1/ai-deployment-manifest.json")
MANIFEST_SHA256 = "6a8197ee5ffe86b9a425dbceee22da1bc205086dca739f948fb1c2906245f817"
REPORTED_SOURCE = "277bd84b02adfa2719cbadf9a448665c9f24b8bd"
IMAGES = {
    "api": "sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43",
    "agent": "sha256:cd8589a5942f666f0bae55b1edc0fd29afa779503986d993126f1bd6456c4ab1",
    "app-db": "sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b",
}
IDENTITY = {"database": DATABASE, "systemIdentifier": "7683155203019587622", "databaseOid": "16384"}
LEDGER_COUNT = 127
LEDGER_SHA256 = "99c0e105074e2d73eac853388b5965d2cce7dc9178972b6ff7c71947e91d76a2"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
SCHEMAS = ("saved_work", "saved_work_purchase", "designer_cart", "designer_order_invalidation")
TABLES = (
    "public.app_schema_migrations", "public.ai_design_confirmations", "public.ai_confirmed_design_sources",
    "public.ai_designer_generations", "public.ai_generation_jobs", "public.ai_agent_app_tasks",
    "public.ai_private_results", "public.profiles", "public.products", "public.stores",
    "public.product_variants", "public.addresses", "saved_work.assets",
)
SOURCE_PATHS = (
    "server/candidates/designer-purchase-schema-check.ts",
    "server/storage/postgres/saved-work-purchase-schema.ts",
    "server/storage/postgres/designer-cart-schema.ts",
    "server/storage/postgres/designer-order-invalidation-schema.ts",
    "server/storage/postgres/confirmed-design-repository.ts",
    "server/storage/postgres/designer-purchase-source.ts",
)


class ReadFailure(Exception):
    pass


def require(condition, code):
    if not condition:
        raise ReadFailure(code)


def run(args, data=None):
    """No shell; fixed docker socket; no stderr or SQL/secret values in output."""
    try:
        result = subprocess.run(
            ["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", *args],
            input=data, text=True, encoding="utf-8", capture_output=True,
            timeout=25, env=ENV, check=False,
        )
    except subprocess.TimeoutExpired:
        raise ReadFailure("READ_TIMEOUT") from None
    require(result.returncode == 0, "READ_FAILED")
    require(len(result.stdout.encode("utf-8")) <= 131072, "OUTPUT_LIMIT")
    return result.stdout


def manifest():
    require(not any(p.is_symlink() for p in [MANIFEST_PATH, *MANIFEST_PATH.parents]), "MANIFEST_LINK")
    fd = os.open(MANIFEST_PATH, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid == 0 and info.st_nlink == 1
                and not stat.S_IMODE(info.st_mode) & 0o022 and 0 < info.st_size <= 131072, "MANIFEST_METADATA")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            data = stream.read(131073)
        require(hashlib.sha256(data).hexdigest() == MANIFEST_SHA256, "MANIFEST_CHANGED")
    finally:
        os.close(fd)


def inspect():
    # Deliberately do not inspect environment variables, secrets, mounts or logs.
    fmt = ('{"id":{{json .Id}},"image":{{json .Image}},"running":{{json .State.Running}},'
           '"started":{{json .State.StartedAt}},"restarts":{{json .RestartCount}},'
           '"deployment":{{json (index .Config.Labels "io.ido.mobile-candidate-deployment")}},'
           '"role":{{json (index .Config.Labels "io.ido.mobile-candidate-role")}}}')
    answer = {}
    for role, image in IMAGES.items():
        value = json.loads(run(["inspect", "--type", "container", "--format", fmt,
                                "ido-mobile-candidate-v1-" + DEPLOYMENT + "-" + role]))
        require(value.get("image") == image and value.get("running") is True
                and value.get("deployment") == DEPLOYMENT and value.get("role") == role
                and isinstance(value.get("id"), str) and re.fullmatch("[a-f0-9]{64}", value["id"])
                and isinstance(value.get("started"), str) and value["started"]
                and type(value.get("restarts")) is int and value["restarts"] >= 0, "RUNTIME_CHANGED")
        answer[role] = value
    return answer


def query(container, sql):
    transaction = (
        "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\n"
        "SET LOCAL statement_timeout='5s'; SET LOCAL lock_timeout='1s';\n"
        "SET LOCAL idle_in_transaction_session_timeout='8s'; SET LOCAL search_path=pg_catalog;\n"
        "SET LOCAL timezone='UTC';\n" + sql + "\nROLLBACK;\n"
    )
    value = json.loads(run(["exec", "-i", "--user", "postgres", container, "psql", "-X", "--no-password",
                            "-h", "/var/run/postgresql", "-U", "postgres", "-d", DATABASE,
                            "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate"], transaction))
    require(isinstance(value, dict) and value.get("readOnly") == "on", "READ_ONLY_REQUIRED")
    return value


IDENTITY_SQL = """select jsonb_build_object('readOnly',current_setting('transaction_read_only'),
 'database',current_database(),'systemIdentifier',(select system_identifier::text from pg_control_system()),
 'databaseOid',(select oid::text from pg_database where datname=current_database()));"""
CATALOG_SQL = """select jsonb_build_object('readOnly',current_setting('transaction_read_only'),
 'schemas',(select jsonb_object_agg(name,to_regnamespace(name) is not null) from unnest(array[""" + ",".join(
    "'" + s + "'" for s in SCHEMAS) + """]) name),
 'tables',(select jsonb_object_agg(name,coalesce((select relkind='r' and not relispartition
 from pg_class where oid=to_regclass(name)),false)) from unnest(array[""" + ",".join(
    "'" + t + "'" for t in TABLES) + """]) name));"""
LEDGER_SQL = """select jsonb_build_object('readOnly',current_setting('transaction_read_only'),
 'rows',coalesce((select jsonb_agg(jsonb_build_array(id,checksum) order by id)
 from (select id,checksum from public.app_schema_migrations order by id limit 128) bounded),'[]'::jsonb));"""


def validate_catalog(value):
    for key, expected in (("schemas", SCHEMAS), ("tables", TABLES)):
        require(isinstance(value.get(key), dict) and set(value[key]) == set(expected)
                and all(type(v) is bool for v in value[key].values()), "CATALOG_SHAPE_INVALID")


def ledger_check(container, present):
    if not present:
        return "absent_or_not_base_table"
    try:
        rows = query(container, LEDGER_SQL).get("rows")
        valid = isinstance(rows, list) and len(rows) == LEDGER_COUNT and all(
            isinstance(row, list) and len(row) == 2 and isinstance(row[0], str)
            and re.fullmatch(r"[0-9]{4}_[a-z0-9_]{1,123}", row[0])
            and isinstance(row[1], str) and re.fullmatch("[a-f0-9]{64}", row[1]) for row in rows)
        if not valid:
            return "not_confirmed"
        digest = hashlib.sha256(json.dumps(rows, separators=(",", ":")).encode()).hexdigest()
        return "verified" if digest == LEDGER_SHA256 else "not_confirmed"
    except (ReadFailure, ValueError, TypeError):
        return "not_confirmed"


def source_inventory(container):
    # Only selected code bytes. No imports or execution of application code.
    program = """import {openSync,readFileSync,fstatSync,closeSync,constants} from 'node:fs';
import {createHash} from 'node:crypto';
const paths=PATHS;
const files=paths.map(path=>{let fd;try{fd=openSync('/app/'+path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 const stat=fstatSync(fd);if(!stat.isFile()||stat.size>2097152)throw Error('FILE_INVALID');
 const data=readFileSync(fd,'utf8').replaceAll('\\r\\n','\\n');
 return {path,status:'observed',sha256:createHash('sha256').update(data).digest('hex')};
}catch(error){return {path,status:error?.code==='ENOENT'?'absent':'not_confirmed'};}
finally{if(fd!==undefined)closeSync(fd);}});
console.log(JSON.stringify(files));
""".replace("PATHS", json.dumps(SOURCE_PATHS))
    rows = json.loads(run(["exec", "-i", "--user", "1000:1000", container, "node", "--input-type=module"], program))
    require(isinstance(rows, list) and len(rows) == len(SOURCE_PATHS), "SOURCE_SHAPE_INVALID")
    for expected, row in zip(SOURCE_PATHS, rows):
        require(isinstance(row, dict) and row.get("path") == expected
                and row.get("status") in ("observed", "absent", "not_confirmed"), "SOURCE_SHAPE_INVALID")
        if row["status"] == "observed":
            require(set(row) == {"path", "status", "sha256"} and isinstance(row["sha256"], str)
                    and re.fullmatch("[a-f0-9]{64}", row["sha256"]), "SOURCE_SHAPE_INVALID")
        else:
            require(set(row) == {"path", "status"}, "SOURCE_SHAPE_INVALID")
    return rows


SAMPLE_SQL = "__SAMPLE_SQL__"
SAMPLE_KEYS = ("sampledConfirmations", "matchingPrivateAsset", "merchantReference", "currentMerchantBasics",
               "stockPresent", "commerceRulesObject", "ownerHasAddress")


def sample_inventory(container, tables):
    if not all(tables[name] for name in TABLES if name != "public.app_schema_migrations"):
        return {"status": "not_checked", "reason": "SAMPLE_TABLES_REQUIRED"}
    try:
        value = query(container, SAMPLE_SQL)
        counts = value.get("counts")
        require(isinstance(counts, dict) and set(counts) == set(SAMPLE_KEYS)
                and all(type(n) is int and 0 <= n <= 200 for n in counts.values())
                and all(n <= counts["sampledConfirmations"] for n in counts.values()), "SAMPLE_SHAPE_INVALID")
        return {"status": "observed", "scope": "latest_200_confirmations_all_accounts_aggregate_only",
                "counts": counts, "userSpecific": False, "purchaseEligibilityVerified": False}
    except (ReadFailure, ValueError, TypeError):
        return {"status": "not_confirmed", "reason": "SAMPLE_READ_FAILED"}


def main():
    stage = "host"
    limits = {"releaseReady": False, "businessFlowsTested": False, "deviceAccepted": False,
              "fullPurchaseSchemaVerified": False, "businessWrites": 0, "modelCalls": 0,
              "mobileBuilds": 0, "servicesRestarted": 0}
    try:
        require(len(sys.argv) == 1, "ARGUMENTS_REFUSED")
        require(SAMPLE_SQL != "__SAMPLE_SQL__", "PREPARED_COMMAND_REQUIRED")
        require(hasattr(os, "geteuid") and os.geteuid() == 0
                and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST")
        stage = "runtime"
        manifest()
        before = inspect()
        db = before["app-db"]["id"]
        stage = "database_identity"
        identity = query(db, IDENTITY_SQL)
        require(identity == {**IDENTITY, "readOnly": "on"}, "DATABASE_IDENTITY_CHANGED")
        stage = "catalog"
        catalog = query(db, CATALOG_SQL)
        validate_catalog(catalog)
        ledger = ledger_check(db, catalog["tables"]["public.app_schema_migrations"])
        stage = "source_inventory"
        sources = source_inventory(before["api"]["id"])
        stage = "sample_inventory"
        samples = sample_inventory(db, catalog["tables"])
        stage = "final_identity"
        require(query(db, IDENTITY_SQL) == identity, "DATABASE_IDENTITY_CHANGED")
        manifest()
        require(inspect() == before, "RUNTIME_CHANGED")
        print(json.dumps({"scope": "designer_purchase_environment_inventory", "status": "observed",
                          "checkedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                          "runtime": {"images": IMAGES, "manifestSha256": MANIFEST_SHA256,
                                      "matchesLastReportedImages": True, "reportedSourceCommit": REPORTED_SOURCE,
                                      "completeSourceProvenanceVerified": False, "effectiveConfigurationVerified": False},
                          "databaseIdentityMatched": True, "migrationLedger": ledger,
                          "extensions": [{"schema": name, "presence": "present" if catalog["schemas"][name] else "absent",
                                          "structuralVerification": "not_checked"} for name in SCHEMAS],
                          "sourceFiles": sources, "sampleInventory": samples,
                          "observationIsAtomicAcrossProbes": False, **limits}, sort_keys=True))
        return 0  # Only the inventory completed. Never a release/checkout exit code.
    except Exception as error:
        code = str(error) if isinstance(error, ReadFailure) else "READ_UNAVAILABLE"
        print(json.dumps({"scope": "designer_purchase_environment_inventory", "status": "not_confirmed",
                          "stage": stage, "code": code, **limits}, sort_keys=True))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
