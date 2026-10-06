"""Real reopening/health/receipt behavior with explicit daemon, gate and HTTP fixtures."""
import json
import unittest

import test_purchase_phase_boundary as F

A=F.F.F.F.load(F.F.F.F.ROOT/'ops/designer-orders/purchase-admission.py')


class AdmissionTests(unittest.TestCase):
    setUpClass=classmethod(F.PhaseTests.setUpClass.__func__)
    tearDown=F.PhaseTests.tearDown
    new=F.PhaseTests.new
    make=F.PhaseTests.make
    patch=F.PhaseTests.patch
    command=F.PhaseTests.command
    inspect=F.PhaseTests.inspect
    write=F.PhaseTests.write
    systemctl=F.PhaseTests.systemctl
    docker=F.PhaseTests.docker
    materialize=F.PhaseTests.materialize
    completion=F.PhaseTests.completion

    def setUp(self):
        F.PhaseTests.setUp(self)
        self.value=self.completion();self.value.finish()
        self.admission=A.Admission(self.session,self.inputs,self.value.switch)
        s=self.value.switch
        folder=self.root/'new-admission';folder.mkdir(mode=0o755)
        s.gate.DIRECTORY=folder
        def gate():
            if not (folder/'open.json').exists():return False
            self.assertEqual(self.common.read(folder/'open.json',mode=0o444),s.gate.RECORD)
            return True
        s.gate.verify=gate
        command=self.common.command
        self.common.command=lambda args,**kw:b'active' if args[1]=='is-active' else command(args,**kw)
        H=self.admission.H
        self.responses={H.API:(200,json.dumps(dict(ok=True,schemaCompatible=True,databaseSchemaVersion=s.manifest['schema'],
            releaseSha=s.template['compose']['services']['api']['environment']['APP_RELEASE_SHA'])).encode()),
            H.AGENT:(200,b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}'),
            H.ACCOUNT:(401,b'authentication-required'),'/manage/':(200,s.files['management-web/index.html'])}
        for realm in H.REALMS:
            issuer='https://'+H.HOST+'/mobile-candidate/auth/realms/'+realm
            self.responses['/mobile-candidate/auth/realms/'+realm+'/.well-known/openid-configuration']=(200,json.dumps(dict(issuer=issuer)).encode())
        self.admission.request=self.responses.__getitem__

    def test_open_lost_completion_reply_and_expired_observation_never_restart(self):
        result=self.admission.open(self.value)
        self.assertEqual(result['status'],'purchase-service-live')
        self.assertFalse(result['businessFlowsTested'] or result['paymentTested'] or result['releaseReady'])
        self.assertTrue(self.admission.opened())
        self.admission.complete.unlink()  # Model loss before durable completion acknowledgement.
        self.now.update(uptime=2001,wall=2901)
        self.assertEqual(self.admission.observe(),result)
        self.assertTrue(self.admission.complete.exists())
        self.assertEqual(self.mutations.count('start'),1)
        with self.assertRaises(ValueError):self.admission.open(self.value)

    def test_failed_post_open_health_closes_only_new_gate(self):
        self.responses[self.admission.H.ACCOUNT]=(503,b'still-closed')
        with self.assertRaises(ValueError):self.admission.open(self.value)
        self.assertFalse(self.admission.opened())
        self.assertFalse(self.admission.complete.exists())
        self.assertEqual((self.mutations.count('start'),self.mutations.count('stop')),(1,0))
        self.assertTrue(self.admission.intent.exists())
        self.responses[self.admission.H.ACCOUNT]=(401,b'authentication-required')
        self.assertEqual(self.admission.open(self.value)['status'],'purchase-service-live')

    def test_bad_closed_schema_does_not_create_open_intent(self):
        self.value.switch.purchase_readback=lambda:dict(state='source',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)
        with self.assertRaises(ValueError):self.admission.open(self.value)
        self.assertFalse(self.admission.opened())
        self.assertFalse(self.admission.intent.exists())

    def test_fresh_observer_reconstructs_original_switch_without_dispatch(self):
        expected=self.admission.open(self.value)
        self.now.update(uptime=2001,wall=2901)
        original_gate=self.value.switch.gate
        self.inputs.receipt=self.raw
        self.inputs.web_read=F.F.F.D.DerivationTests.web.__getitem__
        self.inputs.credentials=lambda:self.fail('observation must not decrypt credentials')
        self.patch(A,'S',F.F.M.S)
        self.patch(A.I,'RECEIPT_SHA',A.S.D.sha(self.raw))
        self.patch(A.I,'MANIFEST',A.S.D.sha(self.target_files['ai-deployment-manifest.json']))
        original=A.Admission
        def observed(session,inputs,switch):
            switch.gate=original_gate
            value=original(session,inputs,switch)
            value.request=self.responses.__getitem__
            return value
        self.patch(A,'Admission',observed)
        before=list(self.mutations)
        self.assertEqual(A.observe_existing(self.session,self.inputs),expected)
        self.assertEqual(self.mutations,before)


if __name__=='__main__':unittest.main()
