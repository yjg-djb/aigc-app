"""Real installer/PostgreSQL with deliberately slow synthetic host authorization.

No production credentials or server. This exercises the actual private input and
request/reply timers, rather than accepting an installation mock.
"""
import json
import time
import types
import unittest
import test_purchase_container_migration as M


class SlowHostContainerTests(M.ContainerFixture, unittest.TestCase):
    def test_prelaunch_authority_loss_never_starts_worker(self):
        binding = self.create_worker('normal')
        calls = 0
        def guard():
            nonlocal calls
            calls += 1
            return calls < 2
        journal = types.SimpleNamespace(plan_sha=self.plan_sha, assert_lease=lambda:True, read=lambda:None)
        common = types.SimpleNamespace(inspect=M.inspect, docker=lambda args, **_:M.docker(args))
        password = bytearray((M.PASSWORD+'\n').encode())
        secret = types.SimpleNamespace(execution_id=self.plan['executionId'],frame=lambda _:password)
        with self.assertRaises(ValueError):
            M.W.run_verified_container(common,binding,journal,lambda:None,guard,lambda *_:False,secret)
        state = M.inspect('container',binding['containerId'])['State']
        self.assertEqual(state['Status'],'created')
        self.assertEqual(state['StartedAt'],'0001-01-01T00:00:00Z')
        self.assertEqual(password,bytearray(65))

    def test_slow_preflight_and_inspection_complete_real_installation(self):
        binding = self.create_worker('normal')
        entry = None
        guards = inspections = 0
        def cas(before, after):
            nonlocal entry
            self.assertEqual(entry, before); entry = dict(after)
        journal = types.SimpleNamespace(plan_sha=self.plan_sha, assert_lease=lambda:True,
                                        read=lambda:entry, compare_and_set=cas)
        common = types.SimpleNamespace(inspect=M.inspect, docker=lambda args, **_:M.docker(args))
        def guard():
            nonlocal guards
            guards += 1
            if guards == 2: time.sleep(11)
            return True
        def evidence():
            nonlocal inspections
            inspections += 1
            if inspections == 1: time.sleep(11)
            return dict(planSha256=self.plan_sha, databaseIdentity=self.plan['databaseIdentity'],
                backupSha256=self.plan['backupSha256'], configurationSha256=self.plan['configurationSha256'],
                restoreReceiptSha256=self.plan['restoreReceiptSha256'], leaseHeld=True, windowValid=True,
                admissionClosed=True, allWritersStopped=True, backupAfterStop=True,
                backupRestoreVerified=True, previousWorkerReaped=True)
        outcomes = []
        def reconcile(code, ended):
            self.assertFalse(M.inspect('container',binding['containerId'])['State']['Running'])
            script = M.IMPORTS + "import {readPurchaseMaintenanceOutcome as readback} from '/app/ops/designer-orders/purchase-maintenance.ts';try{console.log(JSON.stringify(await readback(db," + json.dumps(self.plan['databaseIdentity']) + ")));}finally{await db.close();}"
            value = json.loads(self.node(script)); outcomes.append((code,ended,value['state']))
            return value['state']=='target'
        password = bytearray((M.PASSWORD+'\n').encode())
        credentials = types.SimpleNamespace(execution_id=self.plan['executionId'],frame=lambda _:password)
        try:
            result = M.W.run_verified_container(common,binding,journal,evidence,guard,reconcile,credentials)
        except Exception:
            print(json.dumps(dict(status='slow-host-installation-failed',guards=guards,
                inspections=inspections,outcomes=outcomes,journal=entry)),flush=True)
            raise
        self.assertEqual(result,dict(status='purchase-complete',admissionOpened=False))
        self.assertEqual(entry,dict(planSha256=self.plan_sha,stage='purchase-complete'))
        self.assertEqual(password,bytearray(65))
        self.assertGreater(inspections,1)
        self.assertEqual(outcomes,[(0,True,'target')])


if __name__=='__main__':unittest.main()
