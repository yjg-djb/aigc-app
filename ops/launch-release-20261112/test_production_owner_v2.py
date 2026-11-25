"""Production assembly, recovery wait and root evidence boundaries; no server."""
import json
import copy
import os
from pathlib import Path
import shutil
import tempfile
import types
import unittest
import uuid
from unittest.mock import patch, Mock

import maintenance_backup as B
import production_owner_maintenance as N
import production_owner_v2 as V
import production_owner_start as S
import production_backup_custody as Q
import test_production_journal_recovery as J


class RecoveryStatusTests(J.RootTests):
    # Inherit only fixture helpers; the runner selects these added tests by name.
    def test_pending_status_is_not_a_proof_and_can_be_polled(self):
        work,call,backup=self.prepare_backup();journal=call('recovery-export',self.receipt)
        for _ in range(3):self.assertEqual(call('recovery-status',self.receipt),b'PENDING')
        self.assertIsNone(work.proof);self.assertFalse(work.failed)
        proof=B.canonical(dict(backup=J.R.b64(J.T.signed(self.private,self.public,backup)),
                              journal=J.R.b64(J.T.signed(self.private,self.public,journal))))
        call('recovery-verify',proof)
        self.assertEqual(call('recovery-status',self.receipt),b'VERIFIED')
    def signed_handoff(self):
        work, call, backup = self.prepare_backup()
        journal = call('recovery-export', self.receipt)
        signed = B.canonical({
            'backup': Q.R.b64(J.T.signed(self.private, self.public, backup)),
            'journal': Q.R.b64(J.T.signed(self.private, self.public, journal)),
        })
        owner = types.SimpleNamespace(s={'operationId':work.operation},server=types.SimpleNamespace(
            ready={'databaseIds':dict(work.database_ids)}))
        state = {'resources':{'container':dict(work.database_ids)}}
        ctx = types.SimpleNamespace(backup_custody=work)
        return work, call, signed, owner, state, ctx

    def test_socket_turn_between_durable_proofs_and_final_live_check(self):
        import socket
        work, call, signed, owner, state, ctx = self.signed_handoff()
        stages, statuses, live_proofs = [], [], []
        def live(_):
            live_proofs.append(work.proof)
            return owner,state
        with patch.object(V,'live',side_effect=live):
            peer, guardian = socket.socketpair()
            self.addCleanup(peer.close);self.addCleanup(guardian.close)
            peer.settimeout(1);guardian.settimeout(1)
            steps = V.accept_recovery_steps(ctx, signed)
            for checkpoint in steps:
                stages.append(checkpoint)
                # Simulate the waiting owner's status at each guardian socket turn.
                peer.sendall(b'?')
                self.assertEqual(guardian.recv(1),b'?')
                status = call('recovery-status', self.receipt)
                guardian.sendall(status)
                statuses.append(peer.recv(16))
        self.assertIn('accept-journal-verified', stages)
        self.assertIn('accept-backup-proof-stored', stages)
        self.assertEqual(statuses, [b'PENDING'] * len(stages))
        self.assertEqual(live_proofs, [None, None])
        self.assertEqual(call('recovery-check',self.receipt),b'VERIFIED')

    def test_final_live_drift_poisoned_with_both_receipt_files_retained(self):
        work, call, signed, owner, state, ctx = self.signed_handoff()
        with patch.object(V,'live',side_effect=[(owner,state),ValueError('LIVE_CHANGED')]):
            with self.assertRaisesRegex(ValueError,'LIVE_CHANGED'):list(V.accept_recovery_steps(ctx,signed))
        self.assertTrue(work.failed)
        self.assertIsNone(work.proof)
        self.assertIsNotNone(work.journal_recovery.proof)
        self.assertTrue(work.output.read('recovery-receipt.json',16384))
        with self.assertRaises(ValueError):call('recovery-check',self.receipt)

    def test_cancelling_partial_pair_keeps_migration_closed(self):
        work, call, signed, owner, state, ctx = self.signed_handoff()
        with patch.object(V,'live',return_value=(owner,state)):
            steps=V.accept_recovery_steps(ctx,signed)
            for checkpoint in steps:
                if checkpoint=='accept-journal-verified':break
            self.assertIsNotNone(work.journal_recovery.proof)
            self.assertIsNone(work.proof)
            steps.close()
        self.assertTrue(work.failed)
        with self.assertRaises(ValueError):call('recovery-status',self.receipt)

    def test_duplicate_verify_during_joint_acceptance_fails_closed(self):
        work, call, signed, owner, state, ctx = self.signed_handoff()
        with patch.object(V,'live',return_value=(owner,state)):
            steps=V.accept_recovery_steps(ctx,signed)
            next(steps);next(steps)
            with self.assertRaises(ValueError):call('recovery-verify', signed)
            with self.assertRaises(ValueError):list(steps)
        self.assertIsNone(work.proof)
        self.assertTrue(work.failed)
    def test_pending_requires_both_exported_envelopes(self):
        _,call,_=self.prepare_backup()
        with self.assertRaisesRegex(ValueError,'STATUS_ORDER'):call('recovery-status',self.receipt)
    def test_status_wrong_backup_poisoned(self):
        work,call,_=self.prepare_backup();call('recovery-export',self.receipt)
        with self.assertRaisesRegex(ValueError,'STATUS_ORDER'):call('recovery-status',b'{}')
        self.assertTrue(work.failed)
    def test_status_backup_signature_alone_does_not_allow_continuation(self):
        work,call,backup=self.prepare_backup();call('recovery-export',self.receipt)
        call('verify',J.T.signed(self.private,self.public,backup))
        with self.assertRaisesRegex(ValueError,'PROOF_REQUIRED'):call('recovery-status',self.receipt)
    def test_owner_rejects_unrecognized_status(self):
        owner=types.SimpleNamespace(external_guard=lambda _:None,journal=types.SimpleNamespace(snapshot={}),
                                    phase=types.SimpleNamespace(value={'expiresAt': 1070}))
        def unexpected_status(mode, raw, state, *, expires_at):
            self.assertEqual(expires_at,1070)
            return b'UNKNOWN'
        keys=Q.OwnerKeys(types.SimpleNamespace(custody=unexpected_status),owner)
        with self.assertRaisesRegex(ValueError,'RECOVERY_STATUS'):keys.recovery_status({})


class WaitTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-v2-wait-',dir='/run');self.path=Path(self.temp.name)
        self.output=B.Directory(self.path);self.backup={'operationId':str(uuid.uuid4())}
        self.output.write('receipt.json',B.canonical(self.backup))
        self.package=types.SimpleNamespace(recheck=Mock())
        self.c=N.Continuation(self.package,None,None,self.backup,{'maintenance_backup':B,
            'production_backup_custody':Q,'production_business_continuation':None,'production_release_finish':None})
        self.owner=types.SimpleNamespace(check=Mock())
        self.keys=types.SimpleNamespace(export_recovery=Mock(return_value=b'backup-ciphertext'),
            export_full=Mock(return_value=b'journal-ciphertext'),recovery_status=Mock(side_effect=[False,False,True]),
            check_full=Mock(return_value=True))
    def tearDown(self):self.output.close();self.temp.cleanup()
    def test_real_file_export_waits_and_rechecks_full_proof(self):
        with patch.object(N.time,'sleep'):
            self.assertTrue(self.c.recover(self.owner,self.keys,self.path,self.backup))
        self.assertEqual(self.owner.check.call_count,3);self.keys.check_full.assert_called_once_with(self.backup)
        request=json.loads(self.output.read('recovery-request.json',65536))
        self.assertEqual(request['backupReceiptSha256'],B.sha(B.canonical(self.backup)))
        self.assertEqual(set(os.listdir(self.path)),{'receipt.json','backup-envelope.json','journal-envelope.json','recovery-request.json'})
    def test_cancellation_does_not_accept_or_loop(self):
        self.owner.check.side_effect=ValueError('STAGED_CANCELLED')
        with self.assertRaisesRegex(ValueError,'STAGED_CANCELLED'):
            self.c.recover(self.owner,self.keys,self.path,self.backup)
        self.keys.recovery_status.assert_not_called();self.keys.check_full.assert_not_called()
    def test_timeout_retains_export_and_never_grants_migration(self):
        with patch.object(N.time,'monotonic',side_effect=[0,N.RECOVERY_RECEIPT_WAIT_SECONDS+1]):
            with self.assertRaisesRegex(ValueError,'RECOVERY_WAIT_TIMEOUT'):
                self.c.recover(self.owner,self.keys,self.path,self.backup)
        self.keys.check_full.assert_not_called();self.assertTrue((self.path/'recovery-request.json').is_file())
    def test_status_true_still_requires_full_proof(self):
        self.keys.recovery_status.side_effect=None;self.keys.recovery_status.return_value=True
        self.keys.check_full.return_value=False
        with self.assertRaisesRegex(ValueError,'RECOVERY_UNVERIFIED'):
            self.c.recover(self.owner,self.keys,self.path,self.backup)
    def test_existing_export_refuses_retry(self):
        self.output.write('backup-envelope.json',b'existing')
        with self.assertRaises(FileExistsError):self.c.recover(self.owner,self.keys,self.path,self.backup)
        self.keys.recovery_status.assert_not_called()
    def test_changed_receipt_stops_before_export(self):
        with self.assertRaisesRegex(ValueError,'BACKUP_RECEIPT'):
            self.c.recover(self.owner,self.keys,self.path,dict(self.backup,changed=True))
        self.keys.export_recovery.assert_not_called()
    def test_closed_continuation_cannot_dispatch(self):
        self.c.close()
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.c(self.owner)


class CooperativeRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.owner=types.SimpleNamespace(s={'operationId':str(uuid.uuid4())},server=types.SimpleNamespace(ready={'databaseIds':{}}))
        self.state={'resources':{'container':{'app-db':{},'identity-db':{}}}}
        self.c=types.SimpleNamespace(backup_custody=Mock())
        def checked_accept(payload, ids, *, check_live):
            yield 'proof-pending'
            check_live()
            return Q.R.b64(b'VERIFIED')
        self.c.backup_custody.accept_steps.side_effect=checked_accept
    def test_export_yields_before_reading_materials(self):
        with patch.object(V,'live',return_value=(self.owner,self.state)),patch.object(V,'OwnerEvidence') as reader:
            steps=V.recovery_request_steps(self.c)
            self.assertEqual(next(steps),'export-source-verified');reader.assert_not_called();steps.close()
    def test_root_supplies_live_check_before_proof_publication(self):
        with patch.object(V,'live',return_value=(self.owner,self.state)) as live:
            steps=V.accept_recovery_steps(self.c,b'signed')
            self.assertEqual(next(steps),'accept-source-verified')
            self.assertEqual(next(steps),'proof-pending')
            self.assertEqual(live.call_count,1)
            with self.assertRaises(StopIteration) as result:next(steps)
            self.assertEqual(live.call_count,2)
            self.assertEqual(result.exception.value['status'],'independent-recovery-accepted')
    def test_post_proof_live_failure_never_returns_acceptance(self):
        with patch.object(V,'live',side_effect=[(self.owner,self.state),ValueError('LIVE_CHANGED')]):
            steps=V.accept_recovery_steps(self.c,b'signed');next(steps);next(steps)
            with self.assertRaisesRegex(ValueError,'LIVE_CHANGED'):next(steps)
        self.c.backup_custody.accept_steps.assert_called_once()
    def test_sync_acceptance_still_performs_both_live_checks(self):
        with patch.object(V,'live',return_value=(self.owner,self.state)) as live:
            self.assertEqual(V.accept_recovery(self.c,b'signed')['status'],'independent-recovery-accepted')
            self.assertEqual(live.call_count,2)


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-v2-evidence-',dir='/run')
        self.base=Path(self.temp.name);self.root=self.base/'owner';self.root.mkdir(mode=0o700);os.chown(self.root,65534,65534)
        self.reader=V.OwnerEvidence(self.root,65534)
        self.path=self.root/'record';self.path.write_bytes(b'original');self.path.chmod(0o400);os.chown(self.path,65534,65534)
    def tearDown(self):self.temp.cleanup()
    def test_exact_owner_private_bytes_and_stable_read(self):
        self.assertEqual(self.reader.read('record'),b'original');self.assertEqual(self.reader.read('record'),b'original')
    def test_replacement_refused_even_when_bytes_match(self):
        self.reader.read('record');self.path.rename(self.root/'old')
        self.path.write_bytes(b'original');self.path.chmod(0o400);os.chown(self.path,65534,65534)
        with self.assertRaisesRegex(ValueError,'EVIDENCE_CHANGED'):self.reader.read('record')
    def test_root_owned_evidence_is_not_owner_evidence(self):
        os.chown(self.path,0,0)
        with self.assertRaisesRegex(ValueError,'FILE'):self.reader.read('record')
    def test_symlink_refused(self):
        self.path.rename(self.root/'target');self.path.symlink_to('target')
        with self.assertRaises(OSError):self.reader.read('record')
    def test_hardlink_refused(self):
        os.link(self.path,self.root/'alias')
        with self.assertRaisesRegex(ValueError,'FILE'):self.reader.read('record')
    def test_wrong_directory_mode_refused(self):
        self.root.chmod(0o755)
        with self.assertRaisesRegex(ValueError,'DIRECTORY'):self.reader.read('record')
    def test_oversize_and_traversal_refused(self):
        with self.assertRaisesRegex(ValueError,'FILE'):self.reader.read('record',1)
        for member in ('../record','/etc/passwd'):
            with self.assertRaisesRegex(ValueError,'MEMBER'):self.reader.read(member)


