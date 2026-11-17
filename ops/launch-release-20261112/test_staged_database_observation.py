"""Bounded database observation parsing; actual PostgreSQL is tested separately."""
import importlib.util
import json
from pathlib import Path
import unittest
from unittest.mock import patch

spec=importlib.util.spec_from_file_location('observation_fixture',Path(__file__).with_name('test_staged_promotion.py'))
F=importlib.util.module_from_spec(spec);spec.loader.exec_module(F)


class DatabaseObservationTests(unittest.TestCase):
    def fixture(self, change=None):
        owner,events,materials,db,auth=F.PromotionFlowTests().fixture()
        for role in F.O.ROLES:owner.plan['compose']['services'][role]['environment']={'POSTGRES_USER':'test_owner','POSTGRES_DB':role.replace('-','_')}
        calls=[]
        def command(args,timeout=30):
            if args[1]=='inspect':return owner.D.bounded_command(args,timeout=timeout)
            assert args[:2]==['container','exec']
            calls.append(args)
            role=next(role for role,row in owner.phase.value['containers'].items() if row['id']==args[2])
            value=dict(database=role.replace('-','_'),databaseOid='16384',systemIdentifier='123456789',serverVersion=160004,
                postmasterStartedAt='2026-11-14T00:00:00.000000Z',observedAt='2026-11-14T01:00:00.000000Z',
                inRecovery=False,transactionReadOnly='on',otherClientBackends=0,preparedTransactions=0)
            if change:change(value)
            return json.dumps(value).encode()
        owner.command=command
        return owner,calls

    def test_binds_both_databases_in_explicit_readonly_transactions(self):
        owner,calls=self.fixture();result=owner.observe_database_quiescence()
        self.assertEqual(result['status'],'database-snapshots-verified');self.assertEqual(len(calls),2)
        for role,row in result['databases'].items():self.assertEqual(row['containerId'],owner.report()['databaseIds'][role])
        for args in calls:
            self.assertIn('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;',args[-1])
            self.assertEqual(args[:2],['container','exec']);self.assertIn('-X',args)
        self.assertFalse(result['writerQuiescenceVerified']);self.assertFalse(result['crossDatabaseAtomic'])
        self.assertFalse(result['deploymentReady']);self.assertEqual(result['databaseWrites'],0)

    def test_any_other_client_or_prepared_transaction_refuses(self):
        for name in ('otherClientBackends','preparedTransactions'):
            with self.subTest(name=name):
                owner,calls=self.fixture(lambda value:value.update({name:1}))
                with self.assertRaisesRegex(ValueError,'STAGED_DB_WRITERS_PRESENT'):owner.observe_database_quiescence()
                self.assertEqual(len(calls),1)

    def test_identity_scope_types_and_recovery_checks(self):
        for change in ({'database':'wrong'},{'databaseOid':'0'},{'systemIdentifier':None},{'serverVersion':True},
                       {'inRecovery':True},{'transactionReadOnly':'off'},{'otherClientBackends':True},
                       {'observedAt':'bad'},{'observedAt':'2026-99-14T01:00:00.000000Z'},{'preparedTransactions':-1}):
            with self.subTest(change=change):
                owner,calls=self.fixture(lambda value:value.update(change))
                with self.assertRaises(ValueError):owner.observe_database_quiescence()

    def test_oversized_extra_and_duplicate_output_refused(self):
        for raw in (b'x'*16385,b'{"database":"x","database":"y"}',b'{"extra":true}'):
            owner,calls=self.fixture();original=owner.command
            owner.command=lambda args,timeout=30:raw if args[:2]==['container','exec'] else original(args,timeout=timeout)
            with self.assertRaisesRegex(ValueError,'STAGED_DB_OBSERVATION_INVALID'):owner.observe_database_quiescence()

    def test_cannot_observe_after_promotion_has_been_claimed(self):
        owner,calls=self.fixture()
        owner.phase.advance('services-starting',promotion_evidence='e'*64)
        with self.assertRaisesRegex(ValueError,'STAGED_DB_OBSERVATION_PHASE'):owner.observe_database_quiescence()
        self.assertFalse(calls)


if __name__=='__main__':unittest.main()
