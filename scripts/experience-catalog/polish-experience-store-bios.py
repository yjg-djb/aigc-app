"""2026-10-27 review item C1 (user-approved): the three internal test stores' public presentation profiles drop
the internal sentence " 店铺体验分享展示身份，未开通登录。" from their bio.

preflight (default, read-only) | apply | rollback. One guarded transaction; before/after evidence in a root-only
backup directory. Only those three profiles' bio changes; nothing else (no store, product, post, login or service).
Usage on the staging host: sudo -n python3 -I -B polish-experience-store-bios.py [preflight|apply|rollback]
"""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess

DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
CONTAINER = "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db"
BACKUP = Path("/var/backups/ido-experience-store-bios-20261027-v1")
SUFFIX = " 店铺体验分享展示身份，未开通登录。"
PROFILES = ["63001b40-6906-5f46-9290-b9ac62e2a73e", "7c7490bc-9900-5516-84f1-2d7357fb7e87", "85f7fe11-32ac-5bf8-a6fc-4a008caf2e2f"]


def require(ok, code):
    if not ok: raise ValueError(code)


def quote(value): return "'" + value.replace("'", "''") + "'"


def snapshot(lock=False):
    return ("SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM (SELECT id::text,bio,account_domain,identity_issuer FROM profiles WHERE id IN ("
        + ",".join(quote(i) + "::uuid" for i in PROFILES) + ") ORDER BY id" + (" FOR UPDATE" if lock else "") + ") p")


def validate(rows, applied):
    require(isinstance(rows, list) and sorted(r["id"] for r in rows) == sorted(PROFILES), "PROFILE_SCOPE_CHANGED")
    for row in rows:
        require(row["account_domain"] == "store" and row["identity_issuer"] is None, "NOT_STORE_PRESENTATION_PROFILE")
        bio = row["bio"] or ""
        require(bool(bio.strip()) and (SUFFIX not in bio if applied else bio.endswith(SUFFIX) and bio.count(SUFFIX) == 1), "BIO_STATE_UNEXPECTED")


def sql(statement):
    result = subprocess.run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "exec", "-i", CONTAINER,
        "psql", "-X", "-qAt", "--no-password", "-U", "postgres", "-d", DATABASE, "-v", "ON_ERROR_STOP=1"],
        input=statement.encode(), capture_output=True, timeout=35, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"})
    if result.returncode: raise RuntimeError("BIO_TRANSACTION_NOT_CONFIRMED")
    return result.stdout.decode().strip()


def read(): return json.loads(sql("BEGIN READ ONLY; SET LOCAL statement_timeout='10s'; " + snapshot() + "; ROLLBACK;"))


def guarded(before, statements):
    return "\n".join(["BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='20s';",
        "DO $guard$ BEGIN IF current_database()<>" + quote(DATABASE) + " THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF; IF (" + snapshot(True)
        + ") IS DISTINCT FROM " + quote(json.dumps(before, ensure_ascii=False)) + "::jsonb THEN RAISE EXCEPTION 'BIO_STATE_CHANGED'; END IF; END $guard$;",
        *statements, snapshot() + ";", "COMMIT;"])


def write_new(name, value):
    with os.fdopen(os.open(BACKUP / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), "w", encoding="utf-8") as out:
        out.write(json.dumps(value, ensure_ascii=False, indent=2) + "\n"); out.flush(); os.fsync(out.fileno())


def apply():
    before = read(); validate(before, applied=False)
    require(BACKUP.parent.resolve() == BACKUP.parent, "BACKUP_PARENT_CHANGED")
    BACKUP.mkdir(mode=0o700); write_new("before.json", before)
    statements = ["UPDATE profiles SET bio=" + quote(row["bio"].removesuffix(SUFFIX)) + ",updated_at=clock_timestamp() WHERE id=" + quote(row["id"]) + "::uuid;" for row in before]
    after = json.loads(sql(guarded(before, statements))); validate(after, applied=True)
    old = {row["id"]: row["bio"] for row in before}
    for row in after: require(row["bio"] == old[row["id"]].removesuffix(SUFFIX), "BIO_NOT_WRITTEN")
    write_new("after.json", after)
    receipt = dict(status="experience-store-bios-applied", profilesChanged=len(after), storesChanged=0, postsChanged=0, backup=str(BACKUP))
    write_new("receipt.json", receipt); return receipt


def rollback():
    before = json.loads((BACKUP / "before.json").read_text("utf-8")); validate(before, applied=False)
    current = read(); validate(current, applied=True)
    old = {row["id"]: row["bio"] for row in before}
    for row in current: require(row["bio"] == old[row["id"]].removesuffix(SUFFIX), "BIO_CHANGED_SINCE_APPLY")
    statements = ["UPDATE profiles SET bio=" + quote(old[row["id"]]) + ",updated_at=clock_timestamp() WHERE id=" + quote(row["id"]) + "::uuid;" for row in current]
    after = json.loads(sql(guarded(current, statements))); validate(after, applied=False)
    return dict(status="experience-store-bios-rolled-back", profilesRestored=len(after))


def main():
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument("action", nargs="?", default="preflight", choices=["preflight", "apply", "rollback"])
    action = parser.parse_args().action
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER")
    if action == "preflight":
        rows = read(); applied = all(SUFFIX not in (row["bio"] or "") for row in rows); validate(rows, applied=applied)
        print(json.dumps(dict(status="experience-store-bios-preflight", alreadyApplied=applied, profiles=len(rows), writes=0), ensure_ascii=False))
    else:
        print(json.dumps(apply() if action == "apply" else rollback(), ensure_ascii=False))


if __name__ == "__main__": main()
