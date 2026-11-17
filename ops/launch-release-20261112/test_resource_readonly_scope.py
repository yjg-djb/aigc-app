"""Real lease/source files around the resource reader; Docker reply is explicit fixture."""
import os,types,unittest
import old_runtime_resources as V
import test_cooperative_readonly_scope as CF

class ResourceScopeTests(unittest.TestCase):
    setUp=CF.CooperativeScopeTests.setUp
    tearDown=CF.CooperativeScopeTests.tearDown
    create=CF.CooperativeScopeTests.create
    complete_first=CF.CooperativeScopeTests.complete_first
    fixture=CF.CooperativeScopeTests.fixture

    def resource(self):
        journal=self.fixture(child=False)[0]
        value=object.__new__(V.OldRuntimeResources)
        value.pid=os.getpid();value.journal=journal
        value.inputs=types.SimpleNamespace(pins=dict(manifest=self.plan['fromManifestSha256'],template=self.plan['fromTemplateSha256']),recheck=self.lease.assert_held)
        value.template={'compose':{'services':{'app-db':{'image':'sha256:'+'a'*64},'identity-db':{'image':'sha256:'+'b'*64}}},'volumes':{}}
        return value

    def test_source_scans_bracket_each_read_command(self):
        value=self.resource();calls=[]
        value.command=lambda args:(calls.append(args) or b'[]')
        for _ in range(2):
            before=len(self.reads)
            self.assertEqual(value.call(['image','inspect','sha256:'+'a'*64]),b'[]')
            self.assertEqual(len(self.reads)-before,2)
        self.assertEqual(len(calls),2)

    def test_source_changed_during_command_refuses_reply(self):
        value=self.resource()
        def command(args):self.source.write_bytes(b'changed');return b'[]'
        value.command=command
        with self.assertRaisesRegex(ValueError,'SOURCE_AUTHENTICATION'):value.call(['image','inspect','sha256:'+'a'*64])
        self.assertTrue(self.lease.poisoned)

    def test_read_callback_cannot_write_journal(self):
        value=self.resource();folder=self.private/'launch0149-maintenance'
        def command(args):value.journal._write_new('unexpected.json',b'{}',0o400);return b'[]'
        value.command=command
        with self.assertRaisesRegex(ValueError,'DISPATCH_IN_READONLY_SCOPE'):value.call(['image','inspect','sha256:'+'a'*64])
        self.assertFalse((folder/'unexpected.json').exists())

if __name__=='__main__':unittest.main()
