"""2026-10-27 experience-store polish on the staging catalog (user-approved review items 1.3, 3.1, 4.4).

preflight (default, read-only) | apply | rollback. One guarded transaction each; before/after evidence in a
root-only backup directory. Changes only, for the three internal test stores and their 30 test products:
  - the missing zero-fee commerce_rules (same rule as initialize-customization-fee.py), so confirmed works price;
  - store names and their public presentation profiles drop the " · 体验店" suffix;
  - store logos / presentation avatars use the existing 960 px .mobile-v1.jpg derivative instead of the ~1.6 MB PNG.
No orders, payment, stock, base price, review, post body, merchant grant, service restart or mobile build.
Usage on the staging host: sudo -n python3 -I -B polish-experience-stores.py [preflight|apply|rollback]
"""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess
import urllib.request

DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
CONTAINER = "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db"
BACKUP = Path("/var/backups/ido-experience-store-polish-20261027-v1")
ORIGIN = "https://staging.fcztcx.com"
STATIC = "/mobile-candidate/static/experience-catalog-v1/"
RULE = {"version": 1, "mode": "included", "fee_minor": 0, "scope": "商品支持范围内的基础定制，附加费为 0 元"}
SUFFIX = " · 体验店"
# store id -> (presentation profile id, current name, image key)
STORES = {
    "2efaff24-4cd4-58a4-8401-06f2099347ff": ("85f7fe11-32ac-5bf8-a6fc-4a008caf2e2f", "日常衣橱 · 体验店", "tshirt-01"),
    "2ac59846-e789-51cd-bbae-6a472829aacf": ("7c7490bc-9900-5516-84f1-2d7357fb7e87", "雪线户外 · 体验店", "ski-01"),
    "ef9c7b24-8ad4-5daf-8c13-2caa2333686a": ("63001b40-6906-5f46-9290-b9ac62e2a73e", "微光首饰 · 体验店", "ring-01"),
}
# The same 30 authorized internal test products as initialize-customization-fee.py EXPECTED.
PRODUCTS = [
    "0670a832-c1e3-5c2e-a3a6-711f54e48bd1",
    "18633227-409c-5bef-aaa2-c82552262e8e",
    "1b672130-e8cf-5339-8ad0-ae7ec6ec4cb1",
    "2a7ee49c-469e-5aa0-b5ad-697e20c90774",
    "2b8abc9a-6f54-5493-859c-981f78430ba9",
    "35fb9d24-7fc4-506b-8bf9-458f38064a20",
    "38753713-b477-5647-ad61-f806d13df910",
    "396e3769-5fda-5ff6-8420-8dc2e1212892",
    "3f6a2e1e-7b3b-5aba-8c7b-62a17bd1428d",
    "4316bdc7-09e6-598d-bbe2-7cb47ba61d86",
    "43717ac2-f762-5bae-8380-4e018539371b",
    "494945d5-b4b3-5709-8522-4ff017450eb2",
    "4a61e9ee-f058-5c64-a1fd-0c4a48f587a4",
    "51de1f7c-15a6-564d-9cdb-8bef6bde5faa",
    "6ebce65f-c333-5889-984c-0bbbd76dc617",
    "76f22af5-c732-506b-9eac-0f342b38672b",
    "7cbe778a-ce8a-5baa-b60b-a06e5683cce3",
    "7e00767e-5794-5ed7-9906-4db2a8f01fcf",
    "827324f9-1b9d-5407-9e3d-7cc8db1c3ebe",
    "9ab908bb-0c7e-55ab-9af0-082e4239f9af",
    "aac4cda5-0041-5cdf-8f3e-6fbc71a63026",
    "abcc4b32-1e8c-5529-a913-3d524ef30fb7",
    "bfaaa3f6-d444-579d-9644-6b40c09c3bd1",
    "c566dc34-4a56-5939-94e8-4e206727869f",
    "cc1447cb-0ab9-5153-98ae-269300fb2c63",
    "dc4b0125-eb4a-5ae0-8c57-043ac5e978ef",
    "dd108ddf-4c32-538e-a7ae-739af57d67a2",
    "e94f4cb9-b800-55a1-905f-a6e312c46e90",
    "ee8cc234-7e19-5ccb-a1b2-78fd40e08dcd",
    "ffa56306-6708-5dab-88c4-93800e359574",
]


