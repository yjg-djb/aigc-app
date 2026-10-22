"""Independent local fixtures; never operate production Docker/systemd/databases."""
import copy
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import types
import unittest
from unittest import mock


HERE = Path(__file__).resolve().parent
REPO_DEPS = HERE.parent / 'creation-review11-release-20261021'
DEPS = Path(os.environ['REVIEW11_DEPS']) if 'REVIEW11_DEPS' in os.environ else (
    REPO_DEPS if REPO_DEPS.is_dir() else HERE.parent / 'release11-controller')
HOST = Path(os.environ['REVIEW11_HOST']) if 'REVIEW11_HOST' in os.environ else (
    REPO_DEPS if REPO_DEPS.is_dir() else HERE.parent / 'release11-host-adapter')


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    sys.modules[name] = value
    spec.loader.exec_module(value)
    return value


M = load('previous_only_under_test', HERE / 'recover-previous.py')
R = load('previous_runtime_under_test', DEPS / 'runtime-retention-cutover.py')
J = load('previous_posix_under_test', HOST / 'posix_release_journal.py')
A = load('previous_actions_under_test', DEPS / 'durable_action_log.py')


class Common:
    @staticmethod
    def directory(path):
        meta = path.lstat()
        M.require(path.is_dir() and not path.is_symlink() and meta.st_uid == 0 and not meta.st_mode & 0o022)


