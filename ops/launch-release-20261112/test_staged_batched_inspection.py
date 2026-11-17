import importlib.util,json,types,unittest
from pathlib import Path
from unittest.mock import Mock

spec=importlib.util.spec_from_file_location('batch_owner',Path(__file__).with_name('staged-owner.py'))
O=importlib.util.module_from_spec(spec);spec.loader.exec_module(O)

class BatchInspectionTests(unittest.TestCase):
 def owner(self,rows):
  o=O.DbOnlyOwner.__new__(O.DbOnlyOwner)
  def decode(raw,limit):
   if len(raw)>limit:raise ValueError('size')
   return json.loads(raw)
  o.D=types.SimpleNamespace(LIMIT=4096,RUNTIME=types.SimpleNamespace(decode=decode),verify_image=Mock(side_effect=lambda row,pin:row),verify_network=Mock(),verify_volume=Mock())
  o.command=Mock(return_value=json.dumps(rows).encode());return o
 def test_two_images_one_guarded_read_exact_members_not_order(self):
  o=self.owner([{'Id':'b'},{'Id':'a'}]);self.assertEqual(set(o.inspect_many('image',['a','b'])),{'a','b'})
  o.command.assert_called_once_with(['image','inspect','a','b'])
 def test_duplicate_missing_foreign_and_partial_results_rejected(self):
  for rows in ([{'Id':'a'}],[{'Id':'a'},{'Id':'a'}],[{'Id':'a'},{'Id':'c'}],[{'Id':'a'},{}],{},[{'Id':'a'},{'Id':'b'},{'Id':'c'}]):
   with self.subTest(rows=rows),self.assertRaises(ValueError):self.owner(rows).inspect_many('container',['a','b'])
 def test_invalid_scope_rejected_before_command(self):
  for kind,ids in (('exec',['a']),('volume',['a','a']),('image',['--help']),('image',['a']*7),('volume',[None])):
   o=self.owner([])
   with self.subTest(kind=kind,ids=ids),self.assertRaises(ValueError):o.inspect_many(kind,ids)
   o.command.assert_not_called()
 def test_empty_resources_do_not_dispatch(self):
  o=self.owner([]);self.assertEqual(o.inspect_many('network',[]),{});o.command.assert_not_called()
 def test_volume_uses_exact_name(self):
  o=self.owner([{'Name':'vol-b'},{'Name':'vol-a'}]);self.assertEqual(set(o.inspect_many('volume',['vol-a','vol-b'])),{'vol-a','vol-b'})
 def test_command_refusal_and_invalid_json_propagate(self):
  o=self.owner([]);o.command.side_effect=PermissionError('refused')
  with self.assertRaises(PermissionError):o.inspect_many('image',['a'])
  o.command.side_effect=None;o.command.return_value=b'bad'
  with self.assertRaises(ValueError):o.inspect_many('image',['a'])
  o.command.return_value=b' '*4097
  with self.assertRaises(ValueError):o.inspect_many('image',['a'])
 def test_no_cache_between_calls(self):
  o=self.owner([]);o.command.side_effect=[b'[{"Id":"a","changed":false}]',b'[{"Id":"a","changed":true}]']
  self.assertFalse(o.inspect_many('image',['a'])['a']['changed']);self.assertTrue(o.inspect_many('image',['a'])['a']['changed']);self.assertEqual(o.command.call_count,2)
 def test_shared_image_still_verified_for_each_role(self):
  o=self.owner([{'Id':'shared'}]);o.plan={'compose':{'services':{'app-db':{'image':'shared'},'identity-db':{'image':'shared'}}}}
  self.assertEqual(set(o.images(O.ROLES)),set(O.ROLES));o.command.assert_called_once();self.assertEqual(o.D.verify_image.call_count,2)
 def test_each_absent_name_checked_even_late_in_listing(self):
  for kind,key in (('network','Name'),('container','Names')):
   o=self.owner([]);o.command.return_value=(json.dumps({key:'unrelated'})+'\n'+json.dumps({key:'second'})).encode()
   with self.assertRaises(ValueError):o.absent_many(kind,['first','second'])
 def test_absence_output_bound(self):
  o=self.owner([]);o.command.return_value=b' '*4097
  with self.assertRaises(ValueError):o.absent_many('network',['a'])
 def resource_owner(self,foreign=False):
  o=self.owner([]);s={'resources':{'network':{'app-data':'n-a','identity-data':'n-b'},'container':{'app-db':'c-a','identity-db':'c-b'},'volume':{'app-db':'v-a','identity-db':'v-b'}}}
  o.journal=types.SimpleNamespace(snapshot=s)
  o.plan={'compose':{'services':{'app-db':{'container_name':'app'},'identity-db':{'container_name':'identity'}}},'networks':{'app-data':{},'identity-data':{}},'volumes':{'app-db':{},'identity-db':{}}}
  def command(args):
   if args[:2]==['network','inspect']:return b'[{"Id":"n-b"},{"Id":"n-a"}]'
   if args[:2]==['volume','inspect']:return b'[{"Name":"v-b"},{"Name":"v-a"}]'
   return (('foreign' if foreign else 'c-a') if args[-1]=='volume=v-a' else 'c-b').encode()
  o.command.side_effect=command;o.D.bounded_command=Mock(side_effect=lambda args,timeout:command(args))
  o.guard=Mock();o.external_guard=Mock();o._cancelled=lambda:False;o.startup_deadline=None
  o.phase=types.SimpleNamespace(value={'phase':'db-ready'});return o
 def test_resources_keep_per_volume_peer_and_network_validation(self):
  o=self.resource_owner();networks,volumes=o.resources()
  self.assertEqual(set(networks),{'app-data','identity-data'});self.assertEqual(set(volumes),set(O.ROLES))
  self.assertEqual(o.D.verify_network.call_count,2);self.assertEqual(o.D.verify_volume.call_count,2)
  self.assertEqual(o.D.bounded_command.call_count,4);self.assertEqual(o.external_guard.call_count,2)
  o.command.assert_not_called() # Fixed read group; every mutation still uses command().
 def test_foreign_volume_owner_still_rejected(self):
  with self.assertRaises(ValueError):self.resource_owner(True).resources()
 def test_resource_read_post_authorization_failure_cannot_return_results(self):
  o=self.resource_owner();o.external_guard.side_effect=[None,PermissionError('revoked')]
  with self.assertRaises(PermissionError):o.resources()
  self.assertEqual(o.D.bounded_command.call_count,4)
 def test_state_change_during_read_rejects_remaining_queries(self):
  o=self.resource_owner();original=o.D.bounded_command.side_effect
  def changed(args,timeout):
   result=original(args,timeout);o.journal.snapshot['resources']['volume']['app-db']='foreign';return result
  o.D.bounded_command.side_effect=changed
  with self.assertRaises(ValueError):o.resources()
  self.assertEqual(o.D.bounded_command.call_count,1)
 def test_cancel_and_expired_startup_block_batch(self):
  o=self.resource_owner();o._cancelled=lambda:True
  with self.assertRaises(ValueError):o.resources()
  o.D.bounded_command.assert_not_called()
  o=self.resource_owner();o.startup_deadline=0
  with self.assertRaises(ValueError):o.resources()
  o.D.bounded_command.assert_not_called()
 def test_stopping_phase_cannot_use_run_grant(self):
  o=self.resource_owner();o.phase.value['phase']='stopping'
  with self.assertRaises(ValueError):o.resources()
  o.external_guard.assert_not_called();o.D.bounded_command.assert_not_called()
 def test_query_failure_is_not_acknowledged_as_snapshot(self):
  o=self.resource_owner();o.D.bounded_command.side_effect=TimeoutError('read failed')
  with self.assertRaises(TimeoutError):o.resources()
  self.assertEqual(o.D.bounded_command.call_count,1);self.assertEqual(o.external_guard.call_count,1)
 def test_fixed_query_scope_cannot_include_foreign_resources(self):
  o=self.resource_owner()
  with self.assertRaises(ValueError):o.resource_snapshot(['foreign'],['v-a','v-b'])
  o.external_guard.assert_not_called();o.D.bounded_command.assert_not_called()

if __name__=='__main__':unittest.main()
