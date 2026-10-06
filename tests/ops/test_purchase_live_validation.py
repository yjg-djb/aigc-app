"""Actual continuation constructor/grant/completion/admission with host fixtures.

Docker/systemd, HTTP/SQL transport, credentials and HostInputs are explicit
fixtures. Session/journal, backup authentication, phase checks, claims and the
already-selected path execute production code. No remote acceptance is implied.
"""
import copy
import json
from pathlib import Path
import types
import unittest

import test_purchase_phase_boundary as F
import test_purchase_edge_repair as Edge
import test_purchase_stop as Stop

N = Stop.load(Stop.ROOT / 'ops/designer-orders/purchase-live-validation.py')
R = Edge.R
A = Stop.load(Stop.ROOT / 'ops/designer-orders/purchase-admission.py')


class ContinuationTests(F.PhaseTests):
    def setUp(self):
        original = Stop.FIX.JournalTests.setUp
        def baseline(owner):
            original(owner)
            owner.initial['revision'] = 287
            owner.progress.value = copy.deepcopy(owner.initial)
            owner.path.write_bytes(Stop.FIX.J.canonical(owner.initial))
            owner.options.update(baseline_revision=287, baseline_sha256=N.sha(owner.path.read_bytes()))
            owner.journal = Stop.FIX.J.PurchaseJournal(owner.common, owner.progress, **owner.options)
        self.patch(Stop.FIX.JournalTests, 'setUp', baseline)
        super().setUp()
        old = self.completion()
        old.finish(); old.switch.recover()
        self.patch(F.F.M.S, 'PurchaseSwitch', type(old.switch))
        # Construct an earlier failed edge repair using the real switch records.
        Edge.RepairSwitchTests.configure(self, old.switch)
        self.switch.select(); self.switch.start(); self.switch.recover()
        self.current['revision'] = 3235
        self.mutations.clear()
        self.patch(N, 'STATE_SHA', N.sha(self.switch.new_state.RUNTIME.canonical(self.current) + b'\n'))
        self.patch(N, 'TEMPLATE_SHA', self.current['runtimeTemplateSha256'])
        self.patch(R, 'FOLDER', self.repair.folder.name)
        self.patch(N, 'SOURCE_COMMIT', 'a' * 40)
        self.patch(N, 'PATCH_SHA', {'fixture': 'b' * 64})
        self.now.update(uptime=5000, wall=5900)
        I = types.SimpleNamespace(MANIFEST=old.switch.record['afterManifestSha256'],
            RECEIPT_SHA=N.sha(self.raw), IMAGE=self.plan['image'], BASELINE=self.session.baseline,
            CONFIGURATION=self.config, IDENTITIES={k:self.scope[k] for k in ('databaseIdentity','identityDatabaseIdentity')},
            D=types.SimpleNamespace(SOURCE=self.scope['deliverySha256']), R=F.F.M.S.R)
        clock_algorithm = I.R.algorithm
        def algorithm(name):
            value = clock_algorithm(name)
            if name == 'proof-window': value.clock = lambda: self.now.copy()
            return value
        self.patch(I.R, 'algorithm', algorithm)
        self.original = types.SimpleNamespace(CONTROLLER_SHA='c' * 64)
        records={n:self.common.read(self.root/('purchase-'+n+'.json'),mode=0o400) for n in Edge.CW.NAMES}
        binding=dict(controllerSha256=self.original.CONTROLLER_SHA,
            sessionSha256=N.sha(records['session']), planSha256=self.journal.plan_sha,
            records={n:N.sha(b) for n,b in records.items()},progressSha256=N.sha(self.path.read_bytes()),
            image=I.IMAGE,manifestSha256=I.MANIFEST,receiptSha256=I.RECEIPT_SHA,purpose='complete-installed-purchase-only')
        self.write(self.root/'purchase-completion-window.json',dict(format='ido-purchase-completion-window-v1',
            binding=binding,started={**self.now,'uptime':1,'wall':901},windowSeconds=1800))
        self.write(self.repair.folder/'window.json',dict(format='ido-purchase-edge-repair-window-v1',
            binding={'fixture':True},started={**self.now,'uptime':2000,'wall':2900},windowSeconds=1800))
        self.patch(N,'PRIOR_SHA',{n:N.sha((self.repair.folder/(n+'.json')).read_bytes()) for n in N.PRIOR_SHA})
        self.inputs_closed=False
        owner=self
        def host_inputs(C,verify,*,plan_sha256):
            self.assertIs(C,self.common);self.assertTrue(verify());self.assertEqual(plan_sha256,self.journal.plan_sha)
            inputs=types.SimpleNamespace(C=C,files=self.target_files,progress=self.progress,receipt=self.raw,
                session=None,web_read=F.F.F.D.DerivationTests.web.__getitem__,credentials=lambda:None,
                previous_workers=lambda:self.worker_stopped)
            inputs.lease=lambda:self.journal.assert_lease()
            inputs.delivery=old.switch.delivery
            def bind(session):
                self.assertEqual(session.record,self.session.record)
                inputs.session=session
                return session.assert_lease()
            inputs.bind_session=bind
            inputs.close=lambda:setattr(owner,'inputs_closed',True)
            return inputs
        I.HostInputs=host_inputs
        self.host_key.check=lambda:True
        I.K=types.SimpleNamespace(HostKey=lambda C:self.host_key)
        self.E=types.SimpleNamespace(I=I,P=F.F.M.P,F=F.F.M,A=A,load=lambda name:Edge.CW)
        self.patch(self.E.P.S.R,'CurrentRuntime',lambda C:self.runtime)
        # Restore real class after the base fixture's constructor intercept.
        base=type(old.switch)
        self.patch(self.E.F.S,'PurchaseSwitch',base)
        original_init=base.__init__
        def initialized(s,*args,**kwargs):
            original_init(s,*args,**kwargs)
            s.gate.verify=lambda:False
        self.patch(base,'__init__',initialized)
        make=R.make_switch_class
        self.gate_dir=self.root/'candidate-admission';self.gate_dir.mkdir()
        def edge_class(S,repair):
            cls=make(S,repair)
            init=cls.__init__
            def setup(s,*args,**kwargs):
                init(s,*args,**kwargs)
                s.reader.read=lambda:copy.deepcopy(s.new_state.validate(self.current,S.R.ID,S.R.AUTHORITY))
                s.gate.DIRECTORY=self.gate_dir
                s.gate.verify=lambda:(self.gate_dir/'open.json').exists()
                H=s.probes.H
                replies={H.API:(200,json.dumps(dict(ok=True,schemaCompatible=True,databaseSchemaVersion=s.manifest['schema'],
                    releaseSha=s.template['compose']['services']['api']['environment']['APP_RELEASE_SHA'])).encode()),
                    H.AGENT:(200,b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}'),
                    H.ACCOUNT:(503,b'closed'),'/manage/':(200,s.files['management-web/index.html'])}
                for realm in H.REALMS:
                    replies['/mobile-candidate/auth/realms/'+realm+'/.well-known/openid-configuration']=(200,
                        json.dumps(dict(issuer='https://'+H.HOST+'/mobile-candidate/auth/realms/'+realm)).encode())
                s.probes.request=replies.__getitem__
                s.ready=lambda:self.healthy and s.probes.ready()
                # SQL result is external; execute the actual readback source,
                # state and container ownership guards before returning it.
                def readback():
                    source,state=s.probes.database_source()
                    self.assertEqual(source['containerId'],self.current['resources']['container']['app-db'])
                    return dict(state='target' if self.target_schema else 'source',
                        databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)
                s.purchase_readback=readback
                s.transition.transition_candidate=lambda *a:self.fail('no state transition allowed')
                s.units.select_candidate=lambda:self.fail('no unit mutation allowed')
                self.switch=s
            cls.__init__=setup
            return cls
        self.patch(R,'make_switch_class',edge_class)
        worker_state=self.E.F.P.R.W.container_state
        self.patch(self.E.F.P.R.W,'container_state',lambda *a:{**worker_state(*a),'ExitCode':0,'OOMKilled':False,'Error':''})
        runtime,_=self.runtime.public_files()
        self.backup_module.SOURCES={short:(role,spec['environment']['POSTGRES_USER'],spec['environment']['POSTGRES_DB'],spec['image'])
            for role,short in (('app-db','app'),('identity-db','identity'))
            for spec in [runtime['template']['compose']['services'][role]]}
        for short in ('app','identity'):
            p=self.backup_folder/(short+'-restore-boundary.json');v=json.loads(p.read_bytes())
            v['image']=self.backup_module.SOURCES[short][3];self.write(p,v)
        self.before={p:p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        self.W,self.N=N.make_classes(R)
        self.patch(A,'P',self.E.F.PH)
        admission_init=A.Admission.__init__
        def admission(a,*args):
            admission_init(a,*args)
            H=a.H;s=a.switch
            replies={H.API:(200,json.dumps(dict(ok=True,schemaCompatible=True,databaseSchemaVersion=s.manifest['schema'],
                releaseSha=s.template['compose']['services']['api']['environment']['APP_RELEASE_SHA'])).encode()),
                H.AGENT:(200,b'{"status":"ok","dependencies":[{"name":"postgres","status":"ok","detail":null}]}'),
                H.ACCOUNT:(401,b'authentication-required'),'/manage/':(200,s.files['management-web/index.html'])}
            for realm in H.REALMS:
                replies['/mobile-candidate/auth/realms/'+realm+'/.well-known/openid-configuration']=(200,
                    json.dumps(dict(issuer='https://'+H.HOST+'/mobile-candidate/auth/realms/'+realm)).encode())
            a.request=replies.__getitem__
        self.patch(A.Admission,'__init__',admission)

    def systemctl(self,args,**kwargs):
        if args[1]=='is-active':return b'active'
        result=Edge.RepairSwitchTests.systemctl(self,args,**kwargs)
        if hasattr(self,'containers'):
            if args[1]=='start':self.materialize()
            if args[1]=='stop':self.containers.clear();self.networks.clear()
        return result

    def continuation(self):
        return self.N(self.original,self.E,self.common,lambda:True,self.session.directory,
            self.backup_module,self.repair.files,self.stages.append)

    def originals_unchanged(self):
        for p,b in self.before.items():self.assertEqual(p.read_bytes(),b,p.name)

    def test_full_constructor_and_run_open_with_rendered_inventory(self):
        c=self.continuation()
        self.assertFalse(c.new_folder.exists())
        result=c.run()
        self.assertEqual(result['status'],'purchase-service-live')
        self.assertTrue(result['admissionOpened'])
        self.assertFalse(result['installationRerun'] or result['runtimeSelectionRerun'] or result['paymentTested'])
        self.assertEqual(self.mutations,['start']);self.assertEqual(self.current['revision'],3235)
        self.assertTrue((c.new_folder/'admission-complete.json').exists())
        self.assertTrue(self.inputs_closed);self.originals_unchanged()
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.continuation()

    def test_real_health_failure_stops_once_and_preserves_original_claims(self):
        c=self.continuation();self.healthy=False
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):c.run()
        self.assertEqual(self.mutations,['start','stop'])
        self.assertFalse((self.gate_dir/'open.json').exists())
        self.assertTrue((c.new_folder/'service-stop-dispatch.json').exists())
        self.originals_unchanged()

    def test_changed_owner_prevents_grant_and_start(self):
        c=self.continuation();self.current['revision']+=1
        with self.assertRaisesRegex(ValueError,'SELECTED_STATE_CHANGED'):c.run()
        self.assertEqual(self.mutations,[]);self.assertFalse(c.new_folder.exists())

    def test_corrupt_backup_refuses_constructor_before_new_grant(self):
        p=self.backup_folder/'app.dump.aesgcm';p.chmod(0o600);p.write_bytes(b'corrupt');p.chmod(0o400)
        with self.assertRaises(ValueError):self.continuation()
        self.assertTrue(self.inputs_closed);self.assertEqual(self.mutations,[])
        self.assertFalse((self.root/N.FOLDER).exists())

    def test_old_record_change_refuses_without_new_grant(self):
        p=self.repair.folder/'service-stop-dispatch.json';p.chmod(0o600);p.write_bytes(b'{}');p.chmod(0o400)
        with self.assertRaisesRegex(ValueError,'PRIOR_REPAIR_RECORD_CHANGED'):self.continuation()
        self.assertEqual(self.mutations,[]);self.assertFalse((self.root/N.FOLDER).exists())

    def test_expired_new_window_allows_stop_only_and_cannot_renew(self):
        c=self.continuation();c.window.issue();raw=c.window.path.read_bytes()
        self.now['uptime']+=1800;self.now['wall']+=1800
        with self.assertRaisesRegex(ValueError,'WINDOW_EXPIRED'):c.window.check(c.window.stop,'start')
        self.assertTrue(c.window.check(c.window.stop,'stop'))
        with self.assertRaises(ValueError):c.window.issue()
        self.assertEqual(c.window.path.read_bytes(),raw);self.originals_unchanged()


for name in F.PhaseTests.__dict__:
    if name.startswith('test_') and name not in ContinuationTests.__dict__:setattr(ContinuationTests,name,None)


if __name__=='__main__':unittest.main()