class IncidentTest(unittest.TestCase):
    def setUp(self):
        self.temp = Path(tempfile.mkdtemp(prefix='previous-only-', dir='/root'))
        self.old_original = M.ORIGINAL
        M.ORIGINAL = self.temp / 'original'
        M.ORIGINAL.mkdir(mode=0o700)
        self.entry_sha = M.ORIGINAL_ENTRY_SHA
        self.plan = self.make_plan()
        self.auto = self.make_plan(self.plan)
        self.write('plan.json', self.plan)
        self.write('recovery-plan.json', self.auto)
        self.write('live-observation.json', {'fixture': 'local-readonly'})
        self.failure = dict(format='ido-review11-controller-failure-v1', status='recovery-required',
            code='REVIEW11_CONTROLLER_REFUSED', failedPhase='maintenance-takeover', originalActionOutcomeKnown=True,
            automaticRetry=False, automaticDatabaseRestore=False, rawDatabaseRowsEmitted=False, rolloutReady=False,
            writersCurrentlyStoppedVerified=True, executionId=self.plan['executionId'], scopeSha256=self.plan['scopeSha256'],
            pendingOriginalAction=None, recovery={'status': 'closed-stopped-recovery-required', 'oldRuntimeReopened': False,
                'reason': 'ORIGINAL_MUTATION_OR_VOLUME_RELEASE_NOT_PROVEN'})
        self.write('failure-receipt.json', self.failure)
        self.create_logs('journal', self.plan, M.FORWARD_ACTIONS, M.MAIN_EVENTS)
        self.create_logs('recovery-journal', self.auto, M.STOP_ACTIONS, ())

    def tearDown(self):
        M.ORIGINAL = self.old_original
        shutil.rmtree(self.temp)

    def make_plan(self, old=None):
        values = dict(format='ido-review11-controller-plan-v1', executionId=('a' if old is None else 'b') * 32,
            leaseId=('c' if old is None else 'd') * 32, windowId=('e' if old is None else 'f') * 32,
            stopClaimId=('1' if old is None else '2') * 32, deadlineMonotonicNs=123456789,
            sourceCommit=M.SOURCE, entrySha256=self.entry_sha, v4Sha256=M.V4_SHA,
            parentManifestSha256=R.PINS['before']['manifestSha256'], parentTemplateSha256=R.PINS['before']['templateSha256'],
            candidateManifestSha256=R.PINS['after']['manifestSha256'], candidateTemplateSha256=R.PINS['after']['templateSha256'],
            databaseIdentities={'app-db': {'database': 'ido_mobile_candidate_' + M.ID,
                'systemIdentifier': '7683155203019587622', 'databaseOid': '16384'},
                'identity-db': {'database': 'keycloak', 'systemIdentifier': '7683155203019587000', 'databaseOid': '16385'}},
            liveObservationSha256=M.digest({'fixture': 'local-readonly'}) if old is None else M.digest({}))
        if old is not None:
            values.update(recoveryOfScopeSha256=old['scopeSha256'], recoveryAttempt=1, containmentOnly=False)
        return {**values, 'scopeSha256': M.digest(values)}

    def write(self, name, value):
        path = M.ORIGINAL / name
        if path.exists():
            path.chmod(0o600)
        path.write_bytes(M.canonical(value))
        path.chmod(0o400)

    def create_logs(self, prefix, plan, actions, events):
        root = M.ORIGINAL / prefix
        root.mkdir(mode=0o700)
        Path(str(root) + '-actions').mkdir(mode=0o700)
        main = J.ReleaseJournal(str(root), J.Binding(**M.plan_binding(plan)))
        main.persist_intent()
        main.consume_stop_claim()
        log = A.DurableActionLog(main, J, lambda: True)
        for action in actions:
            scope = M.digest({'scope': plan['scopeSha256'], 'action': action})
            if action == 'candidate-stage':
                scope = R._scope(types.SimpleNamespace(execution_id=plan['executionId']), action)
            log.claim(action, {'scopeSha256': scope})
            log.record(action, {'verified': True, 'resultSha256': M.digest(True)})
        for event in events:
            main.append_event(event, M.digest(True))
        log.close()
        main.close()

    def evidence(self):
        return M.IncidentEvidence(Common(), lambda: True, self.entry_sha, R.PINS)

    def test_real_posix_journal_and_actions_are_read_without_mutating(self):
        before = {p: p.stat().st_mtime_ns for p in M.ORIGINAL.rglob('*')}
        evidence = self.evidence()
        self.assertTrue(evidence.recheck())
        self.assertFalse(evidence.summary['databaseMutationClaimed'])
        self.assertFalse(evidence.summary['oldRuntimeStartAuthorized'])
        self.assertEqual(before, {p: p.stat().st_mtime_ns for p in M.ORIGINAL.rglob('*')})

    def test_pending_original_claim_is_not_treated_as_no_database_action(self):
        (M.ORIGINAL / 'journal-actions/action-000008.json').unlink()
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_missing_pending_field_is_not_null(self):
        del self.failure['pendingOriginalAction']
        self.write('failure-receipt.json', self.failure)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_newer_phase_or_maintenance_receipt_is_not_accepted(self):
        self.failure['maintenance'] = {'lastPhase': 'initial'}
        self.write('failure-receipt.json', self.failure)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_false_and_zero_are_not_equivalent_evidence(self):
        self.failure['recovery']['oldRuntimeReopened'] = 0
        self.write('failure-receipt.json', self.failure)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_unexpected_db_claim_or_extra_file_refused(self):
        path = M.ORIGINAL / 'journal-actions/action-000009.json'
        path.write_bytes(b'{}\n'); path.chmod(0o400)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_chain_corruption_and_truncated_record_refused(self):
        path = M.ORIGINAL / 'journal-actions/action-000004.json'
        value = json.loads(path.read_bytes())
        value['previousSha256'] = '0' * 64
        path.chmod(0o600); path.write_bytes(M.canonical(value) + b'\n'); path.chmod(0o400)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_cross_execution_record_refused(self):
        source = M.ORIGINAL / 'recovery-journal-actions/action-000001.json'
        target = M.ORIGINAL / 'journal-actions/action-000001.json'
        target.chmod(0o600); target.write_bytes(source.read_bytes()); target.chmod(0o400)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_same_bytes_replaced_inode_refused_on_recheck(self):
        evidence = self.evidence()
        path = M.ORIGINAL / 'failure-receipt.json'
        raw = path.read_bytes()
        temporary = self.temp / 'replacement'
        temporary.write_bytes(raw); temporary.chmod(0o400)
        os.replace(temporary, path)
        with self.assertRaises(M.RecoveryRefused): evidence.recheck()

    def test_hardlinked_record_refused(self):
        os.link(M.ORIGINAL / 'failure-receipt.json', self.temp / 'link')
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_symlink_record_refused(self):
        path = M.ORIGINAL / 'failure-receipt.json'
        target = self.temp / 'receipt'
        path.rename(target); path.symlink_to(target)
        with self.assertRaises(M.RecoveryRefused): self.evidence()

    def test_original_plan_entry_pin_mismatch_refused(self):
        with self.assertRaises(M.RecoveryRefused):
            M.IncidentEvidence(Common(), lambda: True, '0' * 64, R.PINS)

    def test_original_controller_generates_exact_incident_schema(self):
        """Real 6bec Controller + POSIX journal/actions; synthetic business boundary."""
        O = load('original_controller_incident_replay', DEPS / 'release-controller.py')
        default_v4 = HERE.parent.parent / 'deliverables/creation-review11-release-20261022-process-observation-v4/creation-review11-process-observation-v4.py'
        sealed = Path(os.environ.get('REVIEW11_TEST_V4', str(default_v4))).read_bytes()
        self.assertEqual((len(sealed), M.sha(sealed)), (M.V4_BYTES, M.V4_SHA))
        shutil.rmtree(M.ORIGINAL)
        state = {'running': True, 'gate': True, 'timer': True}
        class C(Common):
            @staticmethod
            def fsync_directory(path):
                fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
                try: os.fsync(fd)
                finally: os.close(fd)
            @staticmethod
            def write_new(path, raw, mode):
                fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
                with os.fdopen(fd, 'wb') as stream:
                    stream.write(raw); stream.flush(); os.fsync(stream.fileno())
                C.fsync_directory(path.parent)
            @staticmethod
            def read(path, limit=2 * 1024 * 1024, mode=None):
                raw = path.read_bytes()
                assert len(raw) <= limit
                return raw
        h = types.SimpleNamespace(C=C, folder=M.ORIGINAL, lease=lambda: True, cleanup_mode=False,
            prepared=types.SimpleNamespace(recheck=lambda: True, parent_files={
                'runtime/linux-runtime-template.json': b'template',
                'release/' + M.ID + '/service-start.sh': b'correct-public-member'}),
            capture_database_identities=lambda: copy.deepcopy(self.plan['databaseIdentities']),
            verify_delivery=lambda **kw: True, verify_release_inputs=lambda: True,
            verify_startup_tls=lambda: True, preflight_credentials=lambda: True,
            close_gates=lambda: state.update(gate=False) or True,
            stop_retention=lambda: state.update(timer=False) or True,
            stop_runtime=lambda: state.update(running=False) or True,
            emergency_close=lambda: state.update(gate=False) or True,
            emergency_stop=lambda: state.update(running=False, timer=False) or True,
            stopped=lambda: not any(state.values()), reader=types.SimpleNamespace(read=lambda: {
                'runtimeTemplateSha256': R.PINS['before']['templateSha256'], 'status': 'stopped'}))
        def stage(host, prepared):
            # Use original producer algorithms, not hand-authored metadata.
            R._claim(host, 'candidate-stage')
            return R._record(host, 'candidate-stage', {'status': 'candidate-staged-local-fixture', 'filesWritten': 101})
        modules = dict(journal=J, actions=A, runtime=types.SimpleNamespace(PINS=R.PINS, stage=stage),
            boundary=types.SimpleNamespace(), lifecycle=types.SimpleNamespace(), observation=types.SimpleNamespace(),
            v4=types.SimpleNamespace(), backup=types.SimpleNamespace(preflight_backup_dependencies=lambda guard: True))
        entry = b'local-original-entry-schema-test'
        controller = O.Controller(h, modules, sealed, entry)
        controller._live = lambda: {'fixture': 'live-observation-not-production-proof'}
        try:
            failure = controller.run()
            self.assertEqual(failure['failedPhase'], 'maintenance-takeover')
            self.assertEqual(failure['recovery']['status'], 'closed-stopped-recovery-required')
            self.assertTrue(failure['writersCurrentlyStoppedVerified'])
            self.assertNotIn('maintenance', failure)
        finally:
            controller.close()
        evidence = M.IncidentEvidence(C(), lambda: True, M.sha(entry), R.PINS)
        self.assertTrue(evidence.recheck())
        self.assertEqual(len(evidence.chains['journal-actions']['payloads']), 8)
        self.assertEqual(len(evidence.chains['journal']['payloads']), 6)
        self.assertEqual(len(evidence.chains['recovery-journal-actions']['payloads']), 4)


