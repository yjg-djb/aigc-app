"""Initialize missing fee rules on the 30 authorized staging experience products.
Default read-only. --apply makes a guarded transaction with before/after evidence.
No orders, payment, stock, merchant grants, service restart or mobile build.
"""
import argparse
import json
import os
from pathlib import Path
import socket
import subprocess

DATABASE = "ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867"
CONTAINER = "ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db"
BACKUP = Path("/var/backups/ido-zero-customization-20261008-v1")
RULE = {"version": 1, "mode": "included", "fee_minor": 0, "scope": "商品支持范围内的基础定制，附加费为 0 元"}
EXPECTED = {'dc4b0125-eb4a-5ae0-8c57-043ac5e978ef': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-TSHIRT-01'}, '7cbe778a-ce8a-5baa-b60b-a06e5683cce3': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-TSHIRT-02'}, '38753713-b477-5647-ad61-f806d13df910': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-TSHIRT-03'}, 'bfaaa3f6-d444-579d-9644-6b40c09c3bd1': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-TSHIRT-04'}, '2b8abc9a-6f54-5493-859c-981f78430ba9': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-TSHIRT-05'}, '2a7ee49c-469e-5aa0-b5ad-697e20c90774': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-PANTS-01'}, 'dd108ddf-4c32-538e-a7ae-739af57d67a2': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-PANTS-02'}, '396e3769-5fda-5ff6-8420-8dc2e1212892': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-PANTS-03'}, '494945d5-b4b3-5709-8522-4ff017450eb2': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-PANTS-04'}, '1b672130-e8cf-5339-8ad0-ae7ec6ec4cb1': {'store_id': '2efaff24-4cd4-58a4-8401-06f2099347ff', 'sku': 'IDO-EXP-PANTS-05'}, '7e00767e-5794-5ed7-9906-4db2a8f01fcf': {'store_id': '2ac59846-e789-51cd-bbae-6a472829aacf', 'sku': 'IDO-EXP-SKI-01'}, '18633227-409c-5bef-aaa2-c82552262e8e': {'store_id': '2ac59846-e789-51cd-bbae-6a472829aacf', 'sku': 'IDO-EXP-SKI-02'}, '4316bdc7-09e6-598d-bbe2-7cb47ba61d86': {'store_id': '2ac59846-e789-51cd-bbae-6a472829aacf', 'sku': 'IDO-EXP-SKI-03'}, 'ffa56306-6708-5dab-88c4-93800e359574': {'store_id': '2ac59846-e789-51cd-bbae-6a472829aacf', 'sku': 'IDO-EXP-SKI-04'}, 'aac4cda5-0041-5cdf-8f3e-6fbc71a63026': {'store_id': '2ac59846-e789-51cd-bbae-6a472829aacf', 'sku': 'IDO-EXP-SKI-05'}, '6ebce65f-c333-5889-984c-0bbbd76dc617': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-RING-01'}, '3f6a2e1e-7b3b-5aba-8c7b-62a17bd1428d': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-RING-02'}, 'cc1447cb-0ab9-5153-98ae-269300fb2c63': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-RING-03'}, '4a61e9ee-f058-5c64-a1fd-0c4a48f587a4': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-RING-04'}, 'e94f4cb9-b800-55a1-905f-a6e312c46e90': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-RING-05'}, 'ee8cc234-7e19-5ccb-a1b2-78fd40e08dcd': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-NECKLACE-01'}, '827324f9-1b9d-5407-9e3d-7cc8db1c3ebe': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-NECKLACE-02'}, '9ab908bb-0c7e-55ab-9af0-082e4239f9af': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-NECKLACE-03'}, 'abcc4b32-1e8c-5529-a913-3d524ef30fb7': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-NECKLACE-04'}, '51de1f7c-15a6-564d-9cdb-8bef6bde5faa': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-NECKLACE-05'}, '76f22af5-c732-506b-9eac-0f342b38672b': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-BRACELET-01'}, '43717ac2-f762-5bae-8380-4e018539371b': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-BRACELET-02'}, '35fb9d24-7fc4-506b-8bf9-458f38064a20': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-BRACELET-03'}, '0670a832-c1e3-5c2e-a3a6-711f54e48bd1': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-BRACELET-04'}, 'c566dc34-4a56-5939-94e8-4e206727869f': {'store_id': 'ef9c7b24-8ad4-5daf-8c13-2caa2333686a', 'sku': 'IDO-EXP-BRACELET-05'}}


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def snapshot(lock=False):
    return ("SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM (SELECT p.id::text,p.store_id::text,p.sku,p.base_price::text,p.currency,p.shipping_fee::text,"
        "p.price_version::text,p.price_updated_at::text,p.status,p.customizable,p.customization_schema,p.metadata,p.updated_at::text,"
        "p.current_review_version_id::text,p.approved_review_version_id::text,s.owner_id::text,s.qualification_type "
        "FROM products p JOIN stores s ON s.id=p.store_id WHERE p.id IN (" + ",".join(quote(i) for i in EXPECTED) + ") ORDER BY p.id "
        + ("FOR UPDATE OF p FOR SHARE OF s" if lock else "") + ") p")


