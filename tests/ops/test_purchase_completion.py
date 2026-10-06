"""Actual phase composition/claims/backup rereads; explicit systemd/Docker fixtures.

Backup envelopes use an HMAC test cipher, not production AES-GCM/systemd creds.
HTTP/SQL readiness is injected; Phase70 separately covers its real providers.
"""
import copy
import hashlib
import hmac
import json
import types
import unittest

import test_purchase_switch as F

M=F.F.load(F.F.ROOT/'ops/designer-orders/purchase-completion.py')


class CompletionTests(unittest.TestCase):
    setUpClass=classmethod(F.SwitchTests.setUpClass.__func__)
    tearDown=F.SwitchTests.tearDown
    new=F.SwitchTests.new
    make=F.SwitchTests.make
    patch=F.SwitchTests.patch
    command=F.SwitchTests.command
    systemctl=F.SwitchTests.systemctl
    inspect=F.SwitchTests.inspect

    def write(self,path,value):
        if path.exists():path.unlink()  # Disposable fixture records only.
        self.common.write_new(path,self.common.canonical(value),0o400)

    def setUp(self):
        F.SwitchTests.setUp(self)
        self.patch(M,'S',F.M)
        read=self.common.read
        def bounded_read(path,limit=None,*,mode=None):
            raw=read(path,mode=mode)
            if limit is not None:self.assertLessEqual(len(raw),limit)
            return raw
        self.common.read=bounded_read
        self.sources_ok=self.env_ok=self.writers_ok=self.auth_ok=self.worker_stopped=True
        self.db_present=self.reader_present=False
        self.restore_leftover=False
        self.backup_checks=0
        self.stage_calls=[]
        # Bind a real original frozen plan/journal to a structurally valid receipt.
        scope={**self.scope,'stopIntentSha256':M.P.F.B.digest(self.stop.read(self.stop.intent))}
        scope_sha=M.P.F.B.digest({'format':'ido-designer-backup-scope-v1',**scope})
        run='3'*32;key=b'k'*32
        self.backup_module=types.SimpleNamespace(LIMIT=1024,DOCKER=['docker'],
            SOURCES={k:('', '', '', 'sha256:'+'9'*64) for k in ('app','identity')},
            command=lambda *args,**kwargs:b'leftover' if self.restore_leftover else b'')
        def decrypt(raw,actual_key,aad):
            self.backup_checks+=1
            if not hmac.compare_digest(raw[:32],hmac.digest(actual_key,aad+raw[32:],'sha256')):
                raise ValueError('FIXTURE_ARCHIVE_AUTHENTICATION_FAILED')
            return raw[32:]
        self.backup_module.decrypt=decrypt
        self.host_key=types.SimpleNamespace(decrypt=lambda raw:key if raw==b'synthetic-sealed-key' else b'')
        folder=self.root/'designer-backups'/run
        folder.mkdir(parents=True,mode=0o700)
        self.common.write_new(folder/'key.credential',b'synthetic-sealed-key',0o400)
        receipt=dict(format='ido-designer-restored-backup-v1',scopeSha256=scope_sha,run=run,databases={})
        for role,short,idkey in [('app-db','app','databaseIdentity'),('identity-db','identity','identityDatabaseIdentity')]:
            aad=M.P.F.E.canonical(dict(format='ido-designer-backup-envelope-v1',scopeSha256=scope_sha,run=run,role=role))
            raw=b'synthetic-dump-'+short.encode()+b'x'*100
            envelope=hmac.digest(key,aad+raw,'sha256')+raw
            self.common.write_new(folder/(short+'.dump.aesgcm'),envelope,0o400)
            row=dict(databaseIdentity=scope[idkey],archiveSha256=hashlib.sha256(envelope).hexdigest(),archiveBytes=len(envelope),
                sourceFingerprint='5'*64,restoredFingerprint='5'*64,afterFingerprint='5'*64)
            receipt['databases'][role]=row
            self.write(folder/(short+'-verified.json'),dict(scopeSha256=scope_sha,run=run,role=role,proof=row))
            self.write(folder/(short+'-restore-boundary.json'),dict(name='ido-management-restore-'+run+'-'+short,
                image='sha256:'+'9'*64,run=run,scopeSha256=scope_sha))
        self.write(folder/'scope.json',dict(scope=scope,scopeSha256=scope_sha));self.write(folder/'receipt.json',receipt)
        self.backup_folder=folder
        boundary=dict(format='ido-designer-backup-intent-v1',scopeSha256=scope_sha,scope=scope)
        self.write(self.root/'purchase-backup-intent.json',boundary)
        self.write(self.root/'purchase-backup-complete.json',dict(boundary=boundary,receipt=receipt))
        self.plan.update(backupSha256=M.P.F.B.digest(receipt),restoreReceiptSha256=M.P.F.B.digest(receipt))
        self.progress.value=copy.deepcopy(self.initial);self.path.write_bytes(self.common.canonical(self.initial))
        opts={k:v for k,v in self.options.items() if k!='plan_sha256'}
        self.journal=M.P.F.J.PurchaseJournal(self.common,self.progress,**opts,plan_sha256=M.S.H.plan_sha(self.plan))
        intent=dict(planSha256=self.journal.plan_sha,stage='purchase-intent')
        self.journal.compare_and_set(None,intent)
        self.journal.compare_and_set(intent,dict(planSha256=self.journal.plan_sha,stage='purchase-complete'))
        frozen=dict(format='ido-purchase-frozen-plan-v1',scope=scope,baseline=opts,plan=self.plan,planSha256=self.journal.plan_sha)
        self.write(self.root/'purchase-plan.json',frozen)
        s=M.P.PurchaseSession.__new__(M.P.PurchaseSession)
        s.C,s.progress,s.resources=self.common,self.progress,None
        self.stages=[];s.report=self.stages.append
        s.scope,s.configuration_sha,s.directory=copy.deepcopy(self.scope),self.config,'/verified/purchase'
        s.baseline,s.window,s.runtime,s.stop=opts,1800,self.runtime,self.stop
        s.verify_sources=lambda:self.sources_ok
        s.path=self.root/'purchase-session.json'
        s.record=dict(format='ido-purchase-session-v1',scope=s.scope,baseline=opts,
                      configurationSha256=self.config,sourceDirectory=s.directory,windowSeconds=1800)
        self.write(s.path,s.record)
        def old_only(*args):raise AssertionError('old-only provider used after retirement')
        s.flow=M.P.F.PurchaseFlow(self.common,self.progress,scope,**opts,configuration_sha256=self.config,
            stopped=old_only,environment=old_only,previous_worker=old_only)
        self.session=s
        # Actual takeover spec and claim reconstruction, with pinned DB image fixtures.
        base_inspect=self.common.inspect
        images=json.loads((F.F.ROOT/'tests/fixtures/mobile-candidate-docker-inspect.json').read_text())['images']
        runtime,files=self.runtime.public_files()
        self.volume_by_name={v['name']:v for v in runtime['template']['volumes'].values()}
        def inspect(kind,identifier):
            for role in ('app-db','identity-db'):
                if kind=='image' and identifier==runtime['template']['compose']['services'][role]['image']:
                    value=copy.deepcopy(images[role]);value['Id']=identifier;return value
            if kind=='volume':
                v=self.volume_by_name[identifier]
                return dict(Name=identifier,Driver='local',Scope='local',Options={},Labels=v['labels'])
            return base_inspect(kind,identifier)
        self.common.inspect=inspect
        self.common.docker=self.docker
        launcher='release/'+M.S.R.ID+'/service-start.sh'
        resources=M.P.PurchaseDatabaseTakeover(self.common,s,lambda:True,lambda:True,runtime['template'],
            str(M.S.R.ROOT/launcher),M.S.R.sha(files[launcher]),scope_sha,M.forbidden,M.forbidden)
        self.purchase_resources=resources
        bindings={}
        for index,role in enumerate(resources.ROLES,7):
            spec=resources.specs[role];binding={**spec,'containerId':str(index)*64};bindings[role]=binding
            for suffix,value in [('create',dict(format='ido-designer-database-create-v1',spec=spec)),
                                 ('binding',binding),('start',dict(format='ido-designer-database-start-v1',binding=binding))]:
                self.write(resources.path(role,suffix),value)
        b=bindings['app-db'];env=dict(x.split('=',1) for x in b['environment'])
        worker=M.P.F.W.PurchaseWorker(self.common,self.journal,self.plan,
            dict(containerId=b['containerId'],image=b['image'],user=env['POSTGRES_USER'],database=env['POSTGRES_DB']),
            s.directory,s.verify_sources,lambda:True)
        worker.binding={**worker.spec,'containerId':'9'*64}
        for suffix,value in [('create',dict(format='ido-purchase-worker-create-v1',spec=worker.spec)),
                             ('binding',worker.binding),('dispatch',dict(format='ido-purchase-worker-dispatch-v1',binding=worker.binding))]:
            self.write(worker.path(suffix),value)
        self.write(self.root/'purchase-database-retirement.json',dict(format='ido-purchase-database-retirement-v1',
            planSha256=self.journal.plan_sha,bindingsSha256=M.P.F.B.digest(bindings),workerBindingSha256=M.P.F.B.digest(worker.binding)))
        self.patch(M.P.R.W,'container_state',lambda *args:dict(Status='exited' if self.worker_stopped else 'running',
            Running=not self.worker_stopped,Restarting=False,Paused=False))
        original=M.S.PurchaseSwitch
        def switch(*args,**kwargs):
            value=original(*args,**kwargs)
            value.clock.clock=lambda:self.now.copy();value.gate.verify=lambda:self.target_open
            value.reader.read=lambda:copy.deepcopy(value.reader.states[
                'before' if self.current['runtimeTemplateSha256']==M.S.R.TEMPLATE else 'after'].validate(self.current,M.S.R.ID,M.S.R.AUTHORITY))
            def transition(guard):
                guard()
                if self.current['runtimeTemplateSha256']==M.S.R.TEMPLATE:
                    self.current['runtimeTemplateSha256']=value.record['afterTemplateSha256'];self.current['revision']+=1
                guard();return True
            value.transition=types.SimpleNamespace(transition_candidate=transition)
            value.ready=lambda:self.healthy
            value.purchase_readback=lambda:dict(state='target',databaseIdentity=self.plan['databaseIdentity'],admissionOpened=False)
            self.switch=value
            return value
        self.patch(M.S,'PurchaseSwitch',switch)

    def docker(self,args,**kwargs):
        if 'schema-readback' in ' '.join(args):return b'reader' if self.reader_present else b''
        if any(arg.startswith('id=') for arg in args):return b'old-db' if self.db_present else b''
        return b''

    def options_for_completion(self):
        def authorize(action,*args):self.stage_calls.append(action);return self.auth_ok
        return dict(receipt_raw=self.raw,receipt_sha256=M.S.D.sha(self.raw),web_read=F.D.DerivationTests.web.__getitem__,
            manifest_sha256=M.S.D.sha(self.target_files['ai-deployment-manifest.json']),authorize=authorize,
            environment=lambda *args:self.env_ok,other_writers=lambda *args:self.writers_ok)

    def completion(self,**extra):
        return M.PurchaseCompletion(self.session,self.backup_module,self.host_key,lambda:None,
                                    **self.options_for_completion(),**extra)

    def test_finish_and_resume_reuses_plan_backup_and_dispatch(self):
        before=self.progress.value.copy()
        value=self.completion();result=value.finish();revision=self.current['revision']
        resumed=self.completion();self.assertEqual(resumed.finish(),result)
        self.assertEqual(result['status'],'purchase-ready-closed');self.assertFalse(result['releaseReady'])
        self.assertEqual(self.mutations.count('start'),1);self.assertEqual(self.current['revision'],revision)
        self.assertEqual(self.progress.value,before);self.assertGreater(self.backup_checks,0)

    def test_previous_upgrade_records_are_preserved_through_finish_and_resume(self):
        legacy={name:b'{"previous-upgrade":"preserve"}' for name in
            ['designer-backup-intent.json','designer-backup-complete.json']+
            ['designer-database-'+role+'-'+suffix+'.json' for role in ('app-db','identity-db')
             for suffix in ('create','binding','start')]}
        for name,raw in legacy.items():self.common.write_new(self.root/name,raw,0o400)
        result=self.completion().finish()
        self.assertEqual(self.completion().finish(),result)
        self.assertEqual(legacy,{name:(self.root/name).read_bytes() for name in legacy})
        for role,spec in self.purchase_resources.specs.items():
            self.assertEqual(spec['name'],'ido-purchase-maintenance-'+self.common.ID+'-'+role)

    def test_missing_purchase_claim_cannot_fall_back_to_designer_record(self):
        for name in ('purchase-backup-complete.json','purchase-database-app-db-binding.json'):
            path=self.root/name;raw=path.read_bytes()
            legacy=self.root/name.replace('purchase-','designer-',1)
            self.common.write_new(legacy,raw,0o400)
            path.unlink()
            with self.subTest(name=name),self.assertRaises(FileNotFoundError):self.completion()
            self.common.write_new(path,raw,0o400)
        self.assertEqual(self.mutations,[])

    def test_archive_tamper_and_leftover_restore_block_selection(self):
        self.restore_leftover=True
        with self.assertRaises(ValueError):self.completion()
        self.restore_leftover=False
        (self.backup_folder/'app.dump.aesgcm').chmod(0o600)
        (self.backup_folder/'app.dump.aesgcm').write_bytes(b'corrupt')
        (self.backup_folder/'app.dump.aesgcm').chmod(0o400)
        with self.assertRaises(ValueError):self.completion()
        self.assertEqual(self.mutations,[])

    def test_foreign_or_changed_original_claims_refused(self):
        for name in ('purchase-worker-binding.json','purchase-database-app-db-start.json','purchase-stop-dispatch.json'):
            path=self.root/name;raw=path.read_bytes();self.write(path,{'wrong':True})
            with self.subTest(name=name),self.assertRaises((ValueError,KeyError)):self.completion()
            path.unlink();self.common.write_new(path,raw,0o400)
        self.assertEqual(self.mutations,[])

    def test_live_installer_or_remaining_database_blocks_switch(self):
        for name in ('worker_stopped','db_present'):
            setattr(self,name,name=='db_present')
            with self.subTest(name=name),self.assertRaises(ValueError):self.completion()
            setattr(self,name,name=='worker_stopped')
        self.reader_present=True
        with self.assertRaises(ValueError):self.completion().finish()
        self.assertEqual(self.mutations,[])

    def test_providers_and_sources_refuse_without_mutation(self):
        for name in ('sources_ok','auth_ok','env_ok','writers_ok'):
            setattr(self,name,False)
            with self.subTest(name=name),self.assertRaises(ValueError):self.completion()
            setattr(self,name,True)
        self.assertEqual(self.mutations,[])

    def test_expired_original_window_allows_only_explicit_owned_stop(self):
        self.completion().finish();self.now.update(uptime=1901,wall=2801)
        with self.assertRaises(ValueError):self.completion()
        self.auth_ok=False
        with self.assertRaises(ValueError):self.completion(action='stop')
        self.auth_ok=True
        value=self.completion(action='stop');result=value.finish(stop=True)
        self.assertEqual(result['status'],'purchase-candidate-stopped')
        self.assertEqual(self.mutations.count('stop'),1)
        self.assertIn('stop',self.stage_calls)

    def test_failed_health_uses_same_guard_to_stop_without_restart(self):
        self.healthy=False
        with self.assertRaisesRegex(RuntimeError,'CANDIDATE_STOPPED'):self.completion().finish()
        self.assertEqual((self.mutations.count('start'),self.mutations.count('stop')),(1,1))
        with self.assertRaises(ValueError):self.completion().finish()

    def test_running_readback_does_not_block_its_own_successor_guard(self):
        value=self.completion();value.finish()
        self.reader_present=True
        self.assertTrue(value.guard('start',value.plan,value.switch.record))
        # It still blocks any new selection/start interlock until cleaned up.
        with self.assertRaises(ValueError):value.released()

    def test_orchestrator_resume_skips_old_session_and_observes_existing_start(self):
        self.completion().finish()
        self.session.run=lambda *a,**k:self.fail('must not repeat installation')
        self.session.retire=lambda *a,**k:self.fail('must not repeat retirement')
        result=M.complete(self.session,self.backup_module,self.host_key,lambda _:None,lambda:None,**self.options_for_completion())
        self.assertEqual(result['status'],'purchase-ready-closed');self.assertEqual(self.mutations.count('start'),1)
        self.assertEqual(self.stages,['verify-service-switch','start-and-check-purchase-service'])

    def test_prepared_target_mismatch_blocks_session_before_stop(self):
        self.session.run=lambda *a,**k:self.fail('must not stop without delivery')
        self.target_files['management-web/index.html']=b'wrong'
        with self.assertRaises(ValueError):M.complete(self.session,self.backup_module,self.host_key,
            lambda _:None,lambda:None,**self.options_for_completion())

    def test_actual_session_constructor_rebinds_after_selection(self):
        self.completion().finish()
        self.patch(M.P.S.R,'CurrentRuntime',lambda _:self.runtime)
        def old_only(*args):raise AssertionError('old-only guard on successor')
        self.patch(self.runtime,'configuration',old_only)
        s=self.session
        resumed=M.P.PurchaseSession(self.common,self.progress,self.scope,**s.baseline,
            configuration_sha256=self.config,source_directory=s.directory,verify_sources=s.verify_sources,
            authorize=old_only,environment=old_only,other_writers=old_only,previous_worker=old_only)
        self.assertTrue(resumed.assert_lease())
        self.session=resumed
        self.assertEqual(self.completion().finish()['status'],'purchase-ready-closed')
        self.assertEqual(self.mutations.count('start'),1)

    def test_partial_selection_resumes_using_stage_guard(self):
        value=self.completion()
        value.switch.C.write_new(value.switch.intent,self.common.canonical(value.switch.record),0o400)
        unit=value.switch.U.UNITS[0]
        (self.units_root/(unit+'.d')/value.switch.U.DROPIN).write_bytes(value.switch.U.dropins(M.S.D.AFTER)[unit])
        self.assertEqual(self.completion().finish()['status'],'purchase-ready-closed')
        self.assertEqual(self.mutations.count('start'),1)

    def test_orchestrator_orders_install_retirement_and_switch(self):
        path=self.root/'purchase-database-retirement.json';raw=path.read_bytes();path.unlink()
        calls=[]
        self.session.run=lambda *a,**k:calls.append(('install',k['recover']))
        def retire(*args):
            calls.append(('retire',False));self.common.write_new(path,raw,0o400)
        self.session.retire=retire
        result=M.complete(self.session,self.backup_module,self.host_key,lambda _:None,lambda:None,
                          recover_install=True,**self.options_for_completion())
        self.assertEqual(calls,[('install',True),('retire',False)])
        self.assertEqual(result['status'],'purchase-ready-closed')
        self.assertEqual(self.stages,['verify-service-switch','start-and-check-purchase-service'])


if __name__=='__main__':unittest.main()