class RecoveryHelpersTest(unittest.TestCase):
    def bare(self):
        c = object.__new__(M.RecoveryOnly)
        c.plan = {'executionId': 'a' * 32, 'scopeSha256': 'b' * 64,
            'parentTemplateSha256': R.PINS['before']['templateSha256']}
        c.active_plan = c.plan
        c.returned, c.started, c.opened = True, False, False
        c._guard = lambda: True
        c._stopped = lambda: True
        c.boundary = types.SimpleNamespace(verify_released=lambda: True)
        c.documents = {name: {'bound': name} for name in ('database-identities.json', 'fresh-observation.json', 'database-returned.json')}
        c.proof_pins = {name: M.digest(value) for name, value in c.documents.items()}
        c._read = lambda name: c.documents[name]
        c.host = types.SimpleNamespace(cleanup_mode=False)
        return c

    def test_volume_return_is_real_not_forced_flag(self):
        c = self.bare(); c.boundary.verify_released = lambda: False
        with self.assertRaises(M.RecoveryRefused): c._fresh_guard()

    def test_replayed_or_changed_fresh_proof_refused(self):
        for name in ('database-identities.json', 'fresh-observation.json', 'database-returned.json'):
            c = self.bare(); c.documents[name]['bound'] = 'another-execution'
            with self.subTest(name=name), self.assertRaises(M.RecoveryRefused): c._fresh_guard()

    def test_no_return_or_wrong_active_plan_refused(self):
        c = self.bare(); c.returned = False
        with self.assertRaises(M.RecoveryRefused): c._fresh_guard()
        c = self.bare(); c.active_plan = {**c.plan, 'executionId': 'c' * 32}
        with self.assertRaises(M.RecoveryRefused): c._fresh_guard()

    def test_current_lease_and_window_loss_blocks_every_fresh_guard(self):
        c = self.bare()
        c._pre_guard = c._root_guard = lambda: True
        c.last_clock = 10
        c.active_plan = {'deadlineMonotonicNs': 20}
        c.clock_ns = lambda: 20
        with self.assertRaises(M.RecoveryRefused): M.RecoveryOnly._guard(c)
        c.clock_ns = lambda: 9
        with self.assertRaises(M.RecoveryRefused): M.RecoveryOnly._guard(c)

    def test_old_selection_is_observed_without_any_transition_or_new_image(self):
        c = self.bare()
        calls, inspected = [], []
        state = {'runtimeTemplateSha256': c.plan['parentTemplateSha256']}
        def systemctl(*args, **kwargs):
            calls.append(args)
            if args[0] == 'show': return b'inactive\n'
            return b''
        c.host = types.SimpleNamespace(cleanup_mode=False, selected=lambda: 'before',
            binding=types.SimpleNamespace(verify_effective_units=lambda key: key == 'before'),
            verify_startup_tls=lambda: {'status': 'startup-tls-verified'}, reader=types.SimpleNamespace(read=lambda: state),
            C=types.SimpleNamespace(inspect=lambda kind, image: inspected.append(image) or {'Id': image}), systemctl=systemctl)
        c.m = {'runtime': types.SimpleNamespace(PINS=R.PINS, UNITS=R.UNITS, MAIN=R.MAIN,
            verify_artifacts=lambda host, key, opened: key == 'before' and opened is False)}
        records = []
        c._action = lambda name, operation: records.append((name, operation())) or records[-1][1]
        c._start_previous()
        self.assertEqual([name for name, _ in records], ['recovery-select', 'recovery-start'])
        self.assertFalse(records[0][1]['selectionChanged'])
        self.assertFalse(records[0][1]['selectionMutationDispatched'])
        self.assertEqual([row for row in calls if row[0] == 'start'], [('start', R.MAIN)])
        self.assertFalse(any(row[0] == 'daemon-reload' for row in calls))
        self.assertEqual(set(inspected), {R.PINS['before']['apiImage'], R.PINS['before']['agentImage']})

    def test_identity_mismatch_of_either_role_rejects_fixed_readonly_query(self):
        for wrong in M.ROLES:
            c = self.bare(); commands = []
            c.plan['databaseIdentities'] = {role: {'database': role, 'systemIdentifier': '123', 'databaseOid': '456'} for role in M.ROLES}
            def source(role):
                return {'containerId': '1' * 64 if role == 'app-db' else '2' * 64,
                    'user': role, 'database': role, 'volume': role, 'image': 'sha256:' + '3' * 64}
            owned = types.SimpleNamespace(recheck=lambda: True, source=source)
            def docker(args, raw, **kw):
                commands.append((args, raw))
                role = args[args.index('-U') + 1]
                value = dict(c.plan['databaseIdentities'][role])
                if role == wrong: value['databaseOid'] = '457'
                return M.canonical(value)
            c.host.C = types.SimpleNamespace(docker=docker)
            c.m = {'boundary': types.SimpleNamespace(decode=lambda raw: json.loads(raw))}
            c._write = lambda *args: self.fail('mismatch must not persist identity proof')
            with self.subTest(role=wrong), self.assertRaises(M.RecoveryRefused): c._identities(owned)
            self.assertTrue(commands)
            self.assertTrue(all(raw == M.IDENTITY_SQL for _, raw in commands))

    def test_claim_or_operation_failure_never_retries(self):
        for fail_at in ('claim', 'operation', 'record'):
            c = self.bare(); calls = []
            def do(name):
                calls.append(name)
                if name == fail_at: raise SystemExit('PRIVATE_SENTINEL')
                return {'freshDispatchClaim': True, 'durableAcknowledged': True}
            c.actions = types.SimpleNamespace(claim=lambda *args: do('claim'), record=lambda *args: do('record'))
            with self.subTest(at=fail_at), self.assertRaises(SystemExit):
                c._action('recovery-start', lambda: do('operation'))
            self.assertEqual(calls.count(fail_at), 1)

    def test_failure_has_one_independent_stop_attempt_and_no_db_cleanup(self):
        for bad_containment in (False, True):
            c = self.bare(); calls = []
            c.phase, c.mutation_attempted, c.databases = 'recovery-start', True, None
            c.host.emergency_close = lambda: calls.append('close') or True
            c.host.emergency_stop = lambda: calls.append('stop') or True
            c._emergency_stop = lambda: calls.append('stop') or True
            c._new_plan = lambda **kw: calls.append('containment-plan')
            def log(**kw):
                calls.append('containment-log')
                if bad_containment: raise SystemExit('PRIVATE_SENTINEL')
            c._open_log = log
            c._action = lambda name, fn: fn()
            c._containment_stopped = lambda: True
            c._write = lambda name, value: value
            result = c._failed()
            self.assertEqual(calls.count('containment-plan'), 1)
            self.assertEqual(calls.count('containment-log'), 1)
            self.assertNotIn('PRIVATE_SENTINEL', json.dumps(result))
            self.assertFalse(result['automaticRetry'])
            self.assertFalse(result['automaticDatabaseRestore'])
            if bad_containment:
                self.assertIsNone(result['writersCurrentlyStoppedVerified'])
                self.assertNotIn('close', calls)
            else:
                self.assertEqual(calls[-2:], ['close', 'stop'])
                self.assertIs(result['writersCurrentlyStoppedVerified'], True)

    def test_cleanup_guard_does_not_reuse_failed_forward_evidence(self):
        c = self.bare(); calls = []
        c.host.cleanup_mode = True
        c._pre_guard = lambda: self.fail('forward evidence must not authorize containment')
        c._root_guard = lambda: calls.append('independent-root-and-lease') or True
        c.clock_ns, c.last_clock = lambda: 20, 10
        c.active_plan = {'deadlineMonotonicNs': 19}
        self.assertTrue(M.RecoveryOnly._guard(c))
        self.assertEqual(calls, ['independent-root-and-lease'])

    def test_containment_stops_only_fixed_old_targets_once_and_never_uses_old_absence_reader(self):
        c = self.bare(); c.host.cleanup_mode = True; calls = []
        c.host.gates = {'one': types.SimpleNamespace(verify=lambda: False)}
        c.host._emergency_runtime_binding = lambda: True
        c.host._emergency_retention_binding = lambda: self.fail('legacy missing-unit reader used')
        c.host.systemctl = lambda *args, **kwargs: calls.append(args) or b''
        c._new_retention_absent = c._containment_stopped = lambda: True
        c.m = {'runtime': types.SimpleNamespace(PREVIOUS_RETENTION=R.PREVIOUS_RETENTION,
            UNITS=R.UNITS, _unit=lambda *args: {'LoadState': 'loaded'}, _verify_old_retention=lambda host: True)}
        self.assertTrue(c._emergency_stop())
        self.assertEqual(calls, [('disable', R.PREVIOUS_RETENTION + '.timer'),
            ('stop', R.PREVIOUS_RETENTION + '.timer'), ('stop', R.PREVIOUS_RETENTION + '.service'), ('stop', *R.UNITS)])
        calls.clear()
        def uncertain(*args, **kwargs):
            calls.append(args)
            raise SystemExit('PRIVATE_SENTINEL')
        c.host.systemctl = uncertain
        with self.assertRaises(SystemExit): c._emergency_stop()
        self.assertEqual(len(calls), 1)