def validate(rows):
    if not isinstance(rows, list) or len(rows) != 30 or {row["id"] for row in rows} != set(EXPECTED):
        raise ValueError("CATALOG_SCOPE_CHANGED")
    for row in rows:
        if any(row[k] != value for k, value in EXPECTED[row["id"]].items()): raise ValueError("PRODUCT_IDENTITY_CHANGED")
        if (row["metadata"].get("source") != "experience-20260916-v1" or row["metadata"].get("testOnly") is not True
            or row["metadata"].get("physicalFulfillment") is not False or row["qualification_type"] != "internal_test_catalog"
            or row["currency"] != "CNY" or not isinstance(row["customization_schema"], dict)):
            raise ValueError("NOT_INTERNAL_TEST_CATALOG")
        # A store-owned/reviewed product must go through merchant editing and platform review.
        if "commerce_rules" not in row["customization_schema"] and (row["owner_id"] is not None
            or row["current_review_version_id"] is not None or row["approved_review_version_id"] is not None
            or row["status"] != "active" or row["customizable"] is not True):
            raise ValueError("MERCHANT_REVIEW_REQUIRED")


def missing(rows):
    return [row for row in rows if "commerce_rules" not in row["customization_schema"]]


def sql(statement):
    result = subprocess.run(["/usr/bin/docker", "--host", "unix:///var/run/docker.sock", "exec", "-i", CONTAINER,
        "psql", "-X", "-qAt", "--no-password", "-U", "postgres", "-d", DATABASE, "-v", "ON_ERROR_STOP=1"],
        input=statement.encode(), capture_output=True, timeout=35,
        env={"PATH":"/usr/sbin:/usr/bin:/sbin:/bin","LANG":"C.UTF-8","LC_ALL":"C.UTF-8"})
    if result.returncode: raise RuntimeError("CATALOG_TRANSACTION_NOT_CONFIRMED")
    return result.stdout.decode().strip()


def write_new(name, value):
    with os.fdopen(os.open(BACKUP/name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600), "w", encoding="utf-8") as out:
        out.write(json.dumps(value, ensure_ascii=False, indent=2)+"\n"); out.flush(); os.fsync(out.fileno())


def mutation(before):
    statements = ["BEGIN; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='20s';",
        "DO $guard$ BEGIN IF current_database()<>"+quote(DATABASE)+" THEN RAISE EXCEPTION 'WRONG_DATABASE'; END IF; IF ("+snapshot(True)+") IS DISTINCT FROM "+quote(json.dumps(before))+"::jsonb THEN RAISE EXCEPTION 'CATALOG_CONCURRENT_CHANGE'; END IF; END $guard$;"]
    for row in missing(before):
        statements.append("UPDATE products SET customization_schema=customization_schema || jsonb_build_object('commerce_rules',"+quote(json.dumps(RULE))+"::jsonb),"
            "price_version=gen_random_uuid(),price_updated_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id="+quote(row['id'])+"::uuid;")
    return "\n".join(statements+[snapshot()+";", "COMMIT;"])


def verify_after(before, after):
    validate(after)
    old = {row['id']: row for row in before}
    for row in after:
        previous = old[row['id']]
        if previous not in missing(before):
            if previous != row: raise ValueError("CONFIGURED_RULE_CHANGED")
            continue
        expected = {**previous, 'customization_schema': {**previous['customization_schema'], 'commerce_rules': RULE}}
        for key in ('price_version', 'price_updated_at', 'updated_at'): expected[key] = row[key]
        if expected != row or row['price_version'] == previous['price_version']: raise ValueError("CATALOG_VERIFICATION_FAILED")


def main():
    parser = argparse.ArgumentParser(description=__doc__); parser.add_argument('--apply', action='store_true'); args=parser.parse_args()
    if os.geteuid() != 0 or socket.gethostname().split('.')[0] != 'ido-staging-app-01': raise ValueError('WRONG_HOST_OR_USER')
    before=json.loads(sql("BEGIN READ ONLY; SET LOCAL statement_timeout='10s'; "+snapshot()+"; ROLLBACK;")); validate(before)
    count=len(missing(before))
    print(json.dumps(dict(status='zero-fee-inspected', testProducts=30, missingRules=count, configuredRulesPreserved=30-count)))
    if not args.apply or count == 0: return
    if BACKUP.parent.resolve() != BACKUP.parent: raise ValueError('BACKUP_PARENT_CHANGED')
    BACKUP.mkdir(mode=0o700); write_new('before.json', before)
    after=json.loads(sql(mutation(before))); verify_after(before, after); write_new('after.json', after)
    write_new('receipt.json', dict(status='zero-fee-initialized', changedProducts=count, basePricesChanged=0, paymentCalls=0))
    print(json.dumps(dict(status='zero-fee-initialized', changedProducts=count, backup=str(BACKUP), basePricesChanged=0, paymentCalls=0)))


if __name__ == '__main__': main()
