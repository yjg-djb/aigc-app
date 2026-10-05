"""Two real disposable PostgreSQL volumes; synthetic lease/runtime-stop evidence."""
import copy
import hashlib
import json
import os
from pathlib import Path
import types
import unittest
import test_designer_database_containment as F
import importlib.util

spec = importlib.util.spec_from_file_location('purchase_retirement', F.ROOT/'ops/designer-orders/purchase-retirement.py')
P = importlib.util.module_from_spec(spec)
spec.loader.exec_module(P)


class PurchaseRetirementContainerTests(unittest.TestCase):
    def test_both_databases_release_and_preserve_data_for_successor(self):
        class App(F.ContainmentTests):
            role = 'app-db'
        class Identity(F.ContainmentTests):
            role = 'identity-db'
        fixtures = []
        successors = []
        peer = None
        try:
            for fixture in (App, Identity):
                fixture.setUpClass()
                fixtures.append(fixture)
                F.docker(['exec', fixture.container, 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'synthetic_test',
                    '-c', "CREATE TABLE handoff_marker(value text); INSERT INTO handoff_marker VALUES ('" + fixture.role + "');"])
            # Windows adapter for public fixture files/intent only. Production
            # uses pinned Linux common's root ownership/O_NOFOLLOW checks.
            canonical = lambda value: json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
            def read(path, **kwargs):
                for fixture in fixtures:
                    if str(path).replace('\\', '/') == fixture.mapped:
                        return fixture.launcher.read_bytes()
                return Path(path).read_bytes()
            def write_new(path, raw, mode):
                with path.open('xb') as stream:
                    stream.write(raw)
                    stream.flush()
                    os.fsync(stream.fileno())
            common = types.SimpleNamespace(inspect=F.inspect, docker=F.docker, read=read, write_new=write_new,
                                           canonical=canonical, PRIVATE=Path(App.temp.name))
            lease = types.SimpleNamespace(assert_lease=lambda: True)
            bindings = {fixture.role: fixture.binding for fixture in fixtures}
            handoff = F.M.DatabaseHandoff(common, lease, lambda: True, bindings, scope_sha256=App.scope_sha)
            with self.assertRaises(ValueError):
                handoff.verify_released()
            plan = dict(executionId=App.execution, databaseIdentity='b' * 64,
                        deliverySha256='d' * 64, image='sha256:' + 'e' * 64, backupSha256='f' * 64,
                        configurationSha256='1'*64,restoreReceiptSha256='f'*64)
            plan_sha = P.H.plan_sha(plan)
            journal = types.SimpleNamespace(C=common,plan_sha=plan_sha, assert_lease=lambda: True,
                read=lambda: dict(planSha256=plan_sha, stage='purchase-complete'))
            workers_stopped = True
            valid_target = False
            target_calls = 0
            def target():
                nonlocal target_calls
                target_calls += 1
                return dict(state='target' if valid_target else 'source',
                            databaseIdentity=plan['databaseIdentity'], admissionOpened=False)
            def retirement():
                return P.PurchaseRetirement(handoff, journal, plan, guard=lambda: True, target=target,
                    workers_stopped=lambda:workers_stopped,worker_binding=dict(planSha256=plan_sha,
                    image=plan['image'],databaseContainerId=App.container))
            with self.assertRaises(ValueError):
                retirement().retire()
            self.assertFalse(retirement().intent.exists())
            valid_target = True
            workers_stopped = False
            with self.assertRaises(ValueError):retirement().retire()
            self.assertTrue(F.inspect('container', App.container)['State']['Running'])
            workers_stopped = True
            # A foreign second database must prevent touching the first one.
            def foreign_second(kind, name):
                value = F.inspect(kind, name)
                if kind == 'container' and name == Identity.container:
                    value['Config']['Labels']['io.ido.designer-maintenance.scope'] = '0' * 64
                return value
            common.inspect = foreign_second
            with self.assertRaises(ValueError):
                retirement().retire()
            self.assertFalse(retirement().intent.exists())
            self.assertTrue(F.inspect('container', App.container)['State']['Running'])
            common.inspect = F.inspect
            fail_action = 'stop'
            mutations = []
            def interrupted(args):
                nonlocal fail_action
                result = F.docker(args)
                if args[:2] in (['container', 'stop'], ['container', 'rm']):
                    mutations.append(list(args))
                    self.assertNotIn('--force', args)
                    self.assertNotIn('--volumes', args)
                    if args[1] == fail_action:
                        fail_action = None
                        raise OSError('SYNTHETIC_REPLY_LOST_AFTER_' + args[1])
                return result
            common.docker = interrupted
            with self.assertRaises(OSError):
                retirement().retire()
            receipt = retirement().intent.read_bytes()
            self.assertFalse(F.inspect('container', App.container)['State']['Running'])
            # A durable record from another binding cannot authorize recovery.
            retirement().intent.write_bytes(b'foreign-retirement')
            with self.assertRaises(ValueError):
                retirement().retire()
            retirement().intent.write_bytes(receipt)
            def unclean_exit(kind, name):
                value = F.inspect(kind, name)
                if kind == 'container' and name == App.container:
                    value['State']['ExitCode'] = 137
                return value
            common.inspect = unclean_exit
            with self.assertRaises(ValueError):
                retirement().retire()
            common.inspect = F.inspect
            self.assertEqual(len(mutations), 1)  # Neither refusal removes a database.
            with self.assertRaises(ValueError):
                handoff.verify_released()  # Stopped still attached.
            fail_action = 'rm'
            with self.assertRaises(OSError):
                retirement().retire()
            result = retirement().retire()
            self.assertEqual(result['status'], 'purchase-databases-released')
            self.assertFalse(result['releaseReady'])
            before = len(mutations)
            self.assertEqual(retirement().retire(), result)
            self.assertEqual(len(mutations), before)
            self.assertEqual(target_calls, 2)  # source refusal + original target preflight, never after stop.
            self.assertEqual(retirement().intent.read_bytes(), receipt)
            self.assertEqual(sum(args[1] == 'stop' for args in mutations), 2)
            self.assertEqual(sum(args[1] == 'rm' for args in mutations), 2)
            for fixture in fixtures:
                fixture.container = None
            self.assertTrue(handoff.verify_released())
            peer = F.docker(['create', '--network', 'none', '--mount',
                f'type=volume,source={Identity.volume},target=/var/lib/postgresql/data', F.IMAGE]).decode().strip()
            with self.assertRaises(ValueError):
                handoff.verify_released()
            F.docker(['rm', peer])
            peer = None
            self.assertTrue(handoff.verify_released())
            altered = copy.deepcopy(bindings)
            altered['identity-db']['volume'] = altered['app-db']['volume']
            with self.assertRaises(ValueError):
                F.M.DatabaseHandoff(common, lease, lambda: True, altered, scope_sha256=App.scope_sha)
            lease.assert_lease = lambda: False
            with self.assertRaises(ValueError):
                handoff.verify_released()
            lease.assert_lease = lambda: True
            for fixture in fixtures:
                identifier = F.docker(['run', '-d', '--network', 'none', '--log-driver', 'none',
                    '--mount', f'type=volume,source={fixture.volume},target=/var/lib/postgresql/data', F.IMAGE]).decode().strip()
                successors.append(identifier)
                for _ in range(60):
                    probe = F.subprocess.run(['docker', 'exec', identifier, 'psql', '-X', '-qAt', '-U', 'synthetic_test',
                        '-c', 'SELECT value FROM handoff_marker;'], capture_output=True, timeout=5)
                    if probe.returncode == 0:
                        break
                    F.time.sleep(0.2)
                self.assertEqual(probe.returncode, 0, probe.stderr.decode(errors='replace'))
                self.assertEqual(probe.stdout.decode().strip(), fixture.role)
            # Once the successor owns the volumes this pre-start check must fail.
            with self.assertRaises(ValueError):
                handoff.verify_released()
        finally:
            for identifier in successors:
                F.docker(['rm', '-f', identifier])  # Only IDs created by this test.
            if peer:
                F.docker(['rm', peer])
            for fixture in reversed(fixtures):
                if fixture.container and not F.docker(['container', 'ls', '-aq', '--no-trunc', '--filter', 'id=' + fixture.container]).strip():
                    fixture.container = None
                fixture.tearDownClass()


if __name__ == '__main__':
    unittest.main()