class AbsenceProbeTest(unittest.TestCase):
    RAW = b'LoadState=not-found\nUnitFileState=\nActiveState=inactive\nSubState=dead\nFragmentPath=\nDropInPaths=\nNeedDaemonReload=no\n'

    def probe(self, raw=RAW, code=4, lease=None):
        original = M.subprocess.Popen
        self.children, self.argv = [], []
        def spawn(argv, **kw):
            self.argv.append(argv)
            self.assertEqual(argv[:3], ['/usr/bin/systemctl', 'show', R.RETENTION + '.service'])
            self.assertIn('--all', argv)
            self.assertEqual(kw['stderr'], M.subprocess.DEVNULL)
            child = original([sys.executable, '-I', '-B', '-c',
                'import os; os.write(1,' + repr(raw) + '); os._exit(' + str(code) + ')'], **kw)
            self.children.append(child)
            return child
        with mock.patch.object(M.subprocess, 'Popen', side_effect=spawn):
            return M.absent_unit_probe(R.RETENTION, 'service', lease or (lambda: True))

    def test_real_pipe_accepts_exit_zero_or_four_only_for_exact_sparse_absence(self):
        for code in (0, 4):
            leases = []
            value = self.probe(code=code, lease=lambda: leases.append(True) or True)
            self.assertEqual(value['LoadState'], 'not-found')
            self.assertNotIn('MainPID', value)
            self.assertEqual(len(leases), 2)
            self.assertEqual(len(self.children), 1)
            self.assertIsNotNone(self.children[0].poll())

    def test_exit_four_does_not_turn_other_failure_or_loaded_running_into_absence(self):
        for raw, code in ((self.RAW, 1), (self.RAW, 3), (b'', 4),
                (self.RAW.replace(b'not-found', b'loaded'), 4),
                (self.RAW.replace(b'inactive', b'active'), 4),
                (self.RAW + b'MainPID=17\n', 4), (self.RAW + b'Unknown=1\n', 4),
                (self.RAW + b'LoadState=not-found\n', 4)):
            with self.subTest(code=code, raw=raw[:40]), self.assertRaises(M.RecoveryRefused):
                self.probe(raw, code)

    def test_output_is_bounded_and_child_is_reaped(self):
        with self.assertRaises(M.RecoveryRefused): self.probe(b'x' * 20000)
        self.assertEqual(len(self.children), 1)
        self.assertIsNotNone(self.children[0].poll())

    def test_guard_failure_and_unknown_target_dispatch_nothing(self):
        def fail(): raise SystemExit('PRIVATE_SENTINEL')
        with mock.patch.object(M.subprocess, 'Popen') as spawn:
            with self.assertRaisesRegex(M.RecoveryRefused, '^REVIEW11_PREVIOUS_ONLY_RECOVERY_REFUSED$'):
                M.absent_unit_probe(R.RETENTION, 'service', fail)
            with self.assertRaises(M.RecoveryRefused):
                M.absent_unit_probe('foreign.service', 'service', lambda: True)
            spawn.assert_not_called()

    def test_asset_appearing_during_readonly_probe_is_rejected_after_query(self):
        c = object.__new__(M.RecoveryOnly); c.original_entry = b'fixture'; changed = []
        c.host = types.SimpleNamespace(lease=lambda: True, C=types.SimpleNamespace(directory=lambda path: True))
        c.m = {'runtime': types.SimpleNamespace(RETENTION=R.RETENTION,
            _retention_assets=lambda *args: [Path('/root/unused/maintenance.py')],
            _asset_present=lambda path: bool(changed))}
        def appear(*args): changed.append(True); return {'LoadState': 'not-found'}
        with mock.patch.object(M, 'absent_unit_probe', side_effect=appear):
            with self.assertRaises(M.RecoveryRefused): c._new_retention_absent()


if __name__ == '__main__':
    unittest.main()
