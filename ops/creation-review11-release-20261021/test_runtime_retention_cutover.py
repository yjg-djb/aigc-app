"""Directed real-component tests with public fixtures, no private runtime or server.

Linux-only staging cases exercise actual fd/fsync/renameat2 in a new /root temp
directory; all systemd/Docker/SQL effects remain injected recording fakes.
"""
import contextlib
import copy
import importlib.util
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
PUBLIC = Path('/public') if sys.platform == 'linux' else Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/ops/creation-review11-release-20261021')
SEALED_BASE = Path('/base-v2.py') if sys.platform == 'linux' else PUBLIC.parents[1] / 'deliverables/creation-review11-release-20261021-database-observation-v2/creation-review11-database-observation-v2.py'


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    sys.modules[name] = m
    spec.loader.exec_module(m)
    return m


M = load(HERE / 'runtime-retention-cutover.py', 'runtime_retention_cutover_tested')


class Log:
    def __init__(self):
        self.claims, self.records = {}, {}
        self.fail_record = False

    def claim(self, action, value):
        if action in self.claims:
            raise ValueError('already consumed')
        self.claims[action] = value
        return {'freshDispatchClaim': True, 'claimSha256': M.sha(M.canonical(value))}

    def record(self, action, value):
        if self.fail_record:
            raise RuntimeError('private disk error')
        self.records[action] = value
        return {'recordSha256': M.sha(M.canonical(value))}


class Host:
    def __init__(self):
        self.execution_id = 'a' * 32
        self.actionlog = Log()
        self.calls = []
        self.key, self.running, self.open = 'before', False, False
        self.stop_ok, self.health_ok, self.tls = True, True, True
        self.fail_start, self.fail_select = False, False
        self.images = {v[k] for v in M.PINS.values() for k in ('apiImage', 'agentImage')}
        self.mutated_image = None
        self.reader = types.SimpleNamespace(read=self.read_state)
        self.binding = types.SimpleNamespace(verify_effective_units=lambda key: key == self.key)
        self.health = types.SimpleNamespace(verify_ready=lambda key, opened: self.health_ok and self.running and key == self.key and self.open == opened)
        self.C = types.SimpleNamespace(inspect=self.inspect, PRIVATE=Path('/var/lib/ido-ai-deployment-' + M.ID),
                    read=self.read, write_new=self.write, command=self.command, docker=self.docker, directory=lambda p: None)
        self.folder = self.C.PRIVATE / 'creation-review11-switch-test'
        self.entry = b'# synthetic authenticated root entry\n'
        self.controller_entry_sha256 = M.sha(self.entry)
        self.files = {}
        self.units = {}
        for name in (M.RETENTION, M.PREVIOUS_RETENTION):
            for kind in ('timer', 'service'):
                self.units[name + '.' + kind] = {'LoadState': 'loaded', 'UnitFileState': 'disabled' if kind == 'timer' else 'static',
                    'ActiveState': 'inactive', 'SubState': 'dead', 'FragmentPath': str(M.UNIT_ROOT / (name + '.' + kind)),
                    'DropInPaths': '', 'NeedDaemonReload': 'no', 'MainPID': '0'}
        self.lease_ok, self.complete_ok, self.catalog_ok = True, True, True
        self.db = types.SimpleNamespace(binding=lambda state: ('d' * 64, 'db-image', 0, 'start-generation'))
        self.sql_result = M.canonical({'pruned': 0, 'viewingHistoryPruned': 0})

    def guard(self, phase):
        self.calls.append(('guard', phase))
        return self.lease_ok

    def lease(self): return self.lease_ok
    def stopped(self): return self.stop_ok and not self.running and not self.open
    def selected(self): return self.key
    def verify_startup_tls(self): return self.tls
    def web_health(self, key): return self.health_ok
    def https(self, method, path, limit):
        self.calls.append(('https', method, path, limit))
        return 200, M.canonical(dict(ok=self.health_ok, status='ready', releaseSha='f' * 40, checkout=M.CHECKOUT))
    def daily_completion_guard(self): return self.complete_ok
    def retention_handoff_guard(self): return self.complete_ok
    def daily_catalog_guard(self): return self.catalog_ok

    def read_state(self):
        return {'runtimeTemplateSha256': M.PINS[self.key]['templateSha256'],
                'resources': {'container': {'api': 'b' * 64, 'agent': 'c' * 64}}}

    def inspect(self, kind, identifier):
        if kind == 'image':
            if identifier not in self.images:
                raise RuntimeError('image missing')
            return {'Id': identifier}
        role = 'apiImage' if identifier == 'b' * 64 else 'agentImage'
        return {'Id': identifier, 'Image': self.mutated_image or M.PINS[self.key][role],
                'State': {'Running': self.running, 'Restarting': False, 'OOMKilled': False}}

    def select(self, reverse=False):
        self.calls.append(('select', reverse))
        if self.fail_select:
            self.key = 'mixed'
            raise RuntimeError('partial selection')
        self.key = 'before' if reverse else 'after'

    def systemctl(self, *args, **kwargs):
        self.calls.append(('systemctl', args))
        if args[0] == 'show' and args[1] in M.UNITS:
            return b'inactive\n'
        if args[0] == 'show':
            keys = next(item.removeprefix('--property=') for item in args if item.startswith('--property=')).split(',')
            return ''.join(k + '=' + self.units[args[1]][k] + '\n' for k in keys).encode()
        if args[0] == 'start':
            self.running = True
            if self.fail_start:
                raise TimeoutError('ambiguous start')
        if args[0] == 'enable':
            self.units[args[2]].update(UnitFileState='enabled', ActiveState='active', SubState='waiting')
        return b''

    def read(self, path, mode=0o444):
        return self.files[str(path)][0]

    def write(self, path, raw, mode):
        assert str(path) not in self.files
        self.files[str(path)] = (raw, mode)
        self.calls.append(('write', str(path)))

    def command(self, args, **kwargs):
        self.calls.append(('command', args))
        return b''

    def docker(self, args, data, **kwargs):
        self.calls.append(('sql', args, data))
        return self.sql_result

    def install_fixture_files(self):
        self.files.update({str(p): value for p, value in M._retention_assets(self, self.entry).items()})


