"""Exercise initialize-manufacturing.py against a disposable Postgres container (never the server).

MANUFACTURING_TEST_CONTAINER names a throwaway postgres:16 container. The manufacturing tables use the exact DDL
from server/storage/postgres/schema-migrations.ts; stores and products carry only the columns the loader reads.
"""
import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import unittest

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CONTAINER = os.environ.get('MANUFACTURING_TEST_CONTAINER')
spec = importlib.util.spec_from_file_location('initialize_manufacturing', HERE/'initialize-manufacturing.py')
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
CATALOG = json.loads((HERE/'catalog-manifest.json').read_bytes())
NAMES = {item['store_id']: item['store_name'] for item in M.PLAN['profiles']}


def psql(statement, database='manufacturing_test'):
    result = subprocess.run(['docker', 'exec', '-i', CONTAINER, 'psql', '-X', '-qAt', '-U', 'postgres', '-d', database, '-v', 'ON_ERROR_STOP=1'],
        input=statement.encode(), capture_output=True, timeout=60)
    if result.returncode: raise RuntimeError('MANUFACTURING_TRANSACTION_NOT_CONFIRMED')
    return result.stdout.decode().strip()


def ddl(table):
    source = (ROOT/'server/storage/postgres/schema-migrations.ts').read_text(encoding='utf-8')
    match = re.search(r'create table if not exists ' + table + r' \(.*?\n\);', source, re.S)
    return match.group(0)


def schema():
    stores = ''.join('INSERT INTO stores VALUES(' + M.quote(s['id']) + ',' + M.quote(NAMES[s['id']]) + ",'active',NULL,'internal_test_catalog');" for s in CATALOG['stores'])
    products = ''.join('INSERT INTO products VALUES(' + ','.join(M.quote(p[k]) for k in ('id', 'store_id', 'sku', 'name', 'category')) + ",'active',true,"
        + M.quote(json.dumps({'source': 'experience-20260916-v1', 'testOnly': True, 'physicalFulfillment': False})) + ',' + str(p['base_price']) + ');' for p in CATALOG['products'])
    return ('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;'
        'CREATE TABLE stores(id uuid primary key,name text not null,status text not null,owner_id uuid,qualification_type text);'
        'CREATE TABLE products(id uuid primary key,store_id uuid not null references stores(id),sku text,name text,category text,status text,customizable boolean,metadata jsonb,base_price numeric);'
        + ddl('manufacturing_profiles') + ddl('product_templates') + stores + products)


@unittest.skipUnless(CONTAINER, 'requires a disposable postgres container')
class LoaderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        psql('DROP DATABASE IF EXISTS manufacturing_test; CREATE DATABASE manufacturing_test;', 'postgres')
        M.sql, M.DATABASE = psql, 'manufacturing_test'

    def setUp(self):
        psql(schema())

    def products(self):
        return psql("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM products p;")

    def test_inspect_is_ready_and_read_only(self):
        before = M.read()
        self.assertEqual((M.classify(before), len(before['stores']), len(before['products'])), ('ready', 3, 30))
        self.assertEqual(M.read(), before)

    def test_apply_loads_exactly_the_plan_and_nothing_else(self):
        products = self.products()
        after = M.apply(M.read())
        self.assertEqual((len(after['profiles']), len(after['templates'])), (3, 30))
        self.assertEqual(M.classify(M.read()), 'loaded')
        self.assertEqual(self.products(), products)  # Products, prices and metadata untouched.
        row = json.loads(psql("SELECT to_jsonb(t) FROM product_templates t WHERE product_id='6ebce65f-c333-5889-984c-0bbbd76dc617';"))
        self.assertEqual((row['template_key'], row['status'], row['manufacturing_rules']['required_materials'], [a['label'] for a in row['editable_attributes']]),
                         ('merchant-product:6ebce65f-c333-5889-984c-0bbbd76dc617', 'active', ['925 银'], ['刻字位置', '刻字字体']))
        with self.assertRaisesRegex(ValueError, 'MANUFACTURING_NOT_READY'): M.apply(M.read())  # Never loads twice.

    def test_concurrent_change_aborts_without_writing(self):
        stale = M.read()
        changed = copy.deepcopy(stale); changed['products'][0]['name'] = 'changed'
        with self.assertRaisesRegex(RuntimeError, 'NOT_CONFIRMED'): M.sql(M.guarded(changed, M.load_statements(), 'COMMIT'))
        self.assertEqual(M.read(), stale)

    def test_existing_or_edited_rows_are_never_overwritten(self):
        psql("INSERT INTO manufacturing_profiles(store_id,process,status) VALUES('2efaff24-4cd4-58a4-8401-06f2099347ff','[\"丝网印\"]','active');")
        with self.assertRaisesRegex(ValueError, 'EXISTING_MANUFACTURING_DATA'): M.classify(M.read())
        psql(schema()); M.apply(M.read())
        psql("UPDATE product_templates SET title='店铺改过的模板',version=version+1 WHERE product_id='dc4b0125-eb4a-5ae0-8c57-043ac5e978ef';")
        state = M.read()
        with self.assertRaisesRegex(ValueError, 'EXISTING_MANUFACTURING_DATA'): M.revert(state)
        self.assertEqual(M.read(), state)

    def test_revert_removes_only_the_loaded_rows(self):
        products = self.products(); M.apply(M.read())
        after = M.revert(M.read())
        self.assertEqual((after['profiles'], after['templates'], M.classify(M.read())), ([], [], 'ready'))
        self.assertEqual(self.products(), products)

    def test_refuses_an_owned_or_changed_catalog(self):
        psql("UPDATE stores SET owner_id='00000000-0000-4000-8000-000000000001' WHERE id='ef9c7b24-8ad4-5daf-8c13-2caa2333686a';")
        with self.assertRaisesRegex(ValueError, 'NOT_OWNERLESS_EXPERIENCE_STORE'): M.classify(M.read())
        psql(schema()); psql("UPDATE products SET customizable=false WHERE sku='IDO-EXP-SKI-03';")
        with self.assertRaisesRegex(ValueError, 'NOT_INTERNAL_TEST_PRODUCT'): M.classify(M.read())
        psql(schema()); psql("UPDATE products SET metadata=metadata-'testOnly' WHERE sku='IDO-EXP-RING-01';")
        with self.assertRaisesRegex(ValueError, 'NOT_INTERNAL_TEST_PRODUCT'): M.classify(M.read())


class PlanTests(unittest.TestCase):
    def test_embedded_plan_is_the_committed_plan(self):
        self.assertEqual((HERE/'manufacturing-plan.json').read_bytes().decode(), M.PLAN_TEXT)
        self.assertEqual(M.hashlib.sha256(M.PLAN_TEXT.encode()).hexdigest(), M.PLAN_SHA256)

    def test_plan_never_touches_products_or_prices(self):
        statements = '\n'.join(M.load_statements() + M.revert_statements()).lower()
        self.assertEqual(re.findall(r'(?:insert into|delete from|update)\s+(\w+)', statements).count('products'), 0)
        self.assertEqual(set(re.findall(r'(?:insert into|delete from|update)\s+(\w+)', statements)), {'manufacturing_profiles', 'product_templates'})


if __name__ == '__main__': unittest.main()
