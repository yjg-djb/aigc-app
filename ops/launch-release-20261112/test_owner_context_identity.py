"""Factory/guardian integration with explicit host fixtures, no deployment claim."""
import copy,types,unittest
from contextlib import nullcontext
from unittest.mock import Mock,patch
import production_owner_start as S
import production_runtime_guardian as P
import test_production_runtime_guardian as G

class OwnerContextIdentityTests(unittest.TestCase):
    def setUp(self):
        self.case=G.GuardianTests();self.case.setUp();self.addCleanup(self.case.tearDown)
        self.c=self.case.c
        self.c.prefix=types.SimpleNamespace(result={'status':'old-runtime-stopped-and-template-handed-off'},
            journal=self.c.journal,newer=copy.copy(self.c.newer),quiescence=Mock(),
            controls=types.SimpleNamespace(host=object(),proof=types.SimpleNamespace(readonly_sources=nullcontext)),
            resources=self.case.owner.resources,gate=types.SimpleNamespace(closed=Mock()))
        self.selection=dict(main=P.X.K.MAIN,recovery=P.X.K.RECOVERY,uid=1000,gid=1000)
        self.template=self.case.owner
    def bind(self):
        template=self.template
        def init(owner,journal,control,resources,newer,*args,**kwargs):
            owner.__dict__.update(template.__dict__)
            owner.journal,owner.resources,owner.newer=journal,resources,newer
        with patch.object(S.MaintenanceOwnerStart,'__init__',init):
            return S.from_context(self.c,self.selection,{}, {},lambda:True)
    def test_separately_loaded_same_runtime_keeps_context_identity_for_guardian(self):
        self.assertIsNot(self.c.prefix.newer,self.c.newer)
        self.assertEqual(self.c.prefix.newer.pins,self.c.newer.pins)
        self.c.owner_start=self.bind()
        self.case.g.selected_owner=None
        self.assertIs(self.case.g._owner(),self.c.owner_start)
        self.assertIs(self.c.owner_start.newer,self.c.newer)
    def test_other_runtime_path_refuses_before_quiescence(self):
        self.c.prefix.newer.root=self.c.newer.root/'other'
        with self.assertRaisesRegex(ValueError,'PREFIX_NOT_CONFIRMED'):self.bind()
        self.c.prefix.quiescence.assert_not_called()
    def test_other_runtime_digest_refuses_before_quiescence(self):
        self.c.prefix.newer.pins=dict(self.c.newer.pins,manifest='f'*64)
        with self.assertRaisesRegex(ValueError,'PREFIX_NOT_CONFIRMED'):self.bind()
        self.c.prefix.quiescence.assert_not_called()
    def test_guardian_still_rejects_owner_runtime_replacement(self):
        self.c.owner_start=self.bind();self.case.g.selected_owner=None
        self.c.owner_start.newer=copy.copy(self.c.newer)
        with self.assertRaisesRegex(ValueError,'GUARDIAN_OWNER'):self.case.g._owner()

class RuntimeLoaderTests(unittest.TestCase):
    def test_resource_reader_accepts_context_type_and_rejects_foreign_type(self):
        import old_runtime_resources as resources
        import production_release_context as context

        # Exercise the same two module loaders as the host factories. The wrong
        # destination pins must still be rejected after the type check passes.
        previous = object.__new__(resources.load_owner().RuntimeInputs)
        candidate = object.__new__(context.O.RuntimeInputs)
        candidate.pins = {'manifest': 'wrong', 'template': 'wrong'}
        reader = object.__new__(resources.OldRuntimeResources)
        reader.inputs = previous
        reader.journal = types.SimpleNamespace(
            lease=types.SimpleNamespace(readonly_sources=nullcontext),
            plan={'toManifestSha256': 'a' * 64, 'toTemplateSha256': 'b' * 64},
        )
        reader.guard = Mock()
        with self.assertRaisesRegex(ValueError, 'STATE_TARGET_PINS'):
            reader.read_state(candidate)
        foreign = context.module('foreign_test_owner', 'staged-owner.py')
        with self.assertRaisesRegex(ValueError, 'STATE_RUNTIME_TYPE'):
            reader.read_state(object.__new__(foreign.RuntimeInputs))


if __name__=='__main__':unittest.main(verbosity=2)