class PackageTests(unittest.TestCase):
    def inputs(self):
        from test_production_assembly import AssemblyTests
        return AssemblyTests.owner_inputs(self)
    def sources(self):
        root=Path(S.__file__).parent
        return {**{n:(root/n).read_bytes() for n in ('staged_service_entry.py','maintenance_owner_channel.py')},
            **{target:(root/source).read_bytes() for target,source in V.SOURCE_MAP.items()}}
    def test_v2_capsule_contains_exact_production_dependency_set(self):
        newer,plan,configs,_=self.inputs();sources=self.sources()
        bundle=S.render_package(newer,plan,configs,sources,S.K.process(os.getpid()),business=True)
        capsule=json.loads(bundle['sources']['capsule.json'])
        self.assertEqual(capsule['format'],'ido-launch0149-owner-entry-v2')
        self.assertEqual(capsule['maintenance'],'selected_maintenance.py')
        self.assertEqual(set(bundle['sources']),set(sources)|{'capsule.json'})
        self.assertFalse(any(n.startswith(('test_','fixture')) for n in sources))
        self.assertEqual(sources['selected_maintenance.py'],(Path(S.__file__).parent/'production_owner_maintenance.py').read_bytes())
        self.assertIn(B.sha(bundle['sources']['capsule.json']),str(bundle['unitSelection']['configurations']))
    def test_v2_refuses_missing_dependency_or_test_adapter_member(self):
        newer,plan,configs,_=self.inputs();sources=self.sources()
        for member in V.SOURCE_MAP:
            reduced=dict(sources);del reduced[member]
            with self.assertRaisesRegex(ValueError,'ENTRY_SOURCES'):
                S.render_package(newer,plan,configs,reduced,{},business=True)
        sources['test_override.py']=b'pass'
        with self.assertRaisesRegex(ValueError,'ENTRY_SOURCES'):S.render_package(newer,plan,configs,sources,{},business=True)
    def test_v1_cannot_silently_include_business_sources(self):
        newer,plan,configs,_=self.inputs()
        with self.assertRaisesRegex(ValueError,'ENTRY_SOURCES'):S.render_package(newer,plan,configs,self.sources(),{})
    def test_context_rejects_legacy_entry_before_journal_provision(self):
        c=types.SimpleNamespace(owner_package={'sources':{'capsule.json':b'{"format":"ido-launch0149-owner-entry-v1"}'}})
        with self.assertRaisesRegex(ValueError,'V2_PACKAGE'):V.prepare_start(c,b'',None,None,authenticate_release=lambda _:True)
    def test_context_prevents_second_start(self):
        c=types.SimpleNamespace(owner_start=object(),owner_package={})
        with self.assertRaisesRegex(ValueError,'START_ONCE'):V.prepare_start(c,b'',None,None,authenticate_release=lambda _:True)
    def test_production_prepare_installs_v2_exact_members_before_cutover(self):
        import production_release_context as A
        newer,plan,configs,_=self.inputs()
        with tempfile.TemporaryDirectory(prefix='ido-v2-package-',dir='/run') as folder:
            root=Path(folder);root.chmod(0o755)
            context=object.__new__(A.ReleaseContext);context.newer=newer;context.verify=lambda:True
            context.journal=types.SimpleNamespace(plan=plan,snapshot=lambda:dict(revision=0))
            context.prefix=types.SimpleNamespace(controls=types.SimpleNamespace(proof=types.SimpleNamespace(
                units=[dict(name=name,configuration=value) for name,value in configs.items()])))
            original=S.render_package
            def isolated(*args,**kwargs):
                self.assertTrue(kwargs['business']);value=original(*args,**kwargs)
                value['package']=root/'entry';value['endpoint']=root/'channel/owner.sock';return value
            try:
                with patch.object(S,'render_package',side_effect=isolated):result=S.prepare_package(context)
                self.assertTrue(result['businessContinuationIncluded']);self.assertTrue(result['independentRecoveryRequired'])
                self.assertFalse(result['unitsInstalled']);self.assertFalse(result['deploymentReady'])
                self.assertTrue(context.entry_install.verify())
                self.assertEqual(set(p.name for p in (root/'entry').iterdir()),set(context.owner_package['sources']))
                capsule=json.loads((root/'entry/capsule.json').read_bytes())
                self.assertEqual(capsule['format'],'ido-launch0149-owner-entry-v2')
            finally:
                if hasattr(context,'entry_install'):context.entry_install.close()
    def test_prepare_start_orders_journal_custody_and_owner_binding(self):
        import production_journal_recovery as recovery
        context=types.SimpleNamespace(owner_package={'sources':{'capsule.json':b'{"format":"ido-launch0149-owner-entry-v2"}'}})
        order=[];custody=object();starter=object();command=object()
        with patch.object(recovery,'prepare',side_effect=lambda *a:order.append('journal')), \
             patch.object(S,'prepare_backup_custody',side_effect=lambda *a:(order.append('custody') or custody)), \
             patch.object(S,'prepared_start',side_effect=lambda *a,**k:(order.append(('owner',k)) or starter)):
            self.assertIs(V.prepare_start(context,b'public',lambda _:True,command,authenticate_release=lambda _:True),starter)
        self.assertEqual(order[:2],['journal','custody']);self.assertIs(order[2][1]['custody'],custody)
        self.assertTrue(callable(order[2][1]['verify_completed']));self.assertIs(context.owner_start,starter)
    def test_failed_journal_prevents_custody_and_owner_start(self):
        import production_journal_recovery as recovery
        c=types.SimpleNamespace(owner_package={'sources':{'capsule.json':b'{"format":"ido-launch0149-owner-entry-v2"}'}})
        with patch.object(recovery,'prepare',side_effect=ValueError('JOURNAL_REFUSED')),patch.object(S,'prepare_backup_custody') as custody,patch.object(S,'prepared_start') as start:
            with self.assertRaisesRegex(ValueError,'JOURNAL_REFUSED'):V.prepare_start(c,b'',None,None,authenticate_release=lambda _:True)
        custody.assert_not_called();start.assert_not_called();self.assertFalse(hasattr(c,'owner_start'))


class FlowWiringTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-v2-flow-',dir='/run');self.root=Path(self.temp.name)
        self.fd=os.open(self.root,os.O_RDONLY|os.O_DIRECTORY)
        self.operation=str(uuid.uuid4());self.inputs=types.SimpleNamespace(pins=dict(manifest='a'*64,template='b'*64))
        self.package=types.SimpleNamespace(recheck=Mock(),sources={'daily-engine.py':b'daily','backup-engine.py':b'backup','migration-control.mjs':b'migration'},
            raw=B.canonical(dict(sources={n:dict(sha256=B.sha(b)) for n,b in [('daily-engine.py',b'daily'),('backup-engine.py',b'backup'),('migration-control.mjs',b'migration')]})))
        self.client=types.SimpleNamespace(request=Mock(),wait_for_guardian=Mock())
        self.owner=types.SimpleNamespace(inputs=self.inputs,phase=types.SimpleNamespace(operation=self.operation,value=dict(phase='db-ready',expiresAt=123),directory=self.fd),
            journal=types.SimpleNamespace(snapshot=dict(state='fixture')),check=Mock())
        self.flow=types.SimpleNamespace(run=Mock(return_value={'scope':'explicit-wiring-fixture'}))
        self.C=types.SimpleNamespace(engine_from_sources=Mock(return_value=object()),migration_executor=Mock(return_value=object()),BusinessContinuation=Mock(return_value=self.flow))
        self.F=types.SimpleNamespace(finish=Mock(),endpoint=Mock(return_value=self.root))
        self.c=N.Continuation(self.package,self.client,self.inputs,dict(operationId=self.operation),
            {'maintenance_backup':B,'production_backup_custody':Q,'production_business_continuation':self.C,'production_release_finish':self.F})
    def tearDown(self):os.close(self.fd);self.temp.cleanup()
    def test_selected_flow_binds_full_recovery_and_migration_adapters(self):
        self.c(self.owner)
        args=self.C.BusinessContinuation.call_args.kwargs
        self.F.finish.assert_called_once_with(self.c,self.owner,self.C.engine_from_sources.return_value,self.flow.run.return_value)
        self.assertEqual(args['installation'],'install-missing')
        self.assertIsInstance(args['read_journal'].__self__,Q.OwnerKeys)
        self.assertEqual(args['authenticate_preconditions'].__func__,Q.OwnerKeys.authenticate_preconditions)
        self.assertTrue(callable(args['verify_recovery']))
        self.assertEqual([a.args[0] for a in self.client.request.call_args_list],['continue','completed'])
        record=json.loads((self.root/('launch0149-business-'+self.operation+'.json')).read_bytes())
        self.assertEqual(record['ownerPid'],os.getpid());self.assertEqual(record['runtimePins'],self.inputs.pins)
    def test_guardian_wait_failure_never_sends_continue(self):
        self.client.wait_for_guardian.side_effect = TimeoutError()
        with self.assertRaises(TimeoutError):
            self.c(self.owner)
        self.client.request.assert_not_called()
        self.C.BusinessContinuation.assert_not_called()

    def test_flow_failure_has_no_completed_request_and_no_replay(self):
        self.flow.run.side_effect=ValueError('RECOVERY_FAILED')
        with self.assertRaisesRegex(ValueError,'RECOVERY_FAILED'):self.c(self.owner)
        self.assertEqual([a.args[0] for a in self.client.request.call_args_list],['continue'])
        self.assertFalse((self.root/('launch0149-business-'+self.operation+'.json')).exists())
        with self.assertRaisesRegex(ValueError,'ALREADY_ATTEMPTED'):self.c(self.owner)
        self.flow.run.assert_called_once()
    def test_existing_output_cannot_restart_operation(self):
        (self.root/('launch0149-backup-'+self.operation)).mkdir()
        with self.assertRaises(FileExistsError):self.c(self.owner)
        self.C.BusinessContinuation.assert_not_called()