def require(ok, code):
    if not ok: raise ValueError(code)


def quote(value): return "'" + value.replace("'", "''") + "'"
def ids(values): return ",".join(quote(v) + "::uuid" for v in values)
def old_logo(key): return STATIC + key + ".png"
def new_logo(key): return STATIC + key + ".mobile-v1.jpg"
def new_name(name): return name.removesuffix(SUFFIX)


def snapshot(lock=False):
    suffix = " FOR UPDATE" if lock else ""
    return ("SELECT jsonb_build_object("
        "'stores',(SELECT jsonb_agg(to_jsonb(s) ORDER BY s.id) FROM (SELECT id::text,name,logo_url,status,owner_id::text,qualification_type FROM stores WHERE id IN (" + ids(STORES) + ") ORDER BY id" + suffix + ") s),"
        "'profiles',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM (SELECT id::text,display_name,avatar_url,account_domain,identity_issuer FROM profiles WHERE id IN (" + ids(v[0] for v in STORES.values()) + ") ORDER BY id" + suffix + ") p),"
        "'products',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM (SELECT id::text,store_id::text,status,customizable,customization_schema->'commerce_rules' AS rules,price_version::text,metadata->>'source' AS source,(metadata->>'testOnly')::boolean AS test_only FROM products WHERE id IN (" + ids(PRODUCTS) + ") ORDER BY id" + suffix + ") p))")


def validate(state, applied):
    stores, profiles, products = state.get("stores") or [], state.get("profiles") or [], state.get("products") or []
    require(len(stores) == 3 and len(profiles) == 3 and len(products) == 30, "EXPERIENCE_SCOPE_CHANGED")
    for row in stores:
        profile_id, name, key = STORES[row["id"]]
        require(row["owner_id"] is None and row["status"] == "active" and row["qualification_type"] == "internal_test_catalog", "NOT_INTERNAL_TEST_STORE")
        require((row["name"], row["logo_url"]) == ((new_name(name), new_logo(key)) if applied else (name, old_logo(key))), "STORE_STATE_UNEXPECTED")
    for row in profiles:
        name, key = next((n, k) for p, n, k in STORES.values() if p == row["id"])
        require(row["account_domain"] == "store" and row["identity_issuer"] is None, "NOT_STORE_PRESENTATION_PROFILE")
        require((row["display_name"], row["avatar_url"]) == ((new_name(name), new_logo(key)) if applied else (name, old_logo(key))), "PROFILE_STATE_UNEXPECTED")
    for row in products:
        require(row["store_id"] in STORES and row["source"] == "experience-20260916-v1" and row["test_only"] is True, "NOT_INTERNAL_TEST_PRODUCT")
        require(row["rules"] is None or isinstance(row["rules"], dict), "RULES_SHAPE_UNEXPECTED")


def sql(statement):
    result = subprocess.run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "exec", "-i", CONTAINER,
        "psql", "-X", "-qAt", "--no-password", "-U", "postgres", "-d", DATABASE, "-v", "ON_ERROR_STOP=1"],
        input=statement.encode(), capture_output=True, timeout=35, env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"})
    if result.returncode: raise RuntimeError("EXPERIENCE_TRANSACTION_NOT_CONFIRMED")
    return result.stdout.decode().strip()


def read(): return json.loads(sql("BEGIN READ ONLY; SET LOCAL statement_timeout='10s'; " + snapshot() + "; ROLLBACK;"))


def guarded(before, statements):
    return "\n".join(["BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='20s';",
        "DO $guard$ BEGIN IF current_database()<>" + quote(DATABASE) + " THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF; IF (" + snapshot(True)
        + ") IS DISTINCT FROM " + quote(json.dumps(before, ensure_ascii=False)) + "::jsonb THEN RAISE EXCEPTION 'EXPERIENCE_STATE_CHANGED'; END IF; END $guard$;",
        *statements, snapshot() + ";", "COMMIT;"])


def missing(state): return [row["id"] for row in state["products"] if row["rules"] is None]


def images_served():
    for _, _, key in STORES.values():
        request = urllib.request.Request(ORIGIN + new_logo(key), method="GET")
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read()
            require(response.status == 200 and response.headers.get("Content-Type") == "image/jpeg" and 10_000 < len(body) < 200_000, "LOGO_IMAGE_NOT_SERVED")
    return True


