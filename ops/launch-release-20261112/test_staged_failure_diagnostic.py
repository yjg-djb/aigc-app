import json,threading,types,unittest
import test_staged_runner as R
O=R.O

class FailureDiagnosticTests(unittest.TestCase):
    def test_no_exception_text_or_dynamic_class_name(self):
        for error in (ValueError('PRIVATE_PASSWORD_123'),TimeoutError('PRIVATE_PASSWORD_123'),
                      type('PRIVATE_PASSWORD_123',(Exception,),{})('secret')):
            value=O.failure_location(error)
            self.assertNotIn('PRIVATE_PASSWORD_123',json.dumps(value))
            self.assertFalse(value['exceptionTextReturned'])
        self.assertEqual(O.failure_location(TimeoutError())['type'],'TimeoutError')

    def test_only_known_source_locations(self):
        for filename,expected in (('/private/PRIVATE_PASSWORD_123.py',[]),('/sealed/staged-owner.py',[dict(module='staged-owner.py',line=1)])):
            try:exec(compile("raise TimeoutError('secret')",filename,'exec'))
            except Exception as error:value=O.failure_location(error)
            self.assertEqual(value['frames'],expected)
            self.assertNotIn('private',json.dumps(value))

    def test_original_failure_and_cleanup_remain_separate(self):
        class Owner:
            serve=O.DbOnlyOwner.serve
            def __init__(self):
                self.phase=types.SimpleNamespace(value={'phase':'db-starting'});self.attachments={}
            def start(self):raise TimeoutError('PRIVATE_PASSWORD_123')
            def stop(self):raise PermissionError('PRIVATE_PASSWORD_123')
        value=Owner().serve(threading.Event())
        self.assertEqual(value['status'],'staged-owner-failed')
        self.assertFalse(value['stopConfirmed']);self.assertTrue(value['outcomeUnknown'])
        self.assertEqual(value['operationError']['type'],'TimeoutError')
        self.assertEqual(value['cleanupError']['type'],'PermissionError')
        self.assertNotIn('PRIVATE_PASSWORD_123',json.dumps(value))

    def test_runner_keeps_original_failure_diagnostic(self):
        case=R.RunnerTests();value,_=case.fixture(fail='before-create')
        self.assertEqual(value['ownerReport']['operationError']['type'],'RuntimeError')
        self.assertIsNone(value['ownerReport']['cleanupError'])
        self.assertTrue(value['stopConfirmed']);self.assertTrue(value['ownerOperationFailed'])

    def test_success_has_no_failure_diagnostic(self):
        case=R.RunnerTests();value,_=case.fixture()
        self.assertIsNone(value['ownerReport']['operationError'])
        self.assertIsNone(value['ownerReport']['cleanupError'])
        self.assertEqual(value['status'],'staged-runner-stopped')

if __name__=='__main__':unittest.main()
