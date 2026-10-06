"""Retry ordering: archive success, lock release, then explicit new apply only."""
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import test_purchase_execution_package as F
T=F.load(F.ROOT/'ops/designer-orders/purchase-retry-template.py')


class RetryEntryTests(unittest.TestCase):
    def invoke(self, *, archive_error=None, result_code=0, mode='retry-after-return'):
        events=[];rows=[]
        def close():events.append('close')
        def archive():
            events.append('archive')
            if archive_error is not None:raise archive_error
            return dict(status='purchase-returned-attempt-archived')
        def apply():
            self.assertEqual(events,['archive','close'])
            self.assertEqual(T.sys.argv,['purchase-execute.py','apply'])
            events.append('apply');return result_code
        def prepare(report):
            report('verify-original-and-next-controller')
            return types.SimpleNamespace(close=close),types.SimpleNamespace(run=archive),types.SimpleNamespace(run=apply)
        def emit(value,**options):
            self.assertIs(options.get('flush'),True);rows.append(json.loads(value))
        with patch.object(T.socket,'gethostname',return_value='ido-staging-app-01'), \
             patch.object(T.sys,'argv',['runner',mode]),patch.object(T,'prepare',side_effect=prepare), \
             patch('builtins.print',side_effect=emit):
            code=T.run()
        return code,events,rows

    def test_new_apply_only_after_archive_and_lock_release(self):
        code,events,rows=self.invoke()
        self.assertEqual(code,0);self.assertEqual(events,['archive','close','apply'])
        self.assertEqual(rows[-1]['stage'],'begin-new-purchase-attempt')

    def test_archive_failure_never_stops_or_starts_new_attempt(self):
        code,events,rows=self.invoke(archive_error=ValueError('PURCHASE_ARCHIVE_RECORD_CHANGED'))
        self.assertEqual(code,1);self.assertEqual(events,['archive','close'])
        self.assertEqual(rows[-1]['code'],'PURCHASE_ARCHIVE_RECORD_CHANGED')
        self.assertFalse(rows[-1]['automaticRetry'])

    def test_interrupted_archive_releases_lock_without_apply(self):
        code,events,rows=self.invoke(archive_error=KeyboardInterrupt())
        self.assertEqual(code,130);self.assertEqual(events,['archive','close'])
        self.assertEqual(rows[-1]['code'],'PURCHASE_RETRY_INTERRUPTED')

    def test_new_attempt_failure_is_not_retried(self):
        code,events,_=self.invoke(result_code=1)
        self.assertEqual(code,1);self.assertEqual(events,['archive','close','apply'])

    def test_unknown_mode_refuses_before_preparation(self):
        code,events,_=self.invoke(mode='apply')
        self.assertEqual(code,1);self.assertEqual(events,[])


if __name__=='__main__':unittest.main()