class PreparedStub:
    def __init__(self, files=None):
        self.expected_files = files or {'runtime/code.py': b'# fixture\n', 'public.json': b'{}'}
        self.good = True
    def recheck(self):
        M.require(self.good, 'TEST_SOURCE_CHANGED')
        return True


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        # Orchestration tests isolate the separately tested fixed-byte marker reader.
        patcher = patch.object(M, 'runtime_release_marker', return_value='f' * 40)
        patcher.start(); self.addCleanup(patcher.stop)

    def test_selection_and_start_are_once_and_gate_stays_closed(self):
        h = Host()
        result = M.select_and_start(h, PreparedStub())
        self.assertEqual(result['status'], 'runtime-started-gate-closed')
        self.assertFalse(result['admissionOpen'])
        self.assertEqual(set(h.actionlog.claims), {'candidate-select', 'candidate-start'})
        self.assertEqual([x for x in h.calls if x == ('systemctl', ('start', M.MAIN))], [('systemctl', ('start', M.MAIN))])

    def test_partial_selection_never_starts_or_automatically_recovers(self):
        h = Host()
        h.fail_select = True
        with self.assertRaises(M.CutoverRefused): M.select_and_start(h, PreparedStub())
        self.assertEqual(set(h.actionlog.claims), {'candidate-select'})
        self.assertFalse(any(x[0] == 'systemctl' and x[1][0] == 'start' for x in h.calls))
        self.assertEqual([x for x in h.calls if x[0] == 'select'], [('select', False)])

    def test_ambiguous_start_consumes_claim_and_is_never_retried(self):
        h = Host()
        h.fail_start = True
        with self.assertRaises(M.CutoverRefused): M.select_and_start(h, PreparedStub())
        h.running = False
        with self.assertRaises(M.CutoverRefused): M.select_and_start(h, PreparedStub())
        self.assertEqual(sum(x == ('systemctl', ('start', M.MAIN)) for x in h.calls), 1)

    def test_recovery_requires_fresh_guard_before_any_claim_or_selection(self):
        for callback in (None, lambda: False, lambda: (_ for _ in ()).throw(SystemExit('PRIVATE'))):
            h = Host()
            with self.assertRaises(M.CutoverRefused) as caught:
                M.select_and_start(h, PreparedStub(), 'previous', callback)
            self.assertNotIn('PRIVATE', str(caught.exception))
            self.assertFalse(h.actionlog.claims)
        h = Host()
        count = 0
        def fresh():
            nonlocal count
            count += 1
            return True
        self.assertFalse(M.select_and_start(h, PreparedStub(), 'previous', fresh)['admissionOpen'])
        self.assertGreaterEqual(count, 4)
        self.assertEqual(set(h.actionlog.claims), {'recovery-select', 'recovery-start'})

    def test_lease_tls_missing_image_and_writer_barrier_prevent_dispatch(self):
        for change in (lambda h: setattr(h, 'lease_ok', False), lambda h: setattr(h, 'tls', None),
                       lambda h: setattr(h, 'stop_ok', False), lambda h: h.images.clear()):
            h = Host(); change(h)
            with self.assertRaises(M.CutoverRefused): M.select_and_start(h, PreparedStub())
            self.assertFalse(h.actionlog.claims)

    def test_after_start_wrong_artifact_does_not_open_or_mark_complete(self):
        h = Host(); h.mutated_image = 'sha256:' + '0' * 64
        with self.assertRaises(M.CutoverRefused): M.select_and_start(h, PreparedStub())
        self.assertNotIn('candidate-start', h.actionlog.records)
        self.assertFalse(h.open)

    def test_preparation_rejects_changed_code_before_any_input_read(self):
        snapshot = types.SimpleNamespace(read=lambda *args: self.fail('untrusted code read inputs'))
        with self.assertRaisesRegex(M.CutoverRefused, 'DERIVATION_SOURCE_CHANGED'):
            M.prepare(snapshot, b'raise SystemExit("SECRET")')

    def test_real_derivation_prepare_is_side_effect_free_and_preserves_parent_files(self):
        # Use the repository's public synthetic fixture, then run the actual pure
        # derivation with fixture pins appended to its source. No private runtime.
        f = load(PUBLIC / 'test_runtime_derivation.py', 'public_runtime_fixture')
        d = f.load()
        parent, web = f.make_parent(d), f.make_web(d)
        parent['management-web/index.html'] = b'old index fixture'
        del parent['operations/retained-41.txt']
        old_web = {n.removeprefix('management-web/'): d.pin(b) for n, b in parent.items() if n.startswith('management-web/')}
        parent['runtime/linux-start.py'] = ('MOUNTED_WEB = ' + repr(old_web) + '\n').encode()
        manifest = json.loads(parent[d.MANIFEST])
        manifest['files'] = {n: d.pin(b) for n, b in parent.items() if n != d.MANIFEST}
        parent[d.MANIFEST] = d.canonical(manifest)
        d.PARENT = d.sha(parent[d.MANIFEST])
        receipt = {'status': 'creation-review11-images-built-not-deployed', 'sourceCommit': M.SOURCE,
                   'toolCommit': M.IMAGE_TOOL, 'apiImage': M.PINS['after']['apiImage'], 'agentImage': M.PINS['after']['agentImage']}
        receipt_raw = M.canonical(receipt)
        archive = f.archive(web)
        d.WEB_ARCHIVE = d.pin(archive)
        spec = dict(format='ido-review11-runtime-derivation-v1', sourceCommit=M.SOURCE, imageToolCommit=M.IMAGE_TOOL,
            imageInputsSha256=M.INPUTS_SHA, imageReceiptSha256=M.sha(receipt_raw), apiImage=M.PINS['after']['apiImage'],
            agentImage=M.PINS['after']['agentImage'], engineSourcePolicy=d.SOURCE_POLICY)
        expected = d.derive(parent.__getitem__, web, spec)
        self.assertEqual(len(expected), 101)
        pins = copy.deepcopy(M.PINS)
        for key, files in (('before', parent), ('after', expected)):
            for name, field in ((M.MANIFEST, 'manifestSha256'), (M.TEMPLATE, 'templateSha256'), (M.WEB_MANIFEST, 'webManifestSha256')):
                pins[key][field] = M.sha(files[name])
        source = (PUBLIC / 'derive-runtime.py').read_bytes() + b'\n' + ('\n'.join(name + '=' + repr(getattr(d, name)) for name in
            ('PARENT', 'OLD_TEMPLATE', 'OLD_WEB', 'WEB_ARCHIVE', 'WEB_BUILT', 'WEB_SERVED')) + '\n').encode()
        files = {M.BEFORE + '/' + n: b for n, b in parent.items()}
        files.update({M.RECEIPT: receipt_raw, M.WEB_ARCHIVE: archive})
        calls = []
        snapshot = types.SimpleNamespace(read=lambda path, *args: (calls.append(path), files[path])[1], verify=lambda: None)
        with patch.multiple(M, DERIVATION_SHA=M.sha(source), RECEIPT_SHA=M.sha(receipt_raw), PINS=pins):
            result = M.prepare(snapshot, source)
            self.assertEqual(dict(result.parent_files), parent)
            self.assertEqual(dict(result.expected_files), expected)
            self.assertFalse(result.public_pins['servicesChanged'])
            self.assertEqual(result.public_pins['imagesBuilt'], 0)
            self.assertNotIn('synthetic-public-fixture', repr(result))
            self.assertTrue(result.recheck())
            with self.assertRaises(TypeError): result.expected_files['x'] = b'y'
            # The held snapshot guard detects byte changes in production.
            # Alter a semantically bound value here to exercise the receipt pin.
            files[M.RECEIPT] = M.canonical(dict(receipt, sourceCommit='0' * 40))
            with self.assertRaises(M.CutoverRefused): result.recheck()
        self.assertEqual(len(set(p for p in calls if p.startswith(M.BEFORE + '/'))), 101)


