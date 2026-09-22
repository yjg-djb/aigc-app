"""Execution-order/failure checks. Docker/systemd are explicit test doubles.

Actual PostgreSQL/Keycloak/command checks live in the local synthetic rehearsal.
These tests do not claim the target host has run maintenance.
"""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]


def load(name):
    spec = importlib.util.spec_from_file_location(name,ROOT/'ops/management'/('password-account-'+name+'.py'))
    result = importlib.util.module_from_spec(spec); spec.loader.exec_module(result)
    return result


E, L = load('executor'), load('lifecycle')
IDENTITY = ['ido-designer-maintenance-database-v1','synthetic-system','123','keycloak']
IDENTITY_SHA = hashlib.sha256(json.dumps(IDENTITY,separators=(',',':')).encode()).hexdigest()


class Resources:
    def __init__(self, host, audit):
        self.host, self.started, self.retired = host, False, False

    def verify(self, role): return {'Id':'fixture'} if self.started else None
    def start_database(self): self.started=True; self.host.events.append('private-db')
    def query(self, role, sql):
        return json.dumps({'users':0,'otherAdmins':0} if "'otherAdmins'" in sql else IDENTITY)
    def backup(self):
        self.host.events.append('backup-restored')
        self.host.mutate('backup',backupVerified=True)
    def cleanup(self):
        self.host.events.append('private-retired'); self.retired=True


class Host:
    def __init__(self, fail=None):
        self.C = self.progress = self
        self.value = {'revision':237,'phase':'opened'}
        self.parent = {'phase':'opened'}
        self.opened = self.running = True
        self.flow = self.resources = None
        self.safe = self.closed = False
        self.fail, self.events = fail, []
        self.F = SimpleNamespace(U=SimpleNamespace(MANIFEST='44364a0d941142a455d5ad9170d1a88b6d976d11365e667fea5f58b411fa71bd'))
        self.reader = SimpleNamespace(read=lambda:{'resources':{'volume':{'identity-db':'synthetic'}}})
        self.audit = object()

    @property
    def record(self): return self.flow.record
    def load(self, path): return L if path.endswith('lifecycle.py') else SimpleNamespace(PrivateResources=Resources)
    def assert_binding(self): return True
    def admission(self): return self.opened
    def verify_ready(self, opened): return self.running and self.opened is opened
    def verify_idle(self): return True
    def verify_stopped(self): return not self.running and not self.opened
    def close_admission(self): self.opened=False
    def open_admission(self): self.events.append('open'); self.opened=True
    def prepare_private(self): self.events.append('private-directory')
    def close(self): self.closed=True
    def set(self, phase, **fields):
        self.value = {**self.value,**copy.deepcopy(fields),'phase':phase,'revision':self.value['revision']+1}
    def mutate(self, stage, **values): self.flow.mark(stage,**values)
    def verify_accounts_and_retirement(self): return self.safe and self.resources.retired
    def command(self, args, **options):
        if args[1]=='show': return b'LoadState=loaded\nActiveState=inactive\nResult=success\n'
        self.events.append(args[1])
        if args[1]=='stop': self.running=False
        if args[1]=='start':
            self.running=True
            if self.fail=='start': raise TimeoutError('lost-start')

    def manage(self, reconcile=False):
        self.events.append('reconcile' if reconcile else 'create')
        self.mutate('managing',adminAttempted=True,accountAttempted=True)
        if self.fail=='create' and not reconcile: raise TimeoutError('lost-user-reply')
        self.mutate('managed',management={'adminRevoked':True})

    def audit_accounts(self, reconcile=False):
        self.events.append('audit')
        self.safe = self.fail not in ('audit','create')
        return {'accountSetupComplete':self.safe}


class ExecutorTests(unittest.TestCase):
    def test_identifiers_rejected_before_host_mutation(self):
        value={'consumer':'13800000001','store':'+8613800000002','platform':'OWNER@EXAMPLE.TEST','platformDisplayName':'Owner'}
        result=E.account_targets(value)
        self.assertEqual([t['username'] for t in result],['+8613800000001','+8613800000002','owner@example.test'])
        for patch_value in ({'consumer':'invented-name'},{'platform':' owner@example.test'},{'platformDisplayName':'bad\nname'}):
            with self.assertRaises(ValueError): E.account_targets({**value,**patch_value})

    def execute(self, host, authorize=lambda _:True):
        with patch.object(E,'Host',return_value=host):
            return E.execute(SimpleNamespace(IDENTITIES={'identityDatabaseIdentity':IDENTITY_SHA}),None,None,
                delivery='unused-test-double',delivery_sha='a'*64,input_value={'synthetic':True},authorize=authorize)

    def test_complete_order_and_private_retirement_before_start(self):
        host=Host(); result=self.execute(host)
        self.assertEqual(result['status'],'accounts-created-runtime-restored')
        self.assertEqual(host.events,['stop','private-directory','private-db','backup-restored','create','audit','private-retired','start','open'])
        self.assertTrue(host.closed)
        self.assertFalse(result['passwordsDelivered']); self.assertFalse(result['businessRolesGranted'])

    def test_incomplete_audit_cannot_start_or_open(self):
        host=Host('audit')
        with self.assertRaises(ValueError): self.execute(host)
        self.assertNotIn('start',host.events); self.assertNotIn('open',host.events)
        self.assertFalse(host.opened); self.assertTrue(host.closed)

    def test_lost_user_reply_observed_and_revoked_without_second_create(self):
        host=Host('create')
        with self.assertRaises(TimeoutError): self.execute(host)
        self.assertEqual(host.events.count('create'),1); self.assertEqual(host.events.count('reconcile'),1)
        self.assertIn('audit',host.events); self.assertNotIn('start',host.events)
        self.assertFalse(host.opened); self.assertTrue(host.closed)

    def test_lost_start_stops_fixed_runtime_and_keeps_gate_closed(self):
        host=Host('start')
        with self.assertRaises(TimeoutError): self.execute(host)
        self.assertEqual(host.events.count('start'),1); self.assertEqual(host.events.count('stop'),2)
        self.assertFalse(host.opened); self.assertFalse(host.running); self.assertTrue(host.closed)

    def test_denied_scope_does_not_change_gate_or_dispatch(self):
        host=Host()
        with self.assertRaises(ValueError): self.execute(host,lambda _:False)
        self.assertEqual(host.events,[]); self.assertTrue(host.opened); self.assertTrue(host.closed)


if __name__ == '__main__': unittest.main()
