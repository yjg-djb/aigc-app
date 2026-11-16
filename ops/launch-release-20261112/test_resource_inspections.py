"""Bounded batch reads preserve exact identity and before/after guards."""
import copy,json,types,unittest
from unittest.mock import Mock
import old_runtime_resources as R


class InspectionTests(unittest.TestCase):
    def setUp(self):
        self.r=object.__new__(R.OldRuntimeResources)
        self.r.template={'compose':{'services':{k:{'image':'sha256:'+c*64} for k,c in [('app-db','a'),('identity-db','b')]}},'volumes':{}}
        self.r.guard=Mock();self.r.D=types.SimpleNamespace(RUNTIME=types.SimpleNamespace(decode=lambda raw,limit:json.loads(raw)))
        self.rows=[{'Id':'a'*64},{'Id':'b'*64}]
        self.r.command=Mock(side_effect=lambda args:json.dumps(self.rows).encode())
    def test_reordered_rows_are_bound_to_exact_ids(self):
        self.rows.reverse();ids=['a'*64,'b'*64]
        self.assertEqual(list(self.r.inspect_many('container',ids)),list(reversed(ids)))
        self.r.command.assert_called_once_with(['container','inspect',*ids]);self.assertEqual(self.r.guard.call_count,2)
    def test_missing_extra_duplicate_and_replaced_responses_refuse(self):
        for rows in (self.rows[:1],self.rows+[{'Id':'c'*64}],[self.rows[0]]*2,[self.rows[0],{'Id':'c'*64}]):
            with self.subTest(rows=rows):
                self.r.command.return_value=None;self.rows=rows
                with self.assertRaisesRegex(ValueError,'RESOURCE_INSPECT_(SCHEMA|SET)'):
                    self.r.inspect_many('container',['a'*64,'b'*64])
    def test_empty_duplicate_option_overlarge_and_malformed_requests_refuse_before_io(self):
        for ids in ([],['a','a'],['--format'],['a b'],['a']*7,['a',None],['a/b']):
            with self.subTest(ids=ids):
                with self.assertRaisesRegex(ValueError,'RESOURCE_INSPECT_IDS'):self.r.inspect_many('container',ids)
        self.r.command.assert_not_called()
    def test_volume_names_are_required_instead_of_id(self):
        self.rows=[{'Name':'volume-a'},{'Name':'volume-b'}]
        self.assertEqual(set(self.r.inspect_many('volume',['volume-a','volume-b'])),{'volume-a','volume-b'})
        self.rows=[{'Id':'volume-a'},{'Id':'volume-b'}]
        with self.assertRaisesRegex(ValueError,'RESOURCE_INSPECT_SCHEMA'):self.r.inspect_many('volume',['volume-a','volume-b'])
    def test_arbitrary_image_and_mutation_refuse(self):
        for args in (['image','inspect','sha256:'+'c'*64],['volume','rm','a'],['container','stop','a']):
            with self.subTest(args=args):
                with self.assertRaisesRegex(ValueError,'RESOURCE_COMMAND_SCOPE'):self.r.call(args)
        self.r.command.assert_not_called()
    def test_known_image_pair_is_allowed_and_verified(self):
        ids=['sha256:'+c*64 for c in ('a','b')];self.rows=[{'Id':i} for i in ids]
        self.assertEqual(set(self.r.inspect_many('image',ids)),set(ids))
    def test_post_command_guard_failure_is_not_hidden(self):
        self.r.guard.side_effect=[None,ValueError('SOURCE_CHANGED')]
        with self.assertRaisesRegex(ValueError,'SOURCE_CHANGED'):self.r.inspect_many('container',['a'*64,'b'*64])
    def test_changed_volume_metadata_reaches_original_validator(self):
        self.r.template['volumes']={'app-db':{'name':'volume-a'},'identity-db':{'name':'volume-b'}}
        self.rows=[{'Name':n,'CreatedAt':'today'} for n in ('volume-a','volume-b')]
        self.r.D.verify_volume=Mock(side_effect=ValueError('VOLUME_CHANGED'))
        with self.assertRaisesRegex(ValueError,'VOLUME_CHANGED'):self.r.volume_projection()
    def test_successor_only_allows_selected_database_images(self):
        pins={'manifest':'c'*64,'template':'d'*64}
        self.r.inputs=types.SimpleNamespace()
        self.r.journal=types.SimpleNamespace(plan={'toManifestSha256':pins['manifest'],'toTemplateSha256':pins['template'],'executionId':'e','authoritySha256':'a'})
        template=copy.deepcopy(self.r.template)
        for spec in template['compose']['services'].values():spec['image']='sha256:'+'f'*64
        successor=types.SimpleNamespace(pins=pins,recheck=Mock(),modules={'linux-docker':types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:template))})
        self.rows=[{'Id':'sha256:'+'f'*64}]
        self.r.inspect_many('image',['sha256:'+'f'*64],successor=successor)
        with self.assertRaisesRegex(ValueError,'RESOURCE_COMMAND_SCOPE'):
            self.r.inspect_many('image',['sha256:'+'a'*64],successor=successor)
        with self.assertRaisesRegex(ValueError,'RESOURCE_IMAGE_SUCCESSOR_COMMAND'):
            self.r.inspect_many('container',['a'*64],successor=successor)


if __name__=='__main__':unittest.main(verbosity=2)
