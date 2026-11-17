import json,unittest
from unittest.mock import patch
from formal_timing_fixture import Timings

class TimingTests(unittest.TestCase):
    def test_nested_time_is_not_double_counted_as_self_time(self):
        t=Timings();sentinel=object()
        inner=t.wrap('inner',lambda secret: sentinel)
        outer=t.wrap('outer',lambda secret:inner(secret))
        with patch('formal_timing_fixture.time.monotonic',side_effect=[0,1,3,5]):
            self.assertIs(outer('DO_NOT_RECORD'),sentinel)
        self.assertEqual(t.snapshot()['outer']['selfSeconds'],3)
        self.assertEqual(t.snapshot()['inner']['selfSeconds'],2)
        self.assertNotIn('DO_NOT_RECORD',json.dumps(t.snapshot()))
    def test_same_exception_propagates_and_stack_is_restored(self):
        t=Timings();error=ValueError('DO_NOT_RECORD')
        def bad():raise error
        with self.assertRaises(ValueError) as caught:t.wrap('failure',bad)()
        self.assertIs(caught.exception,error);self.assertEqual(t.local.stack,[])
        self.assertEqual(t.snapshot()['failure']['failed'],1)
        self.assertNotIn('DO_NOT_RECORD',json.dumps(t.snapshot()))

if __name__=='__main__':unittest.main()
