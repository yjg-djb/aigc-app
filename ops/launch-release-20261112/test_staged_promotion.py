"""Promotion control-flow tests; Docker, credentials and health are synthetic.

The real phase transition and owner methods run without touching any host service.
Linux/real-database integration is recorded separately, never inferred here.
"""
import json
import copy
import importlib.util
import os
from pathlib import Path
import time
import threading
import types
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('promotion_owner',Path(__file__).with_name('staged-owner.py'))
O=importlib.util.module_from_spec(spec);spec.loader.exec_module(O)
P=O.P
OP='00000000-0000-4000-8000-000000000149'
EVIDENCE='e'*64


def ready():
    state=dict(runtimeTemplateSha256='a'*64,revision=1,status='stopped',pending=None,
        resources=dict(container={},network={},volume={'app-db':'app','identity-db':'identity'}))
    record=P.advance(P.new_record(state,OP,'b'*64,int(time.time())+600),state,'db-starting')
    state.update(revision=2,status='starting')
    state['resources'].update(container={'app-db':'c'*64,'identity-db':'d'*64},network={'app-data':'1'*64,'identity-data':'2'*64})
    bindings={role:dict(id=value,configSha256='f'*64,startDispatched=True) for role,value in state['resources']['container'].items()}
    return state,P.advance(record,state,'db-ready',containers=bindings)


class PromotionProtocolTests(unittest.TestCase):
    def test_gate_digest_and_both_ids_bound_before_first_non_db_resource(self):
        state,record=ready()
        with self.assertRaisesRegex(ValueError,'PROMOTION_EVIDENCE_REQUIRED'):P.advance(record,state,'services-starting')
        promoted=P.advance(record,state,'services-starting',promotion_evidence=EVIDENCE)
        self.assertEqual(promoted['promotion']['databaseIds'],state['resources']['container'])
        self.assertEqual(promoted['promotion']['stateSha256'],P.digest(state))
        self.assertEqual(promoted['promotion']['evidenceSha256'],EVIDENCE)
        state['resources']['container']['api']='3'*64;state['revision']+=1
        self.assertTrue(P.correlate(promoted,state))
        with self.assertRaisesRegex(ValueError,'STAGED_STATE_SCOPE'):P.correlate(record,state)

    def test_replacing_or_losing_either_db_is_refused(self):
        for role in P.ROLES:
            for replacement in (None,'9'*64):
                state,record=ready();record=P.advance(record,state,'services-starting',promotion_evidence=EVIDENCE)
                if replacement:state['resources']['container'][role]=replacement
                else:del state['resources']['container'][role]
                with self.assertRaises(ValueError):P.correlate(record,state)

    def test_claim_cannot_repeat_or_return_to_db_ready(self):
        state,record=ready();record=P.advance(record,state,'services-starting',promotion_evidence=EVIDENCE)
        with self.assertRaisesRegex(ValueError,'ALREADY_CLAIMED'):P.advance(record,state,'services-starting',promotion_evidence=EVIDENCE)
        with self.assertRaisesRegex(ValueError,'TRANSITION'):P.advance(record,state,'db-ready')

    def test_expiry_and_partial_service_set_do_not_advertise_ready(self):
        state,record=ready();record=P.advance(record,state,'services-starting',promotion_evidence=EVIDENCE)
        with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):P.advance(record,state,'services-ready',now=record['expiresAt']+1)
        with self.assertRaises(ValueError):P.advance(record,state,'services-ready')
        self.assertEqual(P.advance(record,state,'stopping',now=record['expiresAt']+1)['phase'],'stopping')