class LiveVerificationTests(unittest.TestCase):
    def setUp(self):
        self.raw = SEALED_BASE.read_bytes()
        self.ns = {'__name__': 'test_pinned_base'}
        exec(compile(self.raw, '<fixture-pinned-base>', 'exec'), self.ns)
        self.expected = self.ns['EXPECTED']
        self.manifest = M.canonical({'apiSourceCommit': 'f' * 40})
        self.template = M.canonical({'compose': {'services': {'api': {'environment': {'APP_RELEASE_SHA': 'f' * 40}}}}})
        pins = copy.deepcopy(M.PINS)
        pins['after']['manifestSha256'] = M.sha(self.manifest)
        pins['after']['templateSha256'] = M.sha(self.template)
        patcher = patch.object(M, 'PINS', pins); patcher.start(); self.addCleanup(patcher.stop)

    def api_host(self):
        h = Host()
        h.files[str(Path(M.AFTER) / M.MANIFEST)] = self.manifest, 0o444
        h.files[str(Path(M.AFTER) / M.TEMPLATE)] = self.template, 0o444
        return h

    def result(self):
        return dict(identity=dict(database=self.ns['DATABASE'], systemIdentifier='7683155203019587622',
            databaseOid='16384', currentUser='postgres', sessionUser='postgres', readOnly='on',
            isolation='repeatable read', rowSecurity='off', superuser='on', inRecovery=False),
            ledger=copy.deepcopy(self.expected['ledger']),
            recommendation=copy.deepcopy(self.expected['catalogs']['recommendation']['expected']),
            viewingHistory=copy.deepcopy(self.expected['catalogs']['viewingHistory']['expected']),
            activity=dict.fromkeys(self.expected['activityKeys'], 0), snapshotTime='2026-10-22T12:00:00.000001Z')

    def test_fixed_live_catalog_sql_and_no_workers_or_mutations(self):
        h = Host(); h.sql_result = M.canonical(self.result())
        self.assertTrue(M.live_database_catalog(h, self.raw))
        sql = [x for x in h.calls if x[0] == 'sql']
        self.assertEqual(len(sql), 1)
        self.assertEqual(sql[0][2], self.ns['sql_for'](self.expected))
        self.assertIn(b'REPEATABLE READ READ ONLY', sql[0][2])
        self.assertTrue(sql[0][2].endswith(b'ROLLBACK;\n'))
        self.assertFalse(h.actionlog.claims)
        self.assertTrue(all(x[0] != 'systemctl' for x in h.calls))

    def test_catalog_identity_ledger_or_table_drift_is_refused(self):
        for key in ('identity', 'ledger', 'recommendation', 'viewingHistory'):
            h = Host(); value = self.result(); value[key] = {} if key != 'ledger' else []
            h.sql_result = M.canonical(value)
            with self.assertRaises(M.CutoverRefused): M.live_database_catalog(h, self.raw)
            self.assertEqual(sum(x[0] == 'sql' for x in h.calls), 1)

    def test_catalog_changed_code_has_zero_dispatch_and_postquery_binding_drift_refused(self):
        h = Host()
        with self.assertRaises(M.CutoverRefused): M.live_database_catalog(h, self.raw + b' ')
        self.assertFalse(h.calls)
        h = Host(); h.sql_result = M.canonical(self.result()); original = h.docker
        def drift(*args, **kwargs):
            value = original(*args, **kwargs)
            h.db.binding = lambda state: ('e' * 64,)
            return value
        h.C.docker = drift
        with self.assertRaisesRegex(M.CutoverRefused, 'BINDING_CHANGED'): M.live_database_catalog(h, self.raw)

    def test_api_reads_only_expected_health_paths_and_rejects_wrong_runtime_marker(self):
        h = self.api_host(); self.assertTrue(M.api_health(h))
        self.assertEqual([x[1:3] for x in h.calls if x[0] == 'https'],
                         [('GET', '/api/health'), ('GET', '/api/health/ready')])
        for change in ({'releaseSha': M.SOURCE}, {'ok': False}, {'checkout': {}}, {'status': 'starting'}):
            h = self.api_host()
            h.https = lambda *a, **k: (200, M.canonical(dict(dict(ok=True, status='ready', releaseSha='f' * 40, checkout=M.CHECKOUT), **change)))
            with self.assertRaises(M.CutoverRefused): M.api_health(h)

    def test_api_marker_is_bound_to_exact_runtime_bytes_and_manifest_value(self):
        h = self.api_host(); h.files[str(Path(M.AFTER) / M.TEMPLATE)] = b'{}', 0o444
        with self.assertRaises(M.CutoverRefused): M.api_health(h)
        self.assertFalse(h.calls)
        h = self.api_host(); bad = M.canonical({'apiSourceCommit': 'e' * 40})
        h.files[str(Path(M.AFTER) / M.MANIFEST)] = bad, 0o444
        with patch.dict(M.PINS['after'], manifestSha256=M.sha(bad)):
            with self.assertRaises(M.CutoverRefused): M.api_health(h)
        self.assertFalse(h.calls)

    def test_external_private_exception_text_is_closed(self):
        for error in (M.CutoverRefused('PRIVATE_SECRET'), KeyboardInterrupt('PRIVATE_SECRET'), SystemExit('PRIVATE_SECRET')):
            h = self.api_host()
            def refused(*args, **kwargs): raise error
            h.https = refused
            with self.assertRaises(M.CutoverRefused) as caught: M.api_health(h)
            self.assertNotIn('PRIVATE', str(caught.exception))
            self.assertEqual(str(caught.exception), 'REVIEW11_RUNTIME_COMPONENT_REFUSED')