def write_new(name, value):
    with os.fdopen(os.open(BACKUP / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), "w", encoding="utf-8") as out:
        out.write(json.dumps(value, ensure_ascii=False, indent=2) + "\n"); out.flush(); os.fsync(out.fileno())


def apply():
    before = read(); validate(before, applied=False); images_served(); gaps = missing(before)
    require(BACKUP.parent.resolve() == BACKUP.parent, "BACKUP_PARENT_CHANGED")
    BACKUP.mkdir(mode=0o700); write_new("before.json", before)
    statements = []
    for store_id, (profile_id, name, key) in STORES.items():
        statements.append("UPDATE stores SET name=" + quote(new_name(name)) + ",logo_url=" + quote(new_logo(key)) + ",updated_at=clock_timestamp() WHERE id=" + quote(store_id) + "::uuid;")
        statements.append("UPDATE profiles SET display_name=" + quote(new_name(name)) + ",avatar_url=" + quote(new_logo(key)) + ",updated_at=clock_timestamp() WHERE id=" + quote(profile_id) + "::uuid;")
    for product_id in gaps:
        statements.append("UPDATE products SET customization_schema=customization_schema || jsonb_build_object('commerce_rules'," + quote(json.dumps(RULE, ensure_ascii=False))
            + "::jsonb),price_version=gen_random_uuid(),price_updated_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=" + quote(product_id) + "::uuid;")
    after = json.loads(sql(guarded(before, statements))); validate(after, applied=True)
    old = {row["id"]: row for row in before["products"]}
    for row in after["products"]:
        if row["id"] in gaps: require(row["rules"] == RULE and row["price_version"] != old[row["id"]]["price_version"], "RULE_NOT_WRITTEN")
        else: require(row == old[row["id"]], "CONFIGURED_RULE_CHANGED")
    write_new("after.json", after)
    receipt = dict(status="experience-store-polish-applied", storesRenamed=3, logosReplaced=3, rulesAdded=len(gaps), rulesPreserved=30 - len(gaps),
                   basePricesChanged=0, postsChanged=0, paymentCalls=0, backup=str(BACKUP))
    write_new("receipt.json", receipt); return receipt


def rollback():
    before = json.loads((BACKUP / "before.json").read_text("utf-8")); validate(before, applied=False)
    current = read(); validate(current, applied=True); gaps = missing(before)
    statements = []
    for store_id, (profile_id, name, key) in STORES.items():
        statements.append("UPDATE stores SET name=" + quote(name) + ",logo_url=" + quote(old_logo(key)) + ",updated_at=clock_timestamp() WHERE id=" + quote(store_id) + "::uuid;")
        statements.append("UPDATE profiles SET display_name=" + quote(name) + ",avatar_url=" + quote(old_logo(key)) + ",updated_at=clock_timestamp() WHERE id=" + quote(profile_id) + "::uuid;")
    for product_id in gaps:  # Only rules this tool added, and only while they are still exactly that rule.
        require(next(r for r in current["products"] if r["id"] == product_id)["rules"] == RULE, "ADDED_RULE_CHANGED")
        statements.append("UPDATE products SET customization_schema=customization_schema - 'commerce_rules',price_version=gen_random_uuid(),price_updated_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=" + quote(product_id) + "::uuid;")
    after = json.loads(sql(guarded(current, statements))); validate(after, applied=False)
    return dict(status="experience-store-polish-rolled-back", storesRestored=3, rulesRemoved=len(gaps))


def main():
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument("action", nargs="?", default="preflight", choices=["preflight", "apply", "rollback"])
    action = parser.parse_args().action
    require(os.geteuid() == 0 and socket.gethostname().split(".")[0] == "ido-staging-app-01", "WRONG_HOST_OR_USER")
    require(PRODUCTS is not None and len(PRODUCTS) == 30, "PRODUCTS_NOT_EMBEDDED")
    if action == "preflight":
        state = read(); applied = state["stores"] and state["stores"][0]["name"] == new_name(STORES[state["stores"][0]["id"]][1])
        validate(state, applied=bool(applied))
        print(json.dumps(dict(status="experience-store-polish-preflight", alreadyApplied=bool(applied), missingRules=len(missing(state)),
                              logoImagesServed=images_served(), writes=0), ensure_ascii=False))
    else:
        print(json.dumps(apply() if action == "apply" else rollback(), ensure_ascii=False))


if __name__ == "__main__": main()
