"""Two real disposable PostgreSQL volumes; synthetic lease/runtime-stop evidence."""
import copy
import types
import unittest
import test_designer_database_containment as F


class HandoffTests(unittest.TestCase):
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
            common = types.SimpleNamespace(inspect=F.inspect, docker=F.docker)
            lease = types.SimpleNamespace(assert_lease=lambda: True)
            bindings = {fixture.role: fixture.binding for fixture in fixtures}
            handoff = F.M.DatabaseHandoff(common, lease, lambda: True, bindings, scope_sha256=App.scope_sha)
            with self.assertRaises(ValueError):
                handoff.verify_released()
            for fixture in fixtures:
                F.docker(['stop', '--time', '30', fixture.container])
            # Exited databases still attached: neither volume can be handed off.
            with self.assertRaises(ValueError):
                handoff.verify_released()
            for fixture in fixtures:
                F.docker(['rm', fixture.container])  # No force, no volume removal.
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
                fixture.tearDownClass()


if __name__ == '__main__':
    unittest.main()
