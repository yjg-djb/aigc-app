import copy
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('staged_protocol', Path(__file__).with_name('staged-protocol.py'))
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
OP = '00000000-0000-4000-8000-000000000149'


def state():
    return dict(runtimeTemplateSha256='a'*64, revision=1, status='stopped', pending=None,
                resources=dict(container={}, network={}, volume={'app-db':'app', 'identity-db':'identity'}))


class ProtocolTests(unittest.TestCase):
    def test_claim_binds_original_state(self):
        s = state(); r = P.new_record(s, OP, 'b'*64, 9999999999)
        self.assertTrue(P.correlate(r, s)); self.assertEqual(r['stateSha256'], P.digest(s))

    def test_only_explicit_single_start_claim(self):
        s = state(); r = P.new_record(s, OP, 'b'*64, 9999999999)
        r = P.advance(r, s, 'db-starting')
        self.assertEqual(r['startClaim']['stateSha256'], P.digest(s))
        with self.assertRaisesRegex(ValueError, 'STAGED_PHASE_TRANSITION'): P.advance(r, s, 'claimed')

    def test_expired_claim_rejects_start_but_allows_owned_stop(self):
        s = state(); r = P.new_record(s, OP, 'b'*64, 1)
        with self.assertRaisesRegex(ValueError, 'STAGED_WINDOW_EXPIRED'): P.advance(r, s, 'db-starting', now=2)
        r = P.advance(r, s, 'db-starting', now=0)
        self.assertEqual(P.advance(r, s, 'stopping', now=2)['phase'], 'stopping')

    def test_db_ready_requires_exact_two_roles_and_networks(self):
        s = state(); r = P.advance(P.new_record(s, OP, 'b'*64, 9999999999), s, 'db-starting')
        with self.assertRaises(ValueError): P.advance(r, s, 'db-ready')
        s.update(revision=2, status='starting')
        s['resources'].update(container={'app-db':'c'*64, 'identity-db':'d'*64}, network={'app-data':'e'*64,'identity-data':'f'*64})
        bindings = {role:dict(id=value, configSha256='1'*64, startDispatched=True) for role,value in s['resources']['container'].items()}
        r = P.advance(r, s, 'db-ready', containers=bindings)
        self.assertTrue(P.correlate(r, s))
        s['resources']['container']['api'] = '2'*64
        with self.assertRaisesRegex(ValueError, 'STAGED_STATE_SCOPE'): P.correlate(r, s)

    def test_no_non_db_pending_creation(self):
        s=state(); r=P.advance(P.new_record(s,OP,'b'*64,9999999999),s,'db-starting')
        s['pending']={'kind':'container','role':'api'}
        with self.assertRaisesRegex(ValueError,'STAGED_PENDING_SCOPE'): P.correlate(r,s)

    def test_terminal_state_cannot_restart(self):
        s=state(); r=P.advance(P.new_record(s,OP,'b'*64,9999999999),s,'db-starting')
        r=P.advance(P.advance(r,s,'stopping'),s,'stopped')
        with self.assertRaisesRegex(ValueError,'STAGED_PHASE_TRANSITION'): P.advance(r,s,'db-starting')

    def test_ready_state_or_replacement_is_not_silently_accepted(self):
        s=state(); r=P.new_record(s,OP,'b'*64,9999999999)
        s['revision']=2
        with self.assertRaisesRegex(ValueError,'STAGED_STATE_CHANGED'): P.correlate(r,s)

    def test_claim_and_bound_ids_are_immutable(self):
        s=state(); r=P.advance(P.new_record(s,OP,'b'*64,9999999999),s,'db-starting')
        s['revision']=2; s['status']='starting'; s['resources']['container']['app-db']='c'*64
        row={'app-db':dict(id='c'*64,configSha256='d'*64,startDispatched=True)}
        r=P.advance(r,s,'db-starting',containers=row)
        changed=copy.deepcopy(row); changed['app-db']['startDispatched']=False
        with self.assertRaisesRegex(ValueError,'STAGED_BINDING_CHANGED'): P.advance(r,s,'db-starting',containers=changed)
        changed=copy.deepcopy(row); changed['app-db']['id']='e'*64
        with self.assertRaisesRegex(ValueError,'STAGED_BINDING_CHANGED'): P.advance(r,s,'db-starting',containers=changed)

    def test_state_revision_cannot_go_backwards_between_phase_writes(self):
        s=state(); s['revision']=5
        r=P.advance(P.new_record(s,OP,'b'*64,9999999999),s,'db-starting')
        s['revision']=4
        with self.assertRaisesRegex(ValueError,'STAGED_STATE_BINDING'): P.advance(r,s,'stopping')

    def test_strict_json_counter_types_and_extra_fields(self):
        r=P.new_record(state(),OP,'b'*64,9999999999)
        for bad in ({**r,'revision':True},{**r,'unexpected':True},{**r,'startClaim':{}},{**r,'operationId':'bad'}):
            with self.assertRaises((ValueError,AttributeError)): P.validate(bad)

    def test_promotion_always_refused_including_fake_receipts(self):
        for value in (None,{}, {'verified':True,'coverageVerified':True,'migrationApplied':True}, 'force'):
            with self.assertRaisesRegex(ValueError,'STAGED_PROMOTION_GATES_NOT_IMPLEMENTED'): P.reject_promotion(value)


if __name__ == '__main__': unittest.main()