@unittest.skipUnless(sys.platform == 'linux', 'POSIX systemd paths; run the complete offline Linux suite')
class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.old_check = patch.object(M, '_verify_old_retention', return_value=None)
        self.old_check.start()
        self.addCleanup(self.old_check.stop)
        patcher = patch.object(M, 'runtime_release_marker', return_value='f' * 40)
        patcher.start(); self.addCleanup(patcher.stop)

    def test_units_real_entry_schedule_tmpdir_and_no_restart(self):
        h = Host()
        service, timer = M.retention_units(h.C.PRIVATE, h.folder / 'maintenance.py')
        self.assertIn(b' retention-review11\n', service)
        self.assertIn(b'Restart=no\n', service)
        self.assertIn(b'TimeoutStartSec=180\n', service)
        self.assertIn(('Environment=TMPDIR=' + str(h.C.PRIVATE)).encode(), service)
        self.assertIn(b'OnCalendar=*-*-* 04:20:00 Asia/Shanghai', timer)
        self.assertNotIn(b'prune-creation-review10', service)

    def test_install_disabled_without_starting_prune(self):
        h = Host()
        result = M.install_retention(h, h.entry)
        self.assertFalse(result['cleanupTriggered'])
        self.assertEqual(sum(x[0] == 'write' for x in h.calls), 3)
        self.assertFalse(any(x[0] == 'sql' for x in h.calls))
        self.assertFalse(any(x[0] == 'systemctl' and x[1][0] in ('enable', 'start') for x in h.calls))

    def test_already_sealed_identical_runner_is_reused_not_overwritten(self):
        h = Host(); runner = h.folder / 'maintenance.py'; h.files[str(runner)] = (h.entry, 0o400)
        with patch.object(M, '_asset_present', side_effect=lambda p: str(p) in h.files):
            self.assertEqual(M.install_retention(h, h.entry)['status'], 'retention-installed-disabled')
        self.assertEqual(sum(x[0] == 'write' for x in h.calls), 2)
        h = Host(); h.files[str(h.folder / 'maintenance.py')] = (b'other entry', 0o400)
        with patch.object(M, '_asset_present', side_effect=lambda p: str(p) in h.files):
            with self.assertRaises(M.CutoverRefused): M.install_retention(h, h.entry)
        self.assertFalse(h.actionlog.claims)

    def test_old_running_service_or_timer_blocks_install_and_enable(self):
        for kind in ('service', 'timer'):
            for call in ('install', 'enable'):
                h = Host(); h.units[M.PREVIOUS_RETENTION + '.' + kind]['ActiveState'] = 'active'
                h.key, h.running, h.open = 'after', True, True
                if call == 'enable': h.install_fixture_files()
                with self.assertRaisesRegex(M.CutoverRefused, 'STILL_ACTIVE'):
                    (M.install_retention if call == 'install' else M.enable_retention)(h, h.entry)
                self.assertFalse(h.actionlog.claims)

    def test_handoff_requires_health_open_gate_and_completed_runtime(self):
        for condition in ('gate', 'health', 'complete'):
            h = Host(); h.install_fixture_files(); h.key, h.running, h.open = 'after', True, True
            if condition == 'gate': h.open = False
            if condition == 'health': h.health_ok = False
            if condition == 'complete': h.complete_ok = False
            with self.assertRaises(M.CutoverRefused): M.enable_retention(h, h.entry)
            self.assertFalse(any(x[0] == 'systemctl' and x[1][0] == 'enable' for x in h.calls))
        h = Host(); h.install_fixture_files(); h.key, h.running, h.open = 'after', True, True
        result = M.enable_retention(h, h.entry)
        self.assertEqual(result['retentionDays'], 30)
        self.assertEqual(result['viewingHistoryRetentionDays'], 90)
        self.assertFalse(any(x[0] == 'sql' for x in h.calls))

    def test_ambiguous_enable_and_new_overlap_never_record_success_or_retry(self):
        for failure in ('ambiguous', 'overlap'):
            h = Host(); h.install_fixture_files(); h.key, h.running, h.open = 'after', True, True
            original = h.systemctl
            def changed(*args, **kwargs):
                result = original(*args, **kwargs)
                if args[0] == 'enable':
                    if failure == 'ambiguous': raise TimeoutError('PRIVATE_AMBIGUOUS')
                    h.units[M.PREVIOUS_RETENTION + '.timer'].update(ActiveState='active', UnitFileState='enabled')
                return result
            h.systemctl = changed
            with self.assertRaises(M.CutoverRefused): M.enable_retention(h, h.entry)
            with self.assertRaises(M.CutoverRefused): M.enable_retention(h, h.entry)
            self.assertEqual(sum(x[0] == 'systemctl' and x[1][0] == 'enable' for x in h.calls), 1)
            self.assertNotIn('retention-enable', h.actionlog.records)
            self.assertFalse(any(x[0] == 'systemctl' and x[1][0] == 'start' for x in h.calls))

    def test_restore_requires_new_timer_and_job_quiet_and_fresh_guard(self):
        for kind in ('service', 'timer'):
            h = Host(); h.install_fixture_files(); h.running, h.open = True, True
            h.units[M.RETENTION + '.' + kind]['ActiveState'] = 'active'
            with patch.object(M, '_asset_present', side_effect=lambda p: str(p) in h.files):
                with self.assertRaises(M.CutoverRefused): M.restore_retention(h, h.entry, lambda: True)
            self.assertFalse(h.actionlog.claims)
        h = Host(); h.install_fixture_files(); h.running, h.open = True, True
        with patch.object(M, '_asset_present', side_effect=lambda p: str(p) in h.files):
            self.assertEqual(M.restore_retention(h, h.entry, lambda: True)['status'], 'retention-owner-review10')
        self.assertIn('retention-restore', h.actionlog.claims)

    def test_recovery_with_absent_or_partial_new_install_requires_true_quiet_units(self):
        for partial in (False, True):
            h = Host(); h.running, h.open = True, True
            if partial:
                runner = h.folder / 'maintenance.py'; h.files[str(runner)] = (h.entry, 0o400)
            for kind in ('service', 'timer'):
                h.units[M.RETENTION + '.' + kind].update(LoadState='not-found', UnitFileState='', FragmentPath='')
            with patch.object(M, '_asset_present', side_effect=lambda p: str(p) in h.files):
                self.assertEqual(M.restore_retention(h, h.entry, lambda: True)['status'], 'retention-owner-review10')
        h = Host(); h.running, h.open = True, True
        with patch.object(M, '_asset_present', return_value=False):
            with self.assertRaises(M.CutoverRefused): M.restore_retention(h, h.entry, lambda: True)
        self.assertFalse(h.actionlog.claims)  # Loaded unit with absent expected source must not pass.

    def test_daily_executes_only_fixed_transaction_and_no_install_or_initial_prune(self):
        h = Host(); h.install_fixture_files(); h.key, h.running, h.open = 'after', True, True
        h.units[M.RETENTION + '.timer'].update(UnitFileState='enabled', ActiveState='active')
        result = M.daily_run(h, h.entry)
        self.assertEqual(result['status'], 'creation-review11-retention-complete')
        calls = [x for x in h.calls if x[0] == 'sql']
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][2], M.RETENTION_SQL)
        self.assertIn(b"interval '30 days'", M.RETENTION_SQL)
        self.assertIn(b"interval '90 days'", M.RETENTION_SQL)
        self.assertEqual(M.RETENTION_SQL.count(b'DELETE FROM'), 2)
        self.assertNotIn(b'CREATE TABLE', M.RETENTION_SQL)
        self.assertNotIn(b'UPDATE ', M.RETENTION_SQL)
        self.assertFalse(h.actionlog.claims)

    def test_daily_catalog_or_completed_record_failure_prevents_sql(self):
        for field in ('catalog_ok', 'complete_ok', 'lease_ok'):
            h = Host(); h.install_fixture_files(); h.key, h.running, h.open = 'after', True, True
            h.units[M.RETENTION + '.timer'].update(UnitFileState='enabled', ActiveState='active')
            setattr(h, field, False)
            with self.assertRaises(M.CutoverRefused): M.daily_run(h, h.entry)
            self.assertFalse(any(x[0] == 'sql' for x in h.calls))

    def test_daily_invalid_result_or_ambiguous_commit_never_retries(self):
        for raw in (b'{"pruned":true,"viewingHistoryPruned":0}', b'{"pruned":0,"private":"marker"}'):
            h = Host(); h.install_fixture_files(); h.key, h.running, h.open = 'after', True, True
            h.units[M.RETENTION + '.timer'].update(UnitFileState='enabled', ActiveState='active')
            h.sql_result = raw
            with self.assertRaises(M.CutoverRefused): M.daily_run(h, h.entry)
            self.assertEqual(sum(x[0] == 'sql' for x in h.calls), 1)


@unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0, 'real Linux filesystem test')
class LinuxStageTests(unittest.TestCase):
    def common(self):
        def directory(path):
            m = path.lstat()
            M.require(stat.S_ISDIR(m.st_mode) and m.st_uid == 0 and not m.st_mode & 0o022)
        def read(path, mode=0o444):
            m = path.lstat()
            M.require(stat.S_ISREG(m.st_mode) and stat.S_IMODE(m.st_mode) == mode and m.st_nlink == 1)
            return path.read_bytes()
        def write(path, raw, mode):
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
            try:
                os.write(fd, raw); os.fchmod(fd, mode); os.fsync(fd)
            finally: os.close(fd)
        def sync(path):
            fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
            try: os.fsync(fd)
            finally: os.close(fd)
        return types.SimpleNamespace(directory=directory, read=read, write_new=write, fsync_directory=sync)

    def test_actual_atomic_stage_readback_and_reentry_claim(self):
        with tempfile.TemporaryDirectory(prefix='r11-stage-', dir='/root') as folder, patch.object(M, 'AFTER', folder + '/candidate'):
            h = Host(); h.C = self.common(); p = PreparedStub()
            self.assertEqual(M.stage(h, p)['status'], 'candidate-staged')
            self.assertTrue(M.verify_staged(h, p))
            with self.assertRaisesRegex(M.CutoverRefused, 'CLAIM_REFUSED'): M.stage(h, p)
            self.assertEqual((Path(M.AFTER) / 'public.json').read_bytes(), b'{}')

    def test_atomic_publish_refuses_even_empty_foreign_destination(self):
        with tempfile.TemporaryDirectory(prefix='r11-rename-', dir='/root') as folder:
            root = Path(folder); (root / 'own').mkdir(); (root / 'foreign').mkdir()
            fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
            try:
                with self.assertRaisesRegex(M.CutoverRefused, 'PUBLISH_REFUSED'):
                    M._rename_no_replace(fd, 'own', 'foreign')
            finally: os.close(fd)
            self.assertTrue((root / 'own').is_dir()); self.assertTrue((root / 'foreign').is_dir())

    def test_partial_stage_failure_never_publishes_or_retries(self):
        with tempfile.TemporaryDirectory(prefix='r11-partial-', dir='/root') as folder, patch.object(M, 'AFTER', folder + '/candidate'):
            h = Host(); h.C = self.common(); p = PreparedStub()
            original = h.C.write_new
            writes = 0
            def fail(path, raw, mode):
                nonlocal writes
                writes += 1
                if writes == 2: raise OSError('PRIVATE_DISK_ERROR')
                return original(path, raw, mode)
            h.C.write_new = fail
            with self.assertRaises(M.CutoverRefused) as caught: M.stage(h, p)
            self.assertNotIn('PRIVATE', str(caught.exception))
            self.assertFalse(Path(M.AFTER).exists())
            self.assertEqual(len(list(Path(folder).glob('.review11-stage-*'))), 1)
            with self.assertRaisesRegex(M.CutoverRefused, 'CLAIM_REFUSED'): M.stage(h, p)


if __name__ == '__main__':
    result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__]))
    report = dict(status='passed' if result.wasSuccessful() else 'failed', testsRun=result.testsRun,
                  failures=len(result.failures), errors=len(result.errors), skipped=len(result.skipped),
                  linuxFilesystemVerified=sys.platform == 'linux' and os.geteuid() == 0,
                  actualSystemdCommands=0, actualSqlCommands=0, serverConnected=False, rolloutReady=False,
                  sourceSha256=M.sha((HERE / 'runtime-retention-cutover.py').read_bytes()))
    print(json.dumps(report, sort_keys=True))
    if sys.platform != 'linux':
        (HERE / 'runtime-retention-validation.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
    raise SystemExit(0 if result.wasSuccessful() else 1)
