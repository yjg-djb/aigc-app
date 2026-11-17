"""Explicit unit fixtures plus real source bytes; not whole-host acceptance."""
import os,tempfile,threading,unittest
from pathlib import Path
from unittest.mock import Mock,patch
import full_host_controls as F
import test_full_host_controls as T

class FullProofScopeTests(unittest.TestCase):
 def setUp(self):
  self.f=T.CompositionTests();self.f.setUp();self.p,self.plan,self.files=self.f.compose();self.raw=self.p.contract(self.plan)
  self.temp=tempfile.TemporaryDirectory(dir='/run',prefix='ido-proof-scope-');self.addCleanup(self.temp.cleanup)
  self.file=Path(self.temp.name)/'source.py';self.file.write_bytes(b'fixture');self.file.chmod(0o444)
  selected=next(iter(self.p.core.sources));old=self.p.core.read
  self.p.core.read=lambda path:self.file.read_bytes() if str(path)==selected else old(path)
  self.names=list(self.p.legacy.names);self.p.legacy.discover=lambda:list(self.names)
  for part in (self.p.core,self.p.legacy,self.p.remaining):part.verify_sources=Mock(wraps=part.verify_sources)
 def counts(self):return tuple(part.verify_sources.call_count for part in (self.p.core,self.p.legacy,self.p.remaining))
 def test_nested_binding_and_source_checks_share_fresh_request_boundaries(self):
  for index in (1,2):
   with self.p.readonly_sources():
    for _ in range(8):self.assertTrue(self.p.verify_sources());self.assertTrue(self.p.authenticate_contract(self.raw,self.plan))
   self.assertEqual(self.counts(),(2*index,)*3)
  self.p.verify_sources();self.assertEqual(self.counts(),(5,5,5))
 def test_unscoped_binding_still_checks_every_domain(self):
  self.assertTrue(self.p.authenticate_contract(self.raw,self.plan));self.assertEqual(self.counts(),(1,1,1))
 def test_actual_source_tamper_refuses_request_completion(self):
  with self.assertRaisesRegex(ValueError,'SOURCE_CHANGED'):
   with self.p.readonly_sources():
    self.file.chmod(0o600);self.file.write_bytes(b'changed');self.assertTrue(self.p.verify_sources())
  self.assertIsNone(self.p._readonly_sources)
 def test_changed_inventory_refuses_request_completion(self):
  with self.assertRaisesRegex(ValueError,'INVENTORY_CHANGED'):
   with self.p.readonly_sources():self.names.pop();self.p.verify_sources()
 def test_signer_identity_change_refuses_request_completion(self):
  with self.assertRaisesRegex(ValueError,'SIGNER_CHANGED'):
   with self.p.readonly_sources():self.f.c['State']['Pid']+=1;self.p.verify_sources()
 def test_changed_contract_not_hidden_by_source_scope(self):
  with self.p.readonly_sources():
   with self.assertRaisesRegex(ValueError,'CONTRACT_EXACT_SET'):self.p.authenticate_contract(self.raw+b' ',self.plan)
 def test_changed_plan_not_hidden_by_source_scope(self):
  with self.p.readonly_sources():
   plan=dict(self.plan,fromTemplateSha256='4'*64)
   with self.assertRaisesRegex(ValueError,'PLAN_BASELINE'):self.p.authenticate_contract(self.raw,plan)
 def test_failure_clears_scope(self):
  with self.assertRaisesRegex(RuntimeError,'body failure'):
   with self.p.readonly_sources():raise RuntimeError('body failure')
  self.assertIsNone(self.p._readonly_sources);self.p.verify_sources();self.assertEqual(self.counts(),(3,3,3))
 def test_pid_mismatch_latches_even_if_caught(self):
  with self.assertRaisesRegex(ValueError,'SOURCE_SCOPE_FAILED'):
   with self.p.readonly_sources():
    with patch.object(F.os,'getpid',return_value=os.getpid()+1):
     with self.assertRaisesRegex(ValueError,'SOURCE_SCOPE_BINDING'):self.p.verify_sources()
  self.assertIsNone(self.p._readonly_sources)
 def test_thread_cannot_borrow_scope(self):
  errors=[]
  def other():
   try:self.p.verify_sources()
   except ValueError as e:errors.append(str(e))
  with self.assertRaisesRegex(ValueError,'SOURCE_SCOPE_FAILED'):
   with self.p.readonly_sources():
    t=threading.Thread(target=other);t.start();t.join()
  self.assertEqual(errors,['FULL_CONTROL_SOURCE_SCOPE_BINDING'])
 def test_changed_pin_selection_cannot_replace_expected_source(self):
  with self.assertRaisesRegex(ValueError,'SOURCE_SCOPE_BINDING'):
   with self.p.readonly_sources():self.p.core.sources[next(iter(self.p.core.sources))]='a'*64
  self.assertIsNone(self.p._readonly_sources)

if __name__=='__main__':unittest.main(verbosity=2)
