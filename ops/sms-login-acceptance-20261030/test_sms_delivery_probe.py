"""No network and no real SMS: exercise bounded calls, failure outcomes and evidence redaction."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('probe',Path(__file__).with_name('verify-sms-delivery.py'))
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)
PHONE='+8613800138000'

class FlowTests(unittest.TestCase):
    def run_flow(self, sequence, *, times=None, answers=('y','y'),phone=PHONE):
        calls=[]; sequence=iter(sequence); answers=iter(answers)
        def send(path,fields=None):
            calls.append((path,None if fields is None else dict(fields)))
            result=next(sequence)
            if isinstance(result,Exception): raise result
            return result
        clock=iter(times or (0,1,2))
        with contextlib.redirect_stdout(io.StringIO()):
            result=P.collect(phone_reader=lambda prompt:phone,answer_reader=lambda prompt:next(answers),send=send,clock=lambda:next(clock))
        return result,calls

    def available(self): return ({'status':200},{'password':True,'sms':True})
    def challenge(self): return ({'status':200},{'sms_challenge':'A'*43,'expires_in':300,'resend_after':60})
    def rejected(self): return ({'status':429,'code':'SLOW_DOWN','retryAfterSeconds':60},{'error':'slow_down','code':'SLOW_DOWN'})

    def test_delivery_and_phone_quota_with_new_binding_and_redacted_evidence(self):
        report,calls=self.run_flow((self.available(),self.challenge(),self.rejected()))
        self.assertEqual(report['status'],'delivery-and-immediate-repeat-check-passed')
        self.assertEqual(report['smsRequests'],2)
        self.assertEqual([c[0] for c in calls],['/availability','/sms','/sms'])
        self.assertEqual(calls[1][1]['login_hint'],PHONE)
        self.assertNotEqual(calls[1][1]['sms_binding'],calls[2][1]['sms_binding'])
        encoded=json.dumps(report)
        for value in (PHONE,'13800138000','A'*43,calls[1][1]['sms_binding'],calls[2][1]['sms_binding']):self.assertNotIn(value,encoded)
        self.assertFalse(report['accountCreated']);self.assertFalse(report['passwordChanged']);self.assertFalse(report['registrationAccepted'])

    def test_provider_refusal_or_ambiguous_timeout_never_resends(self):
        for failure in (({'status':503,'code':'TEMPORARILY_UNAVAILABLE'},{'error':'temporarily_unavailable'}),P.ProbeError('TRANSPORT_OUTCOME_UNKNOWN_NO_RETRY')):
            with self.subTest(failure=str(failure)):
                report,calls=self.run_flow((self.available(),failure),times=(0,))
                self.assertEqual(report['smsRequests'],1)
                self.assertEqual(len(calls),2)
                self.assertNotEqual(report['status'],'delivery-and-immediate-repeat-check-passed')

    def test_already_rate_limited_or_unavailable_stops(self):
        report,calls=self.run_flow((self.available(),self.rejected()),times=(0,))
        self.assertEqual(report['status'],'first-request-refused-no-retry');self.assertEqual(report['smsRequests'],1)
        report,calls=self.run_flow((({'status':200},{'password':True,'sms':False}),))
        self.assertEqual(report['smsRequests'],0);self.assertEqual(len(calls),1)

    def test_malformed_success_is_not_retried_or_called_pass(self):
        for body in ({'sms_challenge':'secret','expires_in':300,'resend_after':60}, {'sms_challenge':'A'*43,'expires_in':True,'resend_after':60}):
            report,calls=self.run_flow((self.available(),({'status':200},body)),times=(0,))
            self.assertEqual(report['code'],'CHALLENGE_CONTRACT_NO_RETRY');self.assertEqual(len(calls),2)

    def test_duplicate_accepted_wrong_signature_or_no_delivery_cannot_pass(self):
        for second,answers in ((self.challenge(),('y','y')),(self.rejected(),('y','n')),(self.rejected(),('n',))):
            report,calls=self.run_flow((self.available(),self.challenge(),second),answers=answers)
            self.assertEqual(report['status'],'needs-review-no-retry');self.assertEqual(report['smsRequests'],2)

    def test_slow_response_or_boundary_crossing_is_inconclusive(self):
        report,calls=self.run_flow((self.available(),self.challenge()),times=(0,36))
        self.assertEqual(report['smsRequests'],1);self.assertIsNone(report['immediateRepeatRejected'])
        report,calls=self.run_flow((self.available(),self.challenge(),self.rejected()),times=(0,1,61))
        self.assertEqual(report['repeatCheck'],'inconclusive-network-delay');self.assertIsNone(report['immediateRepeatRejected'])

    def test_invalid_phone_and_terminal_interruption_send_nothing(self):
        report,calls=self.run_flow((self.available(),),phone='not-a-number')
        self.assertEqual(report['smsRequests'],0);self.assertEqual(report['code'],'INVALID_PHONE')
        with contextlib.redirect_stdout(io.StringIO()):
            report=P.collect(send=lambda *args:self.available(),phone_reader=lambda _: (_ for _ in ()).throw(EOFError()))
        self.assertEqual(report['smsRequests'],0);self.assertEqual(report['status'],'interrupted-outcome-unknown-no-retry')

class TransportTests(unittest.TestCase):
    def test_redirect_or_non_probe_route_is_refused(self):
        with self.assertRaisesRegex(P.ProbeError,'REDIRECT_REFUSED'):
            P.NoRedirect().redirect_request(None,None,302,'m',{},'https://other.invalid/')
        with self.assertRaisesRegex(P.ProbeError,'ROUTE_REFUSED'): P.request('/password-reset',{})

    def test_transport_does_not_log_arbitrary_errors_or_payload(self):
        class FakeResponse:
            code=503
            headers={'Content-Type':'application/json','Cache-Control':'no-store','X-Trace-Id':'a-safe-request-id'}
            def __enter__(self):return self
            def __exit__(self,*args):return False
            def geturl(self):return P.BASE+'/sms'
            def read(self,limit):return json.dumps({'code':'TEMPORARILY_UNAVAILABLE','phone':PHONE,'debug':'cloud-secret'}).encode()
        class Opener:
            def open(self,req,timeout):return FakeResponse()
        with patch.object(P.urllib.request,'build_opener',lambda *args:Opener()):
            safe,body=P.request('/sms',{'login_hint':PHONE})
        self.assertEqual(safe,{'status':503,'requestId':'a-safe-request-id','code':'TEMPORARILY_UNAVAILABLE'})
        self.assertNotIn(PHONE,json.dumps(safe));self.assertNotIn('cloud-secret',json.dumps(safe))

if __name__=='__main__':unittest.main(verbosity=2)
