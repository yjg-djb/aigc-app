"""Actual Linux lease/records/window/backup evidence/service controller composition.
Systemd, target state, sealed archive content and database responses are fixtures.
"""
import types
import unittest
import test_designer_selection_evidence as E

F = E.F
D = F.load(F.ROOT / 'ops/designer-orders/maintenance-database.py')


class StartBoundaryTests(unittest.TestCase):
    new_flow = F.MaintenanceFlowTests.new_flow
    backup = F.MaintenanceFlowTests.backup
    stage = E.SelectionEvidenceTests.stage
    tearDown = F.MaintenanceFlowTests.tearDown

    def setUp(self):
        F.MaintenanceFlowTests.setUp(self)
        self.stage()
        self.active, self.closed, self.healthy, self.selected = False, True, True, True
        self.expire_on_start = False
        self.db_identity = self.plan['databaseIdentity']
        self.db_outcome = 'target'
        self.commands, self.readbacks = [], 0
        self.template = '3a1420f599bb0e3e040852d16ed4374241a9d87c2ead4c7afb93106005893096'
        self.observer = types.SimpleNamespace(C=self.common, progress=self.progress,
            admission=lambda: not self.closed, state=lambda: dict(runtimeTemplateSha256=self.template),
            verify=lambda: not self.active and self.closed)
        scope = {**self.scope, 'stopIntentSha256': F.FLOW.B.digest(self.flow.read(self.flow.intent))}
        scope_sha = F.FLOW.B.digest({'format': 'ido-designer-backup-scope-v1', **scope})
        self.handoff = types.SimpleNamespace(C=self.common, sources={role: types.SimpleNamespace(
            binding=dict(executionId=self.common.ID, scopeSha256=scope_sha, role=role)) for role in ('app-db', 'identity-db')},
            verify_released=lambda: not self.active)
        journal = self.flow.journal(self.flow.read(self.flow.frozen))
        self.retirement = D.DatabaseRetirement(self.handoff, journal, self.plan, guard=lambda: True, target=lambda: None)
        # Explicit preflight fixture; this suite tests consuming the actual
        # bound receipt, not generating it or running maintenance databases.
        self.common.write_new(self.retirement.intent, self.common.canonical(self.retirement.record), 0o400)
        def command(args, **kwargs):
            self.assertEqual(args[0], '/usr/bin/systemctl')
            action = args[1]
            if action == 'show':
                self.assertEqual(args[3:], ['--property=LoadState,ActiveState,Result', '--all'])
                active = self.active and args[2] == F.FLOW.V.BASE.MAIN
                return ('LoadState=loaded\nActiveState=' + ('active' if active else 'inactive') + '\nResult=success\n').encode()
            self.commands.append(action)
            if action == 'start':
                self.assertEqual(args[2:], [F.FLOW.V.BASE.MAIN])
                self.active = True
                if self.expire_on_start:
                    self.now.update(uptime=1810, wall=2800)
            elif action == 'stop':
                self.assertEqual(args[2:], [F.FLOW.V.BASE.MAIN, F.FLOW.V.BASE.RECOVERY])
                self.active = False
            else:
                self.fail('Unexpected command')
            return b''
        self.common.command = command

    def readback(self):
        self.assertTrue(self.active, 'Must not query the retired maintenance database')
        self.readbacks += 1
        return dict(state=self.db_outcome, schema='0138_designer_order_intents',
                    databaseIdentity=self.db_identity, admissionOpened=False)

    def control(self):
        return self.new_flow().prepare_service_control(self.observer, self.retirement, self.backup,
            selected=lambda: self.selected, ready=lambda: self.active and self.healthy and self.closed,
            readback=self.readback, delivery=lambda *args: args == (E.U.AFTER, E.U.MANIFEST, E.U.IMAGE))

    def test_start_queries_only_successor_and_replay_checks_live_database(self):
        result = self.control().start()
        self.assertEqual(result['status'], 'candidate-ready-closed')
        self.assertEqual(self.control().start(), result)
        self.assertEqual((self.commands, self.readbacks, self.backups), (['start'], 2, 1))
        self.assertEqual(self.flow.intent.read_bytes(), self.window_bytes)
        self.assertEqual(self.backup_path.read_bytes(), self.backup_bytes)
        self.assertEqual(self.progress.value['revision'], 10)

    def test_unhealthy_app_never_queries_db_and_is_stopped(self):
        self.healthy = False
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control().start()
        self.assertEqual((self.commands, self.readbacks), (['start', 'stop'], 0))

    def test_wrong_live_database_is_stopped(self):
        self.db_identity = '0' * 64
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control().start()
        self.assertEqual((self.commands, self.readbacks), (['start', 'stop'], 1))

    def test_window_expiring_during_start_allows_owned_cleanup_not_restart(self):
        self.expire_on_start = True
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.control().start()
        with self.assertRaises(ValueError):
            self.control().start()
        self.assertEqual(self.commands, ['start', 'stop'])
        self.assertEqual(self.flow.intent.read_bytes(), self.window_bytes)

    def test_missing_retirement_receipt_blocks_all_service_commands(self):
        self.retirement.intent.unlink()
        with self.assertRaises(FileNotFoundError):
            self.control().start()
        self.assertEqual((self.commands, self.readbacks), ([], 0))

    def test_wrong_target_template_or_units_or_open_gate_refuses_start(self):
        for attribute, value in [('template', F.FIX.G.TEMPLATE), ('selected', False), ('closed', False)]:
            original = getattr(self, attribute)
            setattr(self, attribute, value)
            with self.subTest(attribute=attribute), self.assertRaises(ValueError):
                self.control().start()
            setattr(self, attribute, original)
        self.assertEqual(self.commands, [])

    def test_retirement_scope_must_match_original_stop_backup_boundary(self):
        self.handoff.sources['app-db'].binding['scopeSha256'] = '0' * 64
        with self.assertRaises(ValueError):
            self.control()
        self.assertEqual(self.commands, [])


if __name__ == '__main__':
    unittest.main()
