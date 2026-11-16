"""Linux file/dispatch boundaries. Full SQL/restore tests use the actual owner."""
import ast
import copy
import json
from pathlib import Path
import types
import unittest
from unittest.mock import patch

import production_business_continuation as C
import test_maintenance_migration as T


class ContinuationBoundaries(unittest.TestCase):
    def setUp(self):
        self.f = T.MigrationBoundaries(); self.f.setUp(); self.addCleanup(self.f.tearDown)
        self.f.owner.inputs = types.SimpleNamespace(recheck=lambda:None)
        self.promoted = 0
        self.backup = patch.object(C.B, 'backup_databases', return_value=copy.deepcopy(self.f.receipt)).start()
        self.addCleanup(patch.stopall)

    def promotion(self, owner, receipt):
        self.promoted += 1
        self.assertIs(owner, self.f.owner)
        self.assertEqual(json.loads((self.f.record/'verified.json').read_bytes()), receipt)
        owner.phase.value['phase'] = 'services-ready'
        return dict(status='real-six-services-ready-after-backup-and-migration', admissionOpened=False)

    def flow(self, **changes):
        args = dict(read_journal=lambda:copy.deepcopy(self.f.journal), seal_key=lambda b:b, unseal_key=lambda b:b,
            verify_recovery=lambda _:True, authenticate_preconditions=self.f.authorize,
            execute=self.f.execute, installation='install-missing', promotion=self.promotion)
        args.update(changes)
        return C.BusinessContinuation(self.f.owner, object(), self.f.folder, **args)

    def test_same_owner_actual_durable_migration_sequence(self):
        flow = self.flow(); result = flow.run()
        self.assertEqual(self.f.calls, ['plan','apply','check']); self.assertEqual(self.promoted, 1)
        self.assertTrue(result['sameOwner']); self.assertFalse(result['deploymentReady'])
        self.assertNotIn('independentRecoveryCustodyVerified', result)
        with self.assertRaisesRegex(ValueError, 'ALREADY_ATTEMPTED_NO_REPLAY'): flow.run()
        self.assertEqual(self.backup.call_count, 1); self.assertEqual(self.promoted, 1)

    def test_mandatory_adapters_cannot_be_flags(self):
        for name in ('verify_recovery','authenticate_preconditions','execute','seal_key','unseal_key','promotion'):
            with self.subTest(name=name), self.assertRaisesRegex(ValueError, 'LIVE_ADAPTERS_REQUIRED'):
                self.flow(**{name:True})
        self.assertFalse(self.f.record.exists()); self.backup.assert_not_called()

    def test_recovery_refusal_precedes_any_migration(self):
        flow = self.flow(verify_recovery=lambda _:False)
        with self.assertRaisesRegex(ValueError, 'RECOVERY_UNVERIFIED'): flow.run()
        self.assertFalse(self.f.calls); self.assertFalse(self.f.record.exists()); self.assertEqual(self.promoted, 0)
        with self.assertRaisesRegex(ValueError, 'ALREADY_ATTEMPTED_NO_REPLAY'): flow.run()

    def test_recovery_timeout_propagates_without_dispatch(self):
        def timeout(_): raise TimeoutError('INDEPENDENT_RECOVERY_TIMEOUT')
        flow = self.flow(verify_recovery=timeout)
        with self.assertRaises(TimeoutError): flow.run()
        self.assertFalse(self.f.calls); self.assertFalse(self.f.record.exists())

    def test_backup_failure_never_migrates(self):
        self.backup.side_effect = ValueError('MAINTENANCE_BACKUP_KEY_RECOVERY')
        with self.assertRaisesRegex(ValueError, 'KEY_RECOVERY'): self.flow().run()
        self.assertFalse(self.f.calls); self.assertEqual(self.promoted, 0)

    def test_ciphertext_changed_during_recovery_never_migrates(self):
        def changed(_):
            p = self.f.folder/'app.dump.aesgcm'; p.chmod(0o600); p.write_bytes(b'changed'); p.chmod(0o400)
            return True
        with self.assertRaisesRegex(ValueError, 'BACKUP_BYTES_CHANGED'): self.flow(verify_recovery=changed).run()
        self.assertFalse(self.f.calls); self.assertFalse(self.f.record.exists())

    def test_revoked_authority_after_recovery_never_claims(self):
        with self.assertRaisesRegex(ValueError, 'PRECONDITIONS_UNVERIFIED'):
            self.flow(authenticate_preconditions=lambda *_:False).run()
        self.assertFalse(self.f.calls); self.assertFalse(self.f.record.exists())

    def test_lost_commit_response_does_not_promote_or_replay(self):
        def execute(*args):
            value = self.f.execute(*args)
            if args[0] == 'apply': raise TimeoutError('LOST_ACK')
            return value
        flow = self.flow(execute=execute)
        with self.assertRaises(C.X.MigrationFailure) as error: flow.run()
        self.assertEqual(error.exception.outcome, 'unknown'); self.assertTrue(error.exception.failureRecordConfirmed)
        self.assertEqual(self.f.calls, ['plan','apply']); self.assertEqual(self.promoted, 0)
        self.assertFalse((self.f.record/'verified.json').exists())
        with self.assertRaisesRegex(ValueError, 'ALREADY_ATTEMPTED_NO_REPLAY'): flow.run()

    def test_promotion_failure_preserves_migration_without_replay(self):
        def failure(*_): raise ValueError('STAGED_SERVICE_START_FAILED')
        flow = self.flow(promotion=failure)
        with self.assertRaisesRegex(ValueError, 'START_FAILED'): flow.run()
        self.assertTrue((self.f.record/'verified.json').exists())
        with self.assertRaisesRegex(ValueError, 'ALREADY_ATTEMPTED_NO_REPLAY'): flow.run()
        self.assertEqual(self.f.calls, ['plan','apply','check'])

    def test_unconfirmed_promotion_never_reports_ready(self):
        with self.assertRaisesRegex(ValueError, 'SERVICES_UNCONFIRMED'):
            self.flow(promotion=lambda *_:dict(status='success')).run()

    def test_recovery_callback_cannot_mutate_selected_backup(self):
        def mutate(receipt): receipt['status']='changed'; return True
        flow = self.flow(verify_recovery=mutate); result = flow.run()
        self.assertEqual(result['backup']['status'], 'dual-backup-restored')

    def test_source_pin_failure_precedes_code_execution(self):
        source = b"raise AssertionError('MUST_NOT_EXECUTE')\n"
        sources = {n:source for n in ('daily-engine.py','backup-engine.py')}
        with self.assertRaisesRegex(ValueError, 'ENGINE_PIN'):
            C.engine_from_sources(self.f.owner, sources, {n:'0'*64 for n in sources})
        with self.assertRaisesRegex(ValueError, 'MIGRATION_SOURCE'):
            C.migration_executor(self.f.owner, object(), source, '0'*64)

    def test_formal_source_has_no_fixture_dependency(self):
        tree = ast.parse(Path(C.__file__).read_bytes())
        imports = [n for n in ast.walk(tree) if isinstance(n, (ast.Import,ast.ImportFrom))]
        names = [a.name for n in imports if isinstance(n,ast.Import) for a in n.names]
        names += [n.module for n in imports if isinstance(n,ast.ImportFrom)]
        self.assertFalse(any('fixture' in n or n.startswith('test_') for n in names))


    def service_fixture(self):
        migration = self.f.run_migration(); owner = self.f.owner
        owner.phase.value['containers'] = {r:dict(id=i) for r,i in self.f.ids.items()}
        owner.plan = dict(compose=dict(services={r:dict(image='sha256:'+'1'*64) for r in
            ('app-db','identity-db','edge','identity','agent','api')}))
        owner._check_services = lambda:None
        owner.health = types.SimpleNamespace(paths={n:'/'+n for n in ('edge','identity','agent','health','readiness')})
        def request(probe):
            status = 404 if probe=='edge' else 503 if probe=='closed-gate' else 200
            return status, {}, C.B.canonical(dict(schemaCompatible=True, databaseSchemaVersion='0149_ai_experience_admission'))
        owner.health.request = request
        def promote(evidence, *, authenticate):
            self.assertEqual(evidence, C.B.sha((self.f.record/'verified.json').read_bytes()))
            self.assertTrue(authenticate(copy.deepcopy(owner.phase.value)))
            owner.external_guard = lambda _:authenticate(copy.deepcopy(owner.phase.value))
            owner.phase.value['phase'] = 'services-ready'
            return owner.report()
        owner.promote = promote
        return owner, migration

    def test_real_record_and_health_contract_no_guard_recursion(self):
        owner, receipt = self.service_fixture(); result = C.promote_services(owner, receipt)
        self.assertEqual(result['status'], 'real-six-services-ready-after-backup-and-migration')
        self.assertEqual([r['status'] for r in result['http']], [404,200,200,200,200,503])
        self.assertNotIn('closed-gate', owner.health.paths)

    def test_promotion_guard_survives_function_return_and_detects_tampering(self):
        owner, receipt = self.service_fixture(); C.promote_services(owner, receipt)
        # The actual owner retains this guard until service shutdown. The
        # promotion function's own directory handle has already been closed.
        self.assertTrue(owner.external_guard('run'))
        p=self.f.record/'verified.json';p.chmod(0o600);p.write_bytes(b'{}');p.chmod(0o400)
        with self.assertRaisesRegex(ValueError, 'PROMOTION_BINDING'):owner.external_guard('run')

    def test_promotion_guard_rejects_replacement_directory(self):
        owner, receipt = self.service_fixture(); C.promote_services(owner, receipt)
        old=self.f.record.with_name(self.f.record.name+'-old');self.f.record.rename(old)
        self.f.record.mkdir(mode=0o700)
        p=self.f.record/'verified.json';p.write_bytes(C.B.canonical(receipt));p.chmod(0o400)
        with self.assertRaisesRegex(ValueError, 'PROMOTION_BINDING'):owner.external_guard('run')

    def test_promotion_rejects_other_receipt_before_start(self):
        owner, receipt = self.service_fixture(); receipt['backupReceiptSha256']='0'*64
        with self.assertRaisesRegex(ValueError, 'MIGRATION_RECEIPT_CHANGED'): C.promote_services(owner, receipt)
        self.assertEqual(owner.phase.value['phase'], 'db-ready')

    def test_promotion_rejects_replaced_database(self):
        owner, receipt = self.service_fixture()
        owner.report = lambda:dict(databaseIds={'app-db':'9'*64,'identity-db':'b'*64})
        with self.assertRaisesRegex(ValueError, 'DATABASES_CHANGED'): C.promote_services(owner, receipt)
        self.assertEqual(owner.phase.value['phase'], 'db-ready')

    def test_open_ingress_fails_and_restores_probe_paths(self):
        owner, receipt = self.service_fixture(); request = owner.health.request
        owner.health.request = lambda p:(200,{},b'open') if p=='closed-gate' else request(p)
        with self.assertRaisesRegex(ValueError, 'INGRESS_NOT_CLOSED'): C.promote_services(owner, receipt)
        self.assertNotIn('closed-gate', owner.health.paths)

    def test_schema_mismatch_rejected(self):
        owner, receipt = self.service_fixture(); request = owner.health.request
        owner.health.request = lambda p:(200,{},b'{"schemaCompatible":false}') if p=='readiness' else request(p)
        with self.assertRaisesRegex(ValueError, 'SCHEMA_READINESS'): C.promote_services(owner, receipt)


if __name__ == '__main__': unittest.main()