class CompletionTests(unittest.TestCase):
    """Exercise root verification independently of the owner's claimed result.

    Docker/SQL replies and prior authority are explicit fixtures. Real service
    and whole-entry acceptance remain a separate integration requirement.
    """
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='ido-v2-completion-',dir='/run')
        self.root=Path(self.temp.name)/'owner';self.root.mkdir(mode=0o700);os.chown(self.root,65534,65534)
        self.operation=str(uuid.uuid4());self.folder=self.root/('launch0149-backup-'+self.operation)
        self.folder.mkdir(mode=0o700);os.chown(self.folder,65534,65534)
        _,_,expected=J.material()
        raw,files=J.backup_fixture(self.operation,os.urandom(32),expected);self.backup=json.loads(raw)
        self.write(self.folder/'receipt.json',raw)
        for name,data in files.items():self.write(self.folder/name,data)
        self.ids={r+'-db':B.sha(r.encode()) for r in ('app','identity')}
        roles=('app-db','identity-db','edge','identity','agent','api')
        allids={r:self.ids.get(r,B.sha(r.encode())) for r in roles}
        # Avoid the fixture's identity role colliding with the identity DB hash.
        allids['identity']=B.sha(b'identity-service')
        ledger=[dict(id=str(i).zfill(4),checksum=B.sha(str(i).encode())) for i in range(137)]
        self.ledger=ledger
        migration=dict(status='migration-applied-and-readback-verified',operationId=self.operation,
            backupReceiptSha256=B.sha(raw),databaseIds=self.ids,
            readback=dict(readOnly=True,ledgerRows=137,ledgerSha256=B.sha(B.canonical(ledger))))
        directory=self.root/('launch0149-migration-'+self.operation);directory.mkdir(mode=0o700);os.chown(directory,65534,65534)
        self.write(directory/'verified.json',B.canonical(migration))
        self.pins=dict(manifest='a'*64,template='b'*64)
        self.result=dict(format='ido-launch0149-business-result-v1',operationId=self.operation,ownerPid=123,
            runtimePins=self.pins,result=dict(backup=self.backup,migration=migration,sameOwner=True,automaticReplay=False,
                admissionOpened=False,daily30Published=False,services=dict(status='real-six-services-ready-after-backup-and-migration',
                    databaseIdsUnchanged=True,admissionOpened=False,daily30Published=False)))
        self.write(self.root/('launch0149-business-'+self.operation+'.json'),B.canonical(self.result))
        self.state=dict(status='ready',pending=None,resources=dict(container=allids,network=dict(backend='network-id'),volume=dict(volume='volume-name')))
        services={r:dict(container_name=r,image='sha256:'+B.sha(r.encode()),networks=['backend']) for r in roles}
        services['app-db']['environment']=dict(POSTGRES_USER='fixture',POSTGRES_DB='fixture')
        plan=dict(compose=dict(services=services),networks=dict(backend={}),volumes=dict(volume={}))
        network=dict(Id='network-id',Name='backend',IPAM=dict(Config=[dict(Subnet='172.31.0.0/24')]),
            Containers={allids['edge']:dict(Name='edge',IPv4Address='172.31.0.2/24')})
        self.objects={('network','network-id'):network,('volume','volume-name'):dict(Name='volume-name')}
        for role,identifier in allids.items():
            self.objects[('container',identifier)]=dict(Id=identifier,State=dict(Health=dict(Status='healthy')))
            self.objects[('image',services[role]['image'])]=dict(Id=services[role]['image'])
        self.objects[('container',allids['edge'])]['NetworkSettings']=dict(Networks=dict(backend=dict(IPAddress='172.31.0.2',IPPrefixLen=24)))
        self.D=types.SimpleNamespace(RUNTIME=types.SimpleNamespace(render_template=lambda *_:plan,
            build_runtime_plan=lambda *_:plan,proxy_address=lambda value:value),
            verify_container=Mock(),verify_network=Mock(),verify_volume=Mock())
        self.context=types.SimpleNamespace(newer=types.SimpleNamespace(pins=self.pins,modules={'linux-docker':self.D},
            files={'operations/launch0149-ledger.json':B.canonical(dict(ledger=ledger))}),
            backup_custody=types.SimpleNamespace(check=Mock(),proof=b'signed-fixture',receipt=raw),
            journal_recovery=types.SimpleNamespace(verified=Mock(return_value=True)))
        self.owner=types.SimpleNamespace(s=dict(operationId=self.operation,uid=65534,executionId='fixture',authoritySha256='c'*64),
            server=types.SimpleNamespace(ready=dict(mainPid='123',databaseIds=self.ids)),
            resources=types.SimpleNamespace(root=self.root,read_state=lambda _:copy.deepcopy(self.state)))
        self.calls=[];self.live=patch.object(V,'live',side_effect=lambda _: (self.owner,copy.deepcopy(self.state)));self.live.start()
    def write(self,path,raw):
        path.write_bytes(raw);path.chmod(0o400);os.chown(path,65534,65534)
    def tearDown(self):self.live.stop();self.temp.cleanup()
    def command(self,argv,**kwargs):
        self.calls.append(argv)
        if argv[:2]==['container','exec']:
            self.assertIn('BEGIN READ ONLY',argv[-1]);self.assertIn("statement_timeout='5s'",argv[-1])
            return B.canonical(self.ledger)
        self.assertEqual(argv[1],'inspect');return B.canonical([self.objects[(argv[0],i)] for i in argv[2:]])
    def run_completion(self):return V.verify_completed(self.context,copy.deepcopy(self.state),self.command)
    def test_checks_real_transport_for_each_resource_and_entire_ledger(self):
        result=self.run_completion();self.assertTrue(result['maintenanceVerified'])
        self.assertEqual(self.D.verify_container.call_count,6)
        self.assertEqual(self.D.verify_network.call_count,1);self.assertEqual(self.D.verify_volume.call_count,1)
        self.assertEqual(len(self.calls),5);self.assertFalse(result['admissionOpened']);self.assertFalse(result['deploymentReady'])
    def test_missing_backup_signature_refuses_before_inspection(self):
        self.context.backup_custody.proof=None
        with self.assertRaisesRegex(ValueError,'BACKUP_RECOVERY'):self.run_completion()
        self.assertFalse(self.calls)
    def test_missing_journal_proof_refuses_before_inspection(self):
        self.context.journal_recovery.verified.return_value=False
        with self.assertRaisesRegex(ValueError,'JOURNAL_RECOVERY'):self.run_completion()
        self.assertFalse(self.calls)
    def test_changed_dump_refuses_before_inspection(self):
        self.write(self.folder/'app.dump.aesgcm',b'changed')
        with self.assertRaisesRegex(ValueError,'BACKUP_BYTES'):self.run_completion()
        self.assertFalse(self.calls)
    def test_changed_owner_pid_refuses(self):
        self.result['ownerPid']=321;self.write(self.root/('launch0149-business-'+self.operation+'.json'),B.canonical(self.result))
        with self.assertRaisesRegex(ValueError,'RESULT_BINDING'):self.run_completion()
    def test_unexpected_service_refuses(self):
        self.state['resources']['container']['other']='e'*64
        with self.assertRaisesRegex(ValueError,'RESOURCE_SET'):self.run_completion()
    def test_image_substitution_refuses(self):
        key=next(k for k in self.objects if k[0]=='image');self.objects[key]['Id']='sha256:'+'f'*64
        with self.assertRaisesRegex(ValueError,'RESOURCE_INSPECT_SET'):self.run_completion()
    def test_reordered_inspection_responses_keep_identity_binding(self):
        command=self.command
        def reordered(argv,**kw):
            raw=command(argv,**kw)
            return B.canonical(list(reversed(json.loads(raw)))) if argv[1]=='inspect' else raw
        result=V.verify_completed(self.context,copy.deepcopy(self.state),reordered)
        self.assertTrue(result['maintenanceVerified'])
    def test_duplicate_container_response_refuses(self):
        command=self.command
        def duplicated(argv,**kw):
            raw=command(argv,**kw)
            if argv[:2]==['container','inspect']:
                rows=json.loads(raw);rows[-1]=rows[0];return B.canonical(rows)
            return raw
        with self.assertRaisesRegex(ValueError,'RESOURCE_INSPECT_SET'):
            V.verify_completed(self.context,copy.deepcopy(self.state),duplicated)
    def test_missing_container_response_refuses(self):
        command=self.command
        def missing(argv,**kw):
            raw=command(argv,**kw)
            return B.canonical(json.loads(raw)[:-1]) if argv[:2]==['container','inspect'] else raw
        with self.assertRaisesRegex(ValueError,'RESOURCE_INSPECT_SCHEMA'):
            V.verify_completed(self.context,copy.deepcopy(self.state),missing)
    def test_original_container_validator_failure_propagates(self):
        self.D.verify_container.side_effect=ValueError('REAL_CONTAINER_REFUSED')
        with self.assertRaisesRegex(ValueError,'REAL_CONTAINER_REFUSED'):self.run_completion()
    def test_same_ledger_count_with_changed_checksum_refuses(self):
        self.ledger[0]['checksum']='0'*64
        with self.assertRaisesRegex(ValueError,'LIVE_LEDGER'):self.run_completion()
    def test_state_change_during_queries_refuses(self):
        self.owner.resources.read_state=lambda _:dict(self.state,pending={'changed':True})
        with self.assertRaisesRegex(ValueError,'STATE_CHANGED'):self.run_completion()


if __name__=='__main__':unittest.main(verbosity=2)
