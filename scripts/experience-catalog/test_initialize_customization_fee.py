import copy, importlib.util, unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location('fee',Path(__file__).with_name('initialize-customization-fee.py'))
M=importlib.util.module_from_spec(spec);spec.loader.exec_module(M)
def rows():
    return [dict(id=id,**identity,base_price='129.00',currency='CNY',shipping_fee='0.00',price_version='old',price_updated_at='old',updated_at='old',status='active',customizable=True,customization_schema={'printable_regions':['front']},metadata={'source':'experience-20260916-v1','testOnly':True,'physicalFulfillment':False},current_review_version_id=None,approved_review_version_id=None,owner_id=None,qualification_type='internal_test_catalog') for id,identity in M.EXPECTED.items()]
class RulesTests(unittest.TestCase):
    def test_scoped_explicit_default_preserves_prices_and_schema(self):
        before=rows();M.validate(before);after=copy.deepcopy(before)
        for row in after: row.update(customization_schema={**row['customization_schema'],'commerce_rules':M.RULE},price_version='new',price_updated_at='new',updated_at='new')
        M.verify_after(before,after)
        self.assertEqual(M.missing(after),[])
        after[0]['base_price']='0.00'
        with self.assertRaisesRegex(ValueError,'VERIFICATION'):M.verify_after(before,after)
    def test_never_overwrites_existing_fixed_disabled_or_unknown_rule(self):
        before=rows()
        for row in before:row['customization_schema']['commerce_rules']={'version':2,'fee_minor':550}
        M.validate(before);self.assertEqual(M.missing(before),[])
        self.assertNotIn('UPDATE products',M.mutation(before))
        after=copy.deepcopy(before);after[0]['customization_schema']['commerce_rules']=M.RULE
        with self.assertRaisesRegex(ValueError,'CONFIGURED_RULE_CHANGED'):M.verify_after(before,after)
    def test_wrong_scope_and_merchant_review_are_refused(self):
        for key,value in [('store_id','foreign'),('sku','OTHER'),('metadata',{}),('owner_id','merchant'),('current_review_version_id','review'),('approved_review_version_id','review'),('status','draft')]:
            before=rows();before[0][key]=value
            with self.assertRaises(ValueError):M.validate(before)
    def test_transaction_compares_locked_snapshot_and_updates_only_missing_rules(self):
        before=rows();before[0]['customization_schema']['commerce_rules']=M.RULE
        sql=M.mutation(before)
        self.assertEqual(sql.count('UPDATE products SET'),29)
        self.assertIn('FOR UPDATE OF p FOR SHARE OF s',sql);self.assertIn('IS DISTINCT FROM',sql)
        self.assertIn('gen_random_uuid()',sql);self.assertTrue(sql.endswith('COMMIT;'))
        for forbidden in ('UPDATE orders','UPDATE product_variants','DELETE FROM','DROP ','ALTER TABLE','UPDATE stores'): self.assertNotIn(forbidden,sql)
if __name__=='__main__':unittest.main()
