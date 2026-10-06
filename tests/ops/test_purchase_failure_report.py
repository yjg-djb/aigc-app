"""Failure reporting preserves safe causes and withholds private error payloads."""
import contextlib
import io
import json
import unittest

import test_purchase_switch as F


class ReportTests(unittest.TestCase):
    def test_safe_root_code_and_location_survive_wrapping(self):
        try:
            try:raise ValueError('DOCKER_RESOURCE_MISMATCH')
            except ValueError as cause:raise RuntimeError('PURCHASE_LIVE_CONTAINER_REFUSED_IDENTITY') from cause
        except RuntimeError as error:
            value=F.M.failure_report(error,'verify-ready-closed')
        self.assertEqual([c['code'] for c in value['causes']],
            ['PURCHASE_LIVE_CONTAINER_REFUSED_IDENTITY','DOCKER_RESOURCE_MISMATCH'])
        self.assertTrue(all(c['locations'] for c in value['causes']))

    def test_arbitrary_error_text_and_credentials_are_not_logged(self):
        for secret in ('postgres://user:private-password@db/database', 'SELECT secret FROM credentials',
                       'TOKEN_WITHOUT_SPACES', 'PURCHASE_bad-private-value'):
            report=F.M.failure_report(RuntimeError(secret),'verify-ready-closed')
            self.assertEqual(report['causes'][0]['code'],'DETAIL_WITHHELD')
            self.assertNotIn(secret,json.dumps(report))

    def test_start_logs_before_controlled_stop_and_retains_no_retry(self):
        events=[]
        class Switch:
            service_guard=lambda self,action:True
            receipt=lambda self,action:False
            claim=lambda self,action:events.append('claim')
            stopped=lambda self:True
            released=lambda self:True
            systemctl=lambda self,*args:events.append('start')
            U=type('Units',(),{'MAIN':'fixture.service'})
            def ready_closed(self):raise ValueError('PURCHASE_SUCCESSOR_PROBE_REFUSED')
            def recover(self):
                self_report=json.loads(output.getvalue())
                assert self_report['operation']=='verify-ready-closed'
                events.append('stop')
        output=io.StringIO()
        with contextlib.redirect_stdout(output),self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):
            F.M.PurchaseSwitch.start(Switch())
        self.assertEqual(events,['claim','start','stop'])


if __name__=='__main__':unittest.main()
