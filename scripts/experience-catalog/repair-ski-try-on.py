"""Narrow staging catalog repair. Default is read-only; --apply backs up before writing.

The five source prompts in products-source.json explicitly describe ski JACKETS.
Do not infer all products named 'ski suit' are jackets, or alter customer designs.
"""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess

DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
CONTAINER = "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db"
BACKUP = Path("/var/backups/ido-display-catalog-20260923")
IDS = (
    "7e00767e-5794-5ed7-9906-4db2a8f01fcf", "18633227-409c-5bef-aaa2-c82552262e8e",
    "4316bdc7-09e6-598d-bbe2-7cb47ba61d86", "ffa56306-6708-5dab-88c4-93800e359574",
    "aac4cda5-0041-5cdf-8f3e-6fbc71a63026",
)


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def snapshot(lock=False):
    return ("SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM (SELECT id::text,sku,category,"
            "cover_url,status,catalog_attributes,metadata,updated_at::text FROM products "
            "WHERE id IN (" + ",".join(quote(value) for value in IDS) + ") ORDER BY id "
            + ("FOR UPDATE" if lock else "") + ") p")


def sql(statement):
    result = subprocess.run([
        "docker", "--host", "unix:///var/run/docker.sock", "exec", "-i", CONTAINER,
        "psql", "-X", "-qAt", "--no-password", "-U", "postgres", "-d", DATABASE,
        "-v", "ON_ERROR_STOP=1",
    ], input=statement.encode(), capture_output=True, timeout=30)
    if result.returncode:
        raise RuntimeError("CATALOG_SQL_FAILED: transaction not confirmed; inspect saved backup")
    return result.stdout.decode().strip()


def validate(rows):
    if not isinstance(rows, list) or {row["id"] for row in rows} != set(IDS) or len(rows) != 5:
        raise ValueError("CATALOG_SCOPE_CHANGED")
    for row in rows:
        number = IDS.index(row["id"]) + 1
        path = f"/mobile-candidate/static/experience-catalog-v1/ski-0{number}.png"
        if (row["sku"] != f"IDO-EXP-SKI-0{number}" or row["category"] != "滑雪服"
                or row["status"] != "active"
                or row["cover_url"] not in (path, "https://staging.fcztcx.com" + path)
                or row["metadata"].get("source") != "experience-20260916-v1"
                or row["metadata"].get("testOnly") is not True
                or not isinstance(row["catalog_attributes"], dict)
                or row["catalog_attributes"].get("try_on_slot") not in (None, "outerwear")):
            raise ValueError("CATALOG_PRODUCT_CHANGED")


def write_new(name, value):
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
    with os.fdopen(os.open(BACKUP / name, flags, 0o600), "w", encoding="utf-8") as output:
        output.write(value)
        output.flush()
        os.fsync(output.fileno())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    if socket.gethostname().split(".")[0] != "ido-staging-app-01" or os.geteuid() != 0:
        raise RuntimeError("WRONG_HOST_OR_USER")
    before = json.loads(sql("BEGIN READ ONLY; SET LOCAL statement_timeout='10s'; "
                            + snapshot() + "; ROLLBACK;"))
    validate(before)
    needed = sum(row["catalog_attributes"].get("try_on_slot") != "outerwear" for row in before)
    print(json.dumps({"matched_test_products": 5, "missing_outerwear_slot": needed}))
    if not args.apply or not needed:
        return
    if BACKUP.parent.resolve() != BACKUP.parent:
        raise RuntimeError("BACKUP_PARENT_CHANGED")
    BACKUP.mkdir(mode=0o700)  # refuse overwrite/retry after an uncertain previous run
    write_new("before.json", json.dumps(before, ensure_ascii=False, indent=2) + "\n")
    expected = quote(json.dumps(before)) + "::jsonb"
    statements = ["BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='15s';",
                  "DO $check$ BEGIN IF (" + snapshot(True) + ") IS DISTINCT FROM " + expected
                  + " THEN RAISE EXCEPTION 'CATALOG_CONCURRENT_CHANGE'; END IF; END $check$;"]
    for row in before:
        if row["catalog_attributes"].get("try_on_slot") != "outerwear":
            statements.append("UPDATE products SET catalog_attributes=catalog_attributes || "
                              "'{\"try_on_slot\":\"outerwear\"}'::jsonb,updated_at=clock_timestamp() "
                              "WHERE id=" + quote(row["id"]) + "::uuid;")
    statements += [snapshot() + ";", "COMMIT;"]
    # If communication fails after COMMIT, do not retry blindly; the backup stays available.
    after = json.loads(sql("\n".join(statements)))
    validate(after)
    if any(row["catalog_attributes"].get("try_on_slot") != "outerwear" for row in after):
        raise RuntimeError("CATALOG_VERIFY_FAILED")
    write_new("after.json", json.dumps(after, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"updated_test_products": needed, "backup": str(BACKUP)}))


if __name__ == "__main__":
    main()
