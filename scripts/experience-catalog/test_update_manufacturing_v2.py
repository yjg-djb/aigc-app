"""Exercise update-manufacturing-v2.py against a disposable Postgres container (never the server).

MANUFACTURING_TEST_CONTAINER names a throwaway postgres:16 container; the schema and catalog rows come from
test_initialize_manufacturing.py, and plan v1 is loaded with the real v1 loader first.
"""
import copy
import importlib.util
import json
from pathlib import Path
import re
import unittest

HERE = Path(__file__).resolve().parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module


T = load('test_initialize_manufacturing', HERE / 'test_initialize_manufacturing.py')
M, U = T.M, load('update_manufacturing_v2', HERE / 'update-manufacturing-v2.py')
RING_03 = 'cc1447cb-0ab9-5153-98ae-269300fb2c63'


@unittest.skipUnless(T.CONTAINER, 'requires a disposable postgres container')
class UpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        T.psql('DROP DATABASE IF EXISTS manufacturing_test; CREATE DATABASE manufacturing_test;', 'postgres')
        M.sql = U.sql = T.psql
        M.DATABASE = U.DATABASE = 'manufacturing_test'

    def setUp(self):
        T.psql(T.schema()); M.apply(M.read())

    def template(self, product):
        return json.loads(T.psql("SELECT to_jsonb(t) FROM product_templates t WHERE product_id='" + product + "';"))

    def test_inspect_reads_plan_v1_without_writing(self):
        before = U.read()
        self.assertEqual(U.classify(before), 'plan-v1')
        self.assertEqual(U.read(), before)

    def test_apply_writes_plan_v2_and_only_the_changed_templates(self):
        products, profiles = T.psql("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM products p;"), U.read()['profiles']
        after = U.transition(U.read(), U.V2, 1, 2)
        self.assertEqual(U.classify(after), 'plan-v2')
        self.assertEqual(len([row for row in after['templates'] if row['version'] == 2]), len(U.CHANGED))
        self.assertEqual((T.psql("SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM products p;"), U.read()['profiles']), (products, profiles))
        ring = self.template(RING_03)
        self.assertEqual([a['options'] for a in ring['editable_attributes'] if a['key'] == 'engraving_position'], [['内侧']])
        self.assertEqual([z['max_characters'] for z in ring['manufacturing_rules']['design_zones']], [6])
        self.assertIn({'key': 'engraving_limit', 'label': '刻字上限', 'value': '最多 6 个字符'}, ring['fixed_attributes'])

    def test_revert_restores_plan_v1_exactly(self):
        before = U.read()
        U.transition(before, U.V2, 1, 2)
        after = U.transition(U.read(), U.V1, 2, 1)
        self.assertEqual((U.classify(after), after), ('plan-v1', before))
        M.revert(M.read())  # The v1 loader recognises its own rows again.

    def test_a_store_edit_is_never_overwritten(self):
        T.psql("UPDATE product_templates SET title='店铺改过的模板',version=version+1 WHERE product_id='dc4b0125-eb4a-5ae0-8c57-043ac5e978ef';")
        state = U.read()
        with self.assertRaisesRegex(ValueError, 'TEMPLATES_EDITED_OR_NOT_LOADED'): U.classify(state)
        self.assertEqual(U.read(), state)

    def test_concurrent_change_aborts_without_writing(self):
        stale = U.read()
        changed = copy.deepcopy(stale); changed['templates'][0]['title'] = 'changed'
        with self.assertRaisesRegex(RuntimeError, 'NOT_CONFIRMED'):
            U.sql(U.guarded(changed, U.update_statements(U.V2, 1, 2), 'COMMIT'))
        self.assertEqual(U.read(), stale)


class PlanTests(unittest.TestCase):
    def test_embedded_plans_are_the_committed_plans(self):
        self.assertEqual((HERE / 'manufacturing-plan.json').read_bytes().decode(), U.V1_TEXT)
        self.assertEqual((HERE / 'manufacturing-plan-v2.json').read_bytes().decode(), U.V2_TEXT)
        self.assertEqual(U.V1, M.PLAN)

    def test_only_product_templates_are_updated(self):
        statements = '\n'.join(U.update_statements(U.V2, 1, 2) + U.update_statements(U.V1, 2, 1)).lower()
        self.assertEqual(set(re.findall(r'(?:insert into|delete from|update)\s+(\w+)', statements)), {'product_templates'})
        self.assertNotIn('insert', statements); self.assertNotIn('delete', statements)


if __name__ == '__main__': unittest.main()