class PromotionFlowTests(unittest.TestCase):
# Narrow socket grants are shared only for pinned web assets of the created edge.
    def web_reads(self, names, *, revoke_after=None, cancel_at=None):
        owner, events, *_ = self.fixture()
        owner.plan = owner.D.RUNTIME.render_template(owner.journal.id,owner.journal.pin)
        role='edge';identifier=P.digest(role);tag='/candidate-management-web/'
        owner.journal.snapshot['resources']['container'][role]=identifier
        owner.phase.value['phase']='services-starting'
        owner.guard=lambda:None
        owner.startup_remaining=lambda:100
        owner.inputs.files={'management-web/'+n:b'public' for n in names if '..' not in n}
        calls=[];grants=[]
        def read(args, timeout):
            calls.append(args[2])
            return b'data'
        def guard(action):
            grants.append(action)
            if revoke_after is not None and len(grants)==revoke_after:raise ValueError('REVOKED')
        owner.external_guard=guard
        owner.D.bounded_command=read
        owner._cancelled=lambda:cancel_at is not None and len(calls)>=cancel_at
        def verify(read, container, service, files):
            return [read(['container','cp',identifier+':'+tag+n,'-']) for n in names]
        owner.S.inspect_public_mounts=verify
        run=lambda:owner._inspect_public_mounts(role,{'Id':identifier},[])
        return run,calls,grants

    def test_promotion_static_members_remain_exact_and_authority_is_rechecked(self):
        names=['assets/file-%02d.js'%n for n in range(59)]
        run,calls,grants=self.web_reads(names)
        self.assertEqual(run(),[b'data']*len(names))
        self.assertEqual([c.split('/candidate-management-web/')[1] for c in calls],names)
        self.assertEqual(grants,['run']*9)

    def test_unpinned_web_path_is_refused_before_any_copy(self):
        run,calls,_=self.web_reads(['../private'])
        with self.assertRaisesRegex(ValueError,'WEB_READ_MEMBER'):run()
        self.assertEqual(calls,[])

    def test_failed_post_read_authority_does_not_publish_asset_result(self):
        run,calls,_=self.web_reads(['assets/app.js'],revoke_after=2)
        with self.assertRaisesRegex(ValueError,'REVOKED'):run()
        self.assertEqual(len(calls),1)

    def test_stop_between_two_asset_reads_prevents_following_copy(self):
        run,calls,_=self.web_reads(['assets/app.js','assets/core.js'],cancel_at=1)
        with self.assertRaisesRegex(ValueError,'WEB_READ_SCOPE'):run()
        self.assertEqual(len(calls),1)

    def test_db_health_guard_honors_stop_before_more_observation_or_commands(self):
        owner,events,*_=self.fixture();owner._cancelled=lambda:True
        def unexpected(*args,**kwargs):raise AssertionError('STOP_DID_NOT_PREEMPT_OBSERVATION')
        owner.resources=unexpected
        with self.assertRaisesRegex(ValueError,'STAGED_CANCELLED'):owner.check()
        self.assertEqual(events,[])

    def fixture(self, fail=None):
        state,record=ready();events=[];containers={};networks={};materials=[]
        owner=O.DbOnlyOwner.__new__(O.DbOnlyOwner)
        owner.closed=False;owner.pid=os.getpid();owner.attachments={};owner.materials=[]
        owner.promotion_guard=None;owner.health=None;owner._cancelled=lambda:False
        owner.activation=None
        owner.promotion_health_callback=None
        owner.lifecycle_callback=None;owner.startup_deadline=None;owner.startup_timeout=None
        owner.operation_guard=lambda action:events.append('guard-'+action) is None
        owner.gate=types.SimpleNamespace(verify=lambda:False)
        def status(value):state['status']=value;state['revision']+=1
        owner.journal=types.SimpleNamespace(snapshot=state,id='a'*32,pin='b'*64,recheck=lambda:None,status=status)
        class Phase:
            value=record;operation=OP;plan='b'*64
            def read(self):return copy.deepcopy(self.value)
            def advance(self,phase,**kw):
                self.value=P.advance(self.value,state,phase,**kw)
                events.append('phase-'+phase)
        owner.phase=Phase()
        services={role:dict(container_name=role,image='f'*64,environment={},networks=[],restart='no') for role in P.SERVICES}
        plan=dict(compose=dict(services=services),networks={role:dict(name=role) for role in P.ALL_NETWORKS},
            volumes={role:dict(name=name) for role,name in state['resources']['volume'].items()})
        db=copy.deepcopy(plan);db['compose']['services']={role:services[role] for role in P.ROLES}
        owner.plan=copy.deepcopy(db)
        def inspect(kind,identifier):
            return copy.deepcopy((containers if kind=='container' else networks)[identifier])
        def container(role,identifier):
            return dict(Id=identifier,Name='/'+role,Config={},HostConfig={},Mounts=[],Image='f'*64,
                State=dict(Running=True,Status='running',Health=dict(Status='healthy')))
        for role,identifier in state['resources']['container'].items():
            containers[identifier]=container(role,identifier)
            owner.phase.value['containers'][role]['configSha256']=O.config_digest(containers[identifier])
        def verify_container(value,plan,role,*args,**kw):
            assert value['Id']==state['resources']['container'][role] and value['Name']=='/'+role
            if kw.get('running'):assert value['State']['Running']
        def bounded_command(args,timeout):
            # This fixture models only Docker's multi-inspect response. Lifecycle
            # failure injection and real owner promotion checks remain below.
            if args[:2] in (['container','ls'], ['network','ls']):
                names = state['resources'][args[0]]
                key = 'Names' if args[0] == 'container' else 'Name'
                return b'\n'.join(json.dumps({key: role}).encode() for role in names)
            assert args[0] in ('container','image') and args[1]=='inspect' and 0<len(args[2:])<=6
            rows=[inspect('container',identifier) if args[0]=='container' else dict(Id=identifier) for identifier in args[2:]]
            return json.dumps(rows).encode()
        def decode(raw,limit):
            assert len(raw)<=limit;return json.loads(raw)
        def verify_image(row,expected):
            assert row['Id']==expected;return row
        owner.D=types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:copy.deepcopy(plan),decode=decode),
            LIMIT=4*1024*1024,bounded_command=bounded_command,verify_image=verify_image,verify_container=verify_container)
        class Client:
            _plan=copy.deepcopy(db)
            @property
            def plan(self):return copy.deepcopy(self._plan)
            _inspect=staticmethod(inspect)
            def image(self,role):return 'f'*64
            def _absent(self,kind,name):
                assert name not in state['resources'][kind]
                events.append('absent-'+name)
            def create_network(self,role):
                assert role not in P.NETWORKS
                identifier=P.digest(role);state['resources']['network'][role]=identifier;state['revision']+=1
                networks[identifier]=dict(Id=identifier)
                events.append('create-network-'+role)
                return networks[identifier]
            def create_container(self,role,*_):
                assert role not in P.ROLES
                identifier=P.digest(role);state['resources']['container'][role]=identifier;state['revision']+=1
                containers[identifier]=container(role,identifier);containers[identifier]['State'].update(Running=False,Status='created')
                events.append('create-'+role)
                if fail=='create-unknown' and role=='identity':raise TimeoutError('synthetic')
                return copy.deepcopy(containers[identifier])
            def bind_running_edge(self,*_):events.append('proxy-bound')
        owner.client=Client()
        owner.resources=lambda **_: ({role:dict(Id=identifier) for role,identifier in state['resources']['network'].items()},
            {role:dict(Name=name) for role,name in state['resources']['volume'].items()})
        class Attachment:
            def __init__(self,identifier):self.identifier=identifier
            def send(self,frame,role,*_,**kw):
                events.append('send-'+role);containers[self.identifier]['State'].update(Running=True,Status='running')
                if fail=='send-unknown' and role=='agent':raise TimeoutError('synthetic')
            def poll(self):return None
            def close(self):events.append('attachment-close-'+self.identifier)
        owner.attachments={role:Attachment(identifier) for role,identifier in state['resources']['container'].items()}
        owner.S=types.SimpleNamespace(Attachment=Attachment,validate_frame=lambda *_:None,inspect_public_mounts=lambda *_:[])
        owner.inputs=types.SimpleNamespace(recheck=lambda:None,root=Path('/synthetic'))
        class Material:
            report={'files':[]}
            def frame(self,role):assert role not in P.ROLES;return bytearray(b'synthetic')
            def edge_frame(self):return bytearray(b'synthetic')
            def recheck(self):pass
            def close(self):events.append('material-close');self.closed=True
        def material(*_):
            value=Material();value.closed=False;materials.append(value);events.append('material-read');return value
        class Health:
            def __init__(self,*_):pass
            def check_edge(self):pass
            def check_identity(self):pass
            def check_agent(self):
                if fail=='health':raise ValueError('STAGED_SYNTHETIC_HEALTH_FAILURE')
            def check_api(self):return True
        health=types.SimpleNamespace(EdgeHealth=Health,Pending=type('Pending',(Exception,),{}))
        owner._promotion_modules=lambda: {'linux-ai-credentials':types.SimpleNamespace(read_credentials=material),
            'linux-tls':types.SimpleNamespace(read_tls=material),
            'linux-release':types.SimpleNamespace(verify_release_inputs=material),'linux-health':health}
        # Cleanup Docker boundary is synthetic. The real owner stop/finally closes
        # every attachment/material; phase and original registry transitions run.
        def stop_resources():
            owner.phase.advance('stopping')
            state['resources']['container']={};state['resources']['network']={};status('stopped')
            owner.phase.advance('stopped');events.append('resources-stopped');return owner.report()
        owner._stop=stop_resources
        def authenticate(value):
            events.append('authenticate-'+value['phase'])
            if fail=='revoke' and 'create-edge' in events:return False
            return value['promotion'] is None or value['promotion']['evidenceSha256']==EVIDENCE
        return owner,events,materials,db,authenticate

    def promote(self,owner,db,auth):
        with patch.object(O,'database_plan',return_value=db):return owner.promote(EVIDENCE,authenticate=auth)

    def test_missing_or_false_gate_does_not_mutate_or_read_credentials(self):
        owner,events,materials,db,auth=self.fixture()
        for payload in (None,{}, {'migrationApplied':True}, EVIDENCE):
            with self.assertRaisesRegex(ValueError,'GATE_REQUIRED'):owner.promote(payload)
        with patch.object(O,'database_plan',return_value=db), self.assertRaisesRegex(ValueError,'GATE_REFUSED'):
            owner.promote(EVIDENCE,authenticate=lambda _:False)
        self.assertEqual(owner.phase.value['phase'],'db-ready')
        self.assertFalse(materials);self.assertFalse(any(e.startswith('create-') for e in events))

    def test_complete_promotion_keeps_db_ids_and_attachments_and_closes_materials(self):
        owner,events,materials,db,auth=self.fixture();ids=owner.report()['databaseIds'];attachments=dict(owner.attachments)
        result=self.promote(owner,db,auth)
        self.assertTrue(result['servicesReady']);self.assertFalse(result['deploymentReady']);self.assertFalse(result['admissionOpen'])
        self.assertEqual(result['databaseIds'],ids)
        self.assertTrue(all(owner.attachments[role] is value for role,value in attachments.items()))
        self.assertEqual([e for e in events if e.startswith('send-')],['send-edge','send-identity','send-agent','send-api'])
        self.assertTrue(all(value.closed for value in materials));self.assertEqual(owner.materials,[])
        self.assertLess(events.index('phase-services-starting'),events.index('material-read'))
        with self.assertRaisesRegex(ValueError,'LIVE_OWNER_REQUIRED'):self.promote(owner,db,auth)

    def test_promotion_publishes_completed_health_before_returning(self):
        owner,events,materials,db,auth=self.fixture();observed=[]
        def checked(value):
            observed.append(copy.deepcopy(value))
            if value['servicesReady']:
                self.assertEqual(owner.phase.value['phase'],'services-ready')
                self.assertEqual(owner.journal.snapshot['status'],'ready')
                self.assertTrue(all(material.closed for material in materials))
        owner.lifecycle_callback=checked
        result=self.promote(owner,db,auth)
        self.assertEqual([v['servicesReady'] for v in observed],[False,True])
        self.assertEqual(observed[-1],result)

    def test_failed_promotion_does_not_notify_complete_service_health(self):
        owner,events,materials,db,auth=self.fixture('health');observed=[]
        owner.lifecycle_callback=lambda value:observed.append(copy.deepcopy(value))
        with self.assertRaisesRegex(ValueError,'SYNTHETIC_HEALTH_FAILURE'):self.promote(owner,db,auth)
        self.assertEqual([v['servicesReady'] for v in observed],[False])
        self.assertEqual(owner.phase.value['phase'],'stopped')

    def test_verified_services_can_take_over_five_minutes_together(self):
        owner, _, _, db, authenticate = self.fixture()
        elapsed = [0]
        reports = []
        owner.promotion_health_callback = lambda r: reports.append((elapsed[0], r))
        original = owner._start_service
        def measured(*args):
            elapsed[0] += 90
            return original(*args)
        owner._start_service = measured
        with patch.object(O.time, 'monotonic', side_effect=lambda: elapsed[0]):
            self.assertTrue(self.promote(owner, db, authenticate)['servicesReady'])
        self.assertEqual([t for t, _ in reports], [90, 180, 270, 360])
        for _, report in reports:
            self.assertEqual(report['status'], 'staged-services-starting')
            self.assertFalse(report['servicesReady'] or report['admissionOpen'])

    def test_failed_probe_does_not_renew_its_budget_or_report_progress(self):
        owner, _, _, db, authenticate = self.fixture('health')
        roles = []
        owner.promotion_health_callback = lambda _: roles.append(set(owner.phase.value['containers']))
        with self.assertRaisesRegex(ValueError, 'SYNTHETIC_HEALTH_FAILURE'):
            self.promote(owner, db, authenticate)
        self.assertEqual(roles, [set(P.ROLES) | {'edge'}, set(P.ROLES) | {'edge', 'identity'}])
        self.assertEqual(owner.phase.value['phase'], 'stopped')

    def test_one_stalled_service_expires_and_absolute_lease_caps_each_budget(self):
        owner, _, _, db, authenticate = self.fixture()
        elapsed = [0]
        calls = []
        owner.promotion_health_callback = lambda report: calls.append(report)
        original = owner._start_service
        def late(*args):
            elapsed[0] += 301
            return original(*args)
        owner._start_service = late
        with patch.object(O.time,'monotonic',side_effect=lambda: elapsed[0]):
            with self.assertRaisesRegex(ValueError,'STAGED_STARTUP_DEADLINE_EXCEEDED'):
                self.promote(owner,db,authenticate)
        self.assertFalse(calls)
        expiry=owner.phase.value['expiresAt']
        with patch.object(O.time,'time',return_value=expiry-8), patch.object(O.time,'monotonic',return_value=50):
            self.assertEqual(owner._promotion_deadline(),58)

    def test_each_failure_stays_closed_stops_owned_resources_and_cannot_replay(self):
        for fail in ('create-unknown','send-unknown','health','revoke'):
            with self.subTest(fail=fail):
                owner,events,materials,db,auth=self.fixture(fail)
                with self.assertRaises(Exception):self.promote(owner,db,auth)
                self.assertEqual(owner.phase.value['phase'],'stopped')
                self.assertFalse(owner.attachments);self.assertFalse(owner.materials)
                self.assertTrue(all(value.closed for value in materials))
                sent=[e for e in events if e.startswith('send-')]
                with self.assertRaisesRegex(ValueError,'LIVE_OWNER_REQUIRED'):self.promote(owner,db,auth)
                self.assertEqual(sent,[e for e in events if e.startswith('send-')])

    def test_reconstructed_owner_cannot_resume_or_dispatch_promotion(self):
        owner,events,materials,db,auth=self.fixture();owner.attachments={}
        with self.assertRaisesRegex(ValueError,'LIVE_OWNER_REQUIRED'):self.promote(owner,db,auth)
        self.assertFalse(materials)

    def test_process_change_refuses_promotion(self):
        owner,events,materials,db,auth=self.fixture();owner.pid=-1
        with self.assertRaisesRegex(ValueError,'PROCESS_CHANGED'):self.promote(owner,db,auth)
        self.assertFalse(materials)

    def test_maintenance_callback_promotes_within_same_owner_then_stops_cleanly(self):
        owner,events,materials,db,auth=self.fixture();stop=threading.Event();calls=[]
        owner.start=lambda:owner.report()
        def maintenance(current):
            self.assertIs(current,owner);calls.append(current.report()['databaseIds'])
            self.promote(current,db,auth);stop.set()
        result=owner.serve(stop,maintenance=maintenance)
        self.assertEqual(len(calls),1)
        self.assertEqual(result['status'],'staged-owner-stopped')
        self.assertFalse(result['operationFailed']);self.assertTrue(result['stopConfirmed'])
        self.assertEqual(owner.phase.value['promotion']['databaseIds'],calls[0])

    def test_maintenance_failure_with_stop_signal_is_not_converted_to_success(self):
        owner,events,materials,db,auth=self.fixture();stop=threading.Event()
        owner.start=lambda:owner.report()
        def maintenance(current):stop.set();raise RuntimeError('SYNTHETIC_MIGRATION_RESULT_UNKNOWN')
        result=owner.serve(stop,maintenance=maintenance)
        self.assertEqual(result['status'],'staged-owner-failed');self.assertTrue(result['operationFailed'])
        self.assertTrue(result['stopConfirmed']);self.assertIsNone(owner.phase.value['promotion'])
        self.assertFalse(any(e.startswith('send-') for e in events))


if __name__=='__main__':unittest.main()
