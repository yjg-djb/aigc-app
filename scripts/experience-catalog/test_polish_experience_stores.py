import copy, importlib.util, json, tempfile, unittest
from pathlib import Path
spec = importlib.util.spec_from_file_location('polish', Path(__file__).with_name('polish-experience-stores.py'))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
STORE_OF = {pid: list(M.STORES)[i % 3] for i, pid in enumerate(M.PRODUCTS)}


def state(applied=False, rules_on=()):
    stores = [dict(id=sid, name=M.new_name(n) if applied else n, logo_url=M.new_logo(k) if applied else M.old_logo(k), status='active', owner_id=None,
                   qualification_type='internal_test_catalog') for sid, (_, n, k) in M.STORES.items()]
    profiles = [dict(id=p, display_name=M.new_name(n) if applied else n, avatar_url=M.new_logo(k) if applied else M.old_logo(k), account_domain='store',
                     identity_issuer=None) for p, n, k in M.STORES.values()]
    products = [dict(id=pid, store_id=STORE_OF[pid], status='active', customizable=True, rules=M.RULE if pid in rules_on else None,
                     price_version='v-' + pid, source='experience-20260916-v1', test_only=True) for pid in M.PRODUCTS]
    return dict(stores=stores, profiles=profiles, products=products)


class FakeDatabase:
    """Applies the generated statements' intent to an in-memory state and records the SQL."""
    def __init__(self, current): self.current, self.statements = current, []
    def read(self): return copy.deepcopy(self.current)
    def sql(self, text):
        self.statements.append(text)
        if 'IS DISTINCT FROM' not in text: return json.dumps(self.current)
        for line in text.splitlines():
            if line.startswith('UPDATE stores SET name='):
                sid = line.split("WHERE id='")[1][:36]; row = next(r for r in self.current['stores'] if r['id'] == sid)
                row['name'] = line.split("name='")[1].split("'")[0]; row['logo_url'] = line.split("logo_url='")[1].split("'")[0]
            elif line.startswith('UPDATE profiles SET display_name='):
                pid = line.split("WHERE id='")[1][:36]; row = next(r for r in self.current['profiles'] if r['id'] == pid)
                row['display_name'] = line.split("display_name='")[1].split("'")[0]; row['avatar_url'] = line.split("avatar_url='")[1].split("'")[0]
            elif line.startswith('UPDATE products SET'):
                pid = line.split("WHERE id='")[1][:36]; row = next(r for r in self.current['products'] if r['id'] == pid)
                row['rules'] = None if "- 'commerce_rules'" in line else M.RULE; row['price_version'] = 'new-' + pid
        return json.dumps(self.current)


class PolishTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); M.BACKUP = Path(self.tmp.name) / 'backup'
        M.images_served = lambda: True
    def tearDown(self): self.tmp.cleanup()
    def wire(self, db): M.read = db.read; M.sql = db.sql

    def test_apply_renames_replaces_logos_and_adds_only_missing_rules(self):
        db = FakeDatabase(state(rules_on=M.PRODUCTS[:4])); self.wire(db)
        receipt = M.apply()
        self.assertEqual((receipt['storesRenamed'], receipt['logosReplaced'], receipt['rulesAdded'], receipt['rulesPreserved'], receipt['postsChanged']), (3, 3, 26, 4, 0))
        names = sorted(r['name'] for r in db.current['stores']); self.assertEqual(names, sorted(['日常衣橱', '雪线户外', '微光首饰']))
        self.assertTrue(all(r['avatar_url'].endswith('.mobile-v1.jpg') for r in db.current['profiles']))
        mutation = db.statements[-1]
        self.assertIn('IS DISTINCT FROM', mutation); self.assertIn('FOR UPDATE', mutation); self.assertTrue(mutation.endswith('COMMIT;'))
        self.assertEqual(mutation.count('UPDATE products SET'), 26)
        for forbidden in ('base_price', 'creation_projects', 'orders', 'DELETE FROM', 'DROP ', 'ALTER TABLE', 'market_experience'): self.assertNotIn(forbidden, mutation)
        self.assertTrue((M.BACKUP / 'before.json').exists() and (M.BACKUP / 'receipt.json').exists())

    def test_refuses_foreign_or_already_changed_state(self):
        for change in [lambda s: s['stores'][0].update(owner_id='merchant'), lambda s: s['stores'][0].update(name='别的店'),
                       lambda s: s['profiles'][0].update(identity_issuer='https://issuer'), lambda s: s['products'][0].update(test_only=False),
                       lambda s: s['products'].pop()]:
            current = state(); change(current)
            with self.assertRaises(ValueError): M.validate(current, applied=False)
        with self.assertRaisesRegex(ValueError, 'STORE_STATE_UNEXPECTED'): M.validate(state(applied=True), applied=False)

    def test_existing_rules_are_never_overwritten(self):
        current = state(rules_on=M.PRODUCTS); current['products'][0]['rules'] = {'version': 1, 'mode': 'fixed', 'fee_minor': 900, 'scope': '刻字'}
        db = FakeDatabase(current); self.wire(db)
        self.assertEqual(M.apply()['rulesAdded'], 0); self.assertNotIn('UPDATE products SET', db.statements[-1])
        self.assertEqual(db.current['products'][0]['rules']['fee_minor'], 900)

    def test_rollback_restores_names_logos_and_removes_only_added_rules(self):
        db = FakeDatabase(state(rules_on=M.PRODUCTS[:4])); self.wire(db); M.apply()
        result = M.rollback()
        self.assertEqual(result['rulesRemoved'], 26); M.validate(db.current, applied=False)
        self.assertEqual(sum(r['rules'] is not None for r in db.current['products']), 4)

    def test_backup_directory_is_never_reused(self):
        db = FakeDatabase(state()); self.wire(db); M.apply()
        db.current = state()
        with self.assertRaises(FileExistsError): M.apply()


if __name__ == '__main__': unittest.main()
