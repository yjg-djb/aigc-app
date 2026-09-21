"""Unified finish phase on real Progress/receipts; external owners/services are fixtures."""
import types
import unittest
import test_designer_start_boundary as S

F = S.F


class FinishBoundaryTests(unittest.TestCase):
    new_flow = S.StartBoundaryTests.new_flow
    backup = S.StartBoundaryTests.backup
    stage = S.StartBoundaryTests.stage
    tearDown = S.StartBoundaryTests.tearDown
    readback = S.StartBoundaryTests.readback

    def setUp(self):
        S.StartBoundaryTests.setUp(self)
        # Durable retirement fixture; these exact containers have already gone.
        for index, source in enumerate(self.handoff.sources.values()):
            source.binding['containerId'] = str(index + 1) * 64
            source.guard = lambda: self.assertTrue(self.observer.verify())
        self.handoff.released_volume = lambda role: {}
        self.common.docker = lambda args, **kwargs: b''
        self.retirement.intent.unlink()
        self.retirement = F.FLOW.D.DatabaseRetirement(self.handoff,
            self.flow.journal(self.flow.read(self.flow.frozen)), self.plan, guard=lambda: True, target=lambda: None)
        self.common.write_new(self.retirement.intent, self.common.canonical(self.retirement.record), 0o400)
        self.resources = types.SimpleNamespace(C=self.common, sources=self.handoff.sources,
            scope_sha=self.handoff.sources['app-db'].binding['scopeSha256'],
            source=lambda *args: self.fail('Retired source must not be opened'),
            readback=lambda *args: self.fail('Retired maintenance DB must not be queried'))
        self.worker = types.SimpleNamespace(transition_candidate=lambda *args: self.fail('Must not replay transition after retirement'))
        self.binding = types.SimpleNamespace(C=self.common,
            baseline_units=lambda: self.fail('Must not select again after retirement'),
            verify_effective_units=lambda which: self.selected and which == 'after',
            verify_image_delivery=lambda *args: args == (S.E.U.AFTER, S.E.U.MANIFEST, S.E.U.IMAGE),
            successor_health=lambda observer: lambda: self.active and self.healthy and self.closed)
        def successor_database(observer, guard, identity):
            self.assertEqual(identity, self.plan['databaseIdentity'])
            def readback():
                self.assertTrue(guard())
                return self.readback()
            return types.SimpleNamespace(readback=readback)
        self.binding.successor_database = successor_database
        # Retain actual BackupEvidence/immutable receipts, with the existing
        # explicitly synthetic archive verifier from the boundary suite.
        self.flow._engine_factory = lambda *args: self.backup

    def finish(self, recover=False):
        return self.flow.finish_candidate(self.observer, self.resources, self.handoff,
            self.binding, self.worker, None, None, recover=recover)

    def test_retired_databases_go_directly_to_successor_and_replay(self):
        result = self.finish()
        self.assertEqual(result['status'], 'candidate-ready-closed')
        self.assertEqual(self.finish(), result)
        self.assertEqual(self.commands, ['start'])
        self.assertEqual(self.readbacks, 2)
        self.assertEqual(self.flow.intent.read_bytes(), self.window_bytes)
        self.assertEqual(self.backup_path.read_bytes(), self.backup_bytes)

    def test_cleanup_only_never_starts_even_in_valid_window(self):
        result = self.flow.finish_candidate(self.observer, self.resources, self.handoff,
            self.binding, self.worker, None, None, cleanup_only=True)
        self.assertEqual(result, dict(status='maintenance-databases-retired', admissionOpened=False, servicesStarted=False))
        self.assertEqual(self.commands, [])
        self.assertEqual(self.readbacks, 0)

    def test_cleanup_only_recovers_an_existing_start_after_expiry(self):
        self.finish()
        self.now.update(uptime=1810, wall=2800)
        result = self.flow.finish_candidate(self.observer, self.resources, self.handoff,
            self.binding, self.worker, None, None, cleanup_only=True)
        self.assertEqual(result['status'], 'candidate-stopped')
        self.assertEqual(self.commands, ['start', 'stop'])

    def initial_owners(self):
        self.retirement.intent.unlink()
        self.template = F.FIX.G.TEMPLATE
        original_command = self.common.command
        phases = []
        def command(args, **kwargs):
            if args == ['/usr/bin/systemctl', 'daemon-reload']:
                phases.append('select')
                return b''
            if args[1] == 'show' and args[3:] == ['--property=ActiveState', '--value']:
                return b'active' if self.active else b'inactive'
            if args[1] == 'show' and args[-1] == '--property=FragmentPath,DropInPaths,NeedDaemonReload':
                unit, root = args[2], F.FLOW.U.BASE.ROOT
                folder = root / (unit + '.d')
                return (f'FragmentPath={root / unit}\nDropInPaths={folder / F.FLOW.U.BASE.THEME} {folder / F.FLOW.U.BASE.DROPIN}\nNeedDaemonReload=no\n').encode()
            if args[1] == 'start':
                self.assertTrue(all(not owner['present'] for owner in owners.values()))
                phases.append('start')
            return original_command(args, **kwargs)
        self.common.command = command
        self.binding.baseline_units = lambda: self.units
        def selected(which):
            return which == 'after' and all((F.FLOW.U.BASE.ROOT / (unit + '.d') / F.FLOW.U.BASE.DROPIN).read_bytes() == raw
                for unit, raw in F.FLOW.U.BASE.dropins(F.FLOW.U.AFTER).items())
        self.binding.verify_effective_units = selected
        def transition(guard):
            self.assertTrue(guard())
            phases.append('transition')
            self.template = '05be9a3f7aee42183a4a681edbff2c349f0592cad97e5682f9126ee01eaad263'
            return True
        self.worker.transition_candidate = transition
        owners = {source.binding['containerId']: dict(present=True, running=True)
                  for source in self.handoff.sources.values()}
        for source in self.handoff.sources.values():
            def verify(*, allow_exited=False, source=source):
                owner = owners[source.binding['containerId']]
                self.assertTrue(owner['present'] and (owner['running'] or allow_exited))
                return {}
            source.verify = verify
        def docker(args, **kwargs):
            if args[:3] == ['container', 'ls', '-aq']:
                cid = args[-1].removeprefix('id=')
                return (cid + '\n').encode() if owners[cid]['present'] else b''
            cid = args[-1]
            self.assertTrue(owners[cid]['present'])
            self.assertTrue(self.retirement.intent.exists())
            if args[:2] == ['container', 'stop']:
                self.assertEqual(args[2:4], ['--time', '30'])
                owners[cid]['running'] = False
                phases.append('db-stop')
            elif args[:2] == ['container', 'rm']:
                self.assertFalse(owners[cid]['running'])
                owners[cid]['present'] = False
                phases.append('db-remove')
            else:
                self.fail('Unexpected database operation')
            return b''
        self.common.docker = docker
        self.common.inspect = lambda kind, cid: {'State': dict(Running=owners[cid]['running'],
            Status='running' if owners[cid]['running'] else 'exited', ExitCode=0)}
        def released(role):
            self.assertFalse(owners[self.handoff.sources[role].binding['containerId']]['present'])
            return {}
        self.handoff.released_volume = released
        self.handoff.verify_released = lambda: all(not owner['present'] for owner in owners.values())
        def target(identity):
            self.assertTrue(owners[self.handoff.sources['app-db'].binding['containerId']]['running'])
            return dict(state='target', schema='0138_designer_order_intents', databaseIdentity=identity, admissionOpened=False)
        self.resources.readback = target
        return phases, owners

    def test_first_finish_selects_transitions_retires_then_starts(self):
        phases, owners = self.initial_owners()
        result = self.finish()
        self.assertEqual(result['status'], 'candidate-ready-closed')
        self.assertEqual(phases[-6:], ['transition', 'db-stop', 'db-remove', 'db-stop', 'db-remove', 'start'])
        self.assertIn('select', phases)
        self.assertEqual(self.finish(), result)
        self.assertEqual(self.commands, ['start'])

    def test_partial_retirement_after_expiry_finishes_cleanup_without_restart(self):
        phases, owners = self.initial_owners()
        original = self.common.docker
        def lost_stop(args, **kwargs):
            result = original(args, **kwargs)
            if args[:2] == ['container', 'stop']:
                raise OSError('TEST_DATABASE_STOP_REPLY_LOST')
            return result
        self.common.docker = lost_stop
        with self.assertRaises(OSError):
            self.finish()
        self.assertTrue(self.retirement.intent.exists())
        self.common.docker = original
        self.now.update(uptime=1810, wall=2800)
        with self.assertRaises(ValueError):
            self.finish()  # Cleanup may finish, but the expired start is refused.
        self.assertTrue(all(not owner['present'] for owner in owners.values()))
        self.assertEqual(self.commands, [])
        self.assertEqual(phases.count('transition'), 1)
        self.assertFalse((self.common.PRIVATE / 'designer-service-start-dispatch.json').exists())
        self.assertEqual(self.flow.intent.read_bytes(), self.window_bytes)

    def test_failed_successor_is_stopped_without_old_database_queries(self):
        self.healthy = False
        with self.assertRaisesRegex(RuntimeError, 'CANDIDATE_STOPPED'):
            self.finish()
        self.assertEqual(self.commands, ['start', 'stop'])
        self.assertEqual(self.readbacks, 0)

    def test_lost_start_result_with_unhealthy_successor_is_recovered_once(self):
        self.finish()
        self.healthy = False
        with self.assertRaises(ValueError):
            self.finish()
        self.assertEqual(self.commands, ['start', 'stop'])
        with self.assertRaises(ValueError):
            self.finish()
        self.assertEqual(self.commands, ['start', 'stop'])

    def test_expiry_allows_owned_stop_but_not_another_start(self):
        self.finish()
        self.now.update(uptime=1810, wall=2800)
        self.assertEqual(self.finish(recover=True)['status'], 'candidate-stopped')
        self.assertEqual(self.finish(recover=True)['status'], 'candidate-stopped')
        self.assertEqual(self.commands, ['start', 'stop'])
        with self.assertRaises(ValueError):
            self.finish()
        self.assertEqual(self.commands, ['start', 'stop'])

    def test_wrong_scope_or_selected_state_refuses_all_commands(self):
        self.resources.scope_sha = '0' * 64
        with self.assertRaises(ValueError):
            self.finish()
        self.assertEqual(self.commands, [])
        self.resources.scope_sha = self.handoff.sources['app-db'].binding['scopeSha256']
        self.selected = False
        with self.assertRaises(ValueError):
            self.finish()
        self.assertEqual(self.commands, [])


if __name__ == '__main__':
    unittest.main()
