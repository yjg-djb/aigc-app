"""Real Linux permissions/contents; explicitly synthetic systemctl and NSS only."""
import collections
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import types
import unittest

SOURCES = __module_sources__


def load(name, key):
    module = types.ModuleType(name)
    module.__file__ = '/memory/' + key
    exec(compile(SOURCES[key], module.__file__, 'exec'), module.__dict__)
    return module


M = load('detail_metadata', 'metadata.py')
L = load('detail_lifecycle', 'lifecycle.py')
D = load('detail_subject', 'detail.py')
STATE = Path(D.SPECS['ownerState'][0])
PROGRESS = Path(D.SPECS['deploymentProgress'][0])
SECRET = 'SYNTHETIC_PRIVATE_UNKNOWN_FIELD_DO_NOT_OUTPUT_958bd4'
AUDIT = {'active': False, 'violations': [], 'readOpens': 0, 'metadataOpens': 0}
FIXTURE_NAMES = {STATE.parent.name, PROGRESS.parent.name, 'detail-extra-link'}
ORIGINAL = (M.owner_uid, M.collect, L.unit_snapshot, L.safe_file)


def audit(event, args):
    if not AUDIT['active']:
        return
    if event == 'open':
        name, _, flags = args
        if type(flags) is not int or flags & (os.O_CREAT | os.O_TRUNC | os.O_WRONLY | os.O_RDWR):
            AUDIT['violations'].append('write-open')
            raise AssertionError('WRITE_FORBIDDEN')
        allowed = {'/', 'var', 'lib', STATE.parent.name, PROGRESS.parent.name, 'state.json', 'progress.json'}
        if not isinstance(name, int) and str(name) not in allowed:
            AUDIT['violations'].append('path-outside-fixed-scope')
            raise AssertionError('READ_SCOPE_FORBIDDEN')
        if flags & os.O_PATH:
            AUDIT['metadataOpens'] += 1
        elif flags & os.O_DIRECTORY:
            pass
        else:
            AUDIT['readOpens'] += 1
    if event in ('os.remove', 'os.rmdir', 'os.mkdir', 'os.rename', 'os.chmod', 'os.chown',
                 'os.link', 'os.symlink', 'os.truncate', 'subprocess.Popen', 'socket.__new__'):
        AUDIT['violations'].append(event)
        raise AssertionError('MUTATION_OR_SUBPROCESS_FORBIDDEN')


sys.addaudithook(audit)


@contextlib.contextmanager
def fixture_fault():
    """Only fault injections run outside the production read-only audit window."""
    before = AUDIT['active']
    AUDIT['active'] = False
    try:
        yield
    finally:
        AUDIT['active'] = before


def write(path, value, uid, exact_size=None):
    data = json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
    if exact_size is not None:
        assert exact_size >= len(data)
        data += b' ' * (exact_size-len(data))
    path.write_bytes(data)
    os.chown(path, uid, 1234)
    os.chmod(path, 0o600)


def state_value():
    return dict(format='ido-linux-supervisor-state-v1', executionId=D.ID, authoritySha256='a'*64,
                runtimeTemplateSha256=D.PRIOR_TEMPLATE, revision=2, status='stopped',
                resources=dict(container={}, network={}, volume={}), pending=None)


def progress_value():
    return dict(revision=4, phase='ready', manifestSha256='b'*64)


def reset():
    for name in FIXTURE_NAMES:
        path = Path('/var/lib') / name
        assert path.parent == Path('/var/lib') and path.name in FIXTURE_NAMES
        if path.is_symlink() or path.exists() and not path.is_dir():
            path.unlink()
        elif path.is_dir():
            shutil.rmtree(path)
    os.chown('/var/lib', 0, 0)
    os.chmod('/var/lib', 0o755)
    for path, uid in ((STATE, 1000), (PROGRESS, 0)):
        path.parent.mkdir(mode=0o700)
        os.chown(path.parent, uid, 1234)
    write(STATE, state_value(), 1000)
    write(PROGRESS, progress_value(), 0)


def systemctl_bytes(unit):
    value = dict(Id=unit, LoadState='loaded', ActiveState='active', SubState='running',
                 UnitFileState='enabled', NeedDaemonReload='no', FragmentPath='/etc/systemd/system/'+unit)
    if not unit.endswith('.timer'):
        value.update(Type='simple', Restart='no', MainPID='123', ControlPID='0', WatchdogUSec='0')
    return ''.join(k+'='+v+'\n' for k, v in value.items()).encode()


class DetailTests(unittest.TestCase):
    def setUp(self):
        reset()
        M.owner_uid = lambda: 1000  # Synthetic NSS; actual file UID is Linux UID 1000.
        M.collect = ORIGINAL[1]
        L.safe_file = ORIGINAL[3]
        self.queries = []
        self.unit_failure = None
        self.change_main = False
        self.counter = collections.Counter()

        def synthetic(argv):
            unit = argv[3]
            self.assertEqual(argv, ['/usr/bin/systemctl', '--system', 'show', unit, '--no-pager',
                                   '--property='+','.join(L.fields(unit))])
            self.assertIn(unit, D.UNITS)
            self.queries.append(unit)
            self.counter[unit] += 1
            if unit == self.unit_failure:
                raise L.Refusal('LIFECYCLE_COMMAND_FAILED')
            raw = systemctl_bytes(unit)
            if unit == D.MAIN and self.change_main and self.counter[unit] > 1:
                raw = raw.replace(b'Restart=no\n', b'Restart=always\n')
            return raw

        L.unit_snapshot = lambda unit: ORIGINAL[2](unit, run=synthetic)

    def tearDown(self):
        AUDIT['active'] = False
        M.owner_uid, M.collect, L.unit_snapshot, L.safe_file = ORIGINAL

    def observe(self):
        before = len(AUDIT['violations'])
        AUDIT['active'] = True
        try:
            result = D.observe(M, L)
        finally:
            AUDIT['active'] = False
        self.assertEqual(len(AUDIT['violations']), before)
        public = json.dumps(result, sort_keys=True)
        self.assertNotIn(SECRET, public)
        for key in ('baselineReauthenticated', 'authorityAuthenticated', 'writerQuiescenceVerified',
                    'lockAcquired', 'continuouslyProtected', 'buildReady', 'deploymentReady',
                    'servicesChanged', 'credentialFilesRead', 'environmentRead', 'imageSnapshotRechecked'):
            self.assertIs(result[key], False, key)
        self.assertEqual(result['databaseWrites'], 0)
        self.assertEqual(set(result['units']), set(D.UNITS))
        return result

    def assert_blocked(self, report, role=None):
        self.assertEqual(report['status'], 'lifecycle-detail-with-blockers')
        self.assertFalse(report['coreSnapshotStable'])
        self.assertTrue(report['blockers'])
        if role:
            self.assertNotIn('observation', report['files'][role])

    def test_small_valid_files_real_uid_mode_and_historical_progress(self):
        result = self.observe()
        self.assertEqual(result['status'], 'lifecycle-detail-observed')
        self.assertTrue(result['coreSnapshotStable'])
        self.assertEqual(result['successfullyReadTargetStateFiles'], 2)
        self.assertEqual(result['successfulStateFileReads'], 4)
        self.assertEqual(result['targetStateFileReadAttempts'], 4)
        self.assertEqual(len(self.queries), 14)
        self.assertEqual(result['recheckedUnits'], [D.MAIN])
        self.assertEqual(result['priorTemplateComparison']['status'], 'matches-prior-snapshot')
        self.assertEqual(result['files']['deploymentProgress']['observation']['manifestSha256'], 'b'*64)

    def test_large_valid_progress_unknown_fields_are_never_output(self):
        value = progress_value() | {'opaqueUnknownField': SECRET + 'x'*70000}
        write(PROGRESS, value, 0)
        result = self.observe()
        self.assertEqual(result['status'], 'lifecycle-detail-observed')
        self.assertTrue(result['coreSnapshotStable'])
        self.assertEqual(len(result['legacyObservationWarnings']), 1)
        self.assertEqual(result['metadata']['paths']['deploymentProgress']['issues'],
                         [{'path': str(PROGRESS), 'code': 'METADATA_OLD_OBSERVER_SIZE'}])
        self.assertEqual(set(result['files']['deploymentProgress']['observation']), {'sha256', 'revision', 'phase', 'manifestSha256'})

    def test_exact_original_progress_limit(self):
        write(PROGRESS, progress_value(), 0, 4194304)
        self.assertEqual(self.observe()['status'], 'lifecycle-detail-observed')

    def test_progress_above_original_limit_skips_content(self):
        write(PROGRESS, progress_value(), 0, 4194305)
        result = self.observe()
        self.assert_blocked(result, 'deploymentProgress')
        self.assertEqual(result['successfullyReadTargetStateFiles'], 1)
        self.assertTrue(result['files']['ownerState']['snapshotRechecked'])

    def test_single_unit_failure_keeps_other_units_and_both_files(self):
        self.unit_failure = 'certbot.service'
        result = self.observe()
        self.assert_blocked(result)
        self.assertEqual(sum(row['status'] == 'unit-observed' for row in result['units'].values()), 12)
        self.assertEqual(result['successfullyReadTargetStateFiles'], 2)
        self.assertTrue(result['files']['ownerState']['snapshotRechecked'])

    def test_main_full_projection_change_refuses_success(self):
        self.change_main = True
        result = self.observe()
        self.assert_blocked(result)
        self.assertEqual(result['mainRecheck']['status'], 'unit-changed')

    def test_metadata_failure_keeps_all_unit_facts(self):
        M.collect = lambda: (_ for _ in ()).throw(RuntimeError(SECRET))
        result = self.observe()
        self.assert_blocked(result)
        self.assertEqual(result['successfullyReadTargetStateFiles'], 0)
        self.assertEqual(sum(row['status'] == 'unit-observed' for row in result['units'].values()), 13)

    def test_exception_text_even_forged_refusal_is_not_output(self):
        L.unit_snapshot = lambda unit: (_ for _ in ()).throw(L.Refusal(SECRET))
        result = self.observe()
        self.assert_blocked(result)
        self.assertEqual(result['units'][D.MAIN]['code'], 'DETAIL_UNIT_OBSERVATION_FAILED')

    def test_permission_owner_links_types_and_empty_are_not_read(self):
        mutations = [lambda: os.chmod(STATE, 0o644), lambda: os.chown(STATE, 0, 0),
                     lambda: os.link(STATE, '/var/lib/detail-extra-link'),
                     lambda: (STATE.unlink(), STATE.symlink_to('/etc/passwd')),
                     lambda: (STATE.unlink(), os.mkfifo(STATE, 0o600)),
                     lambda: STATE.write_bytes(b''),
                     lambda: os.chmod(STATE.parent, 0o755),
                     lambda: os.chmod('/var/lib', 0o777)]
        for index, mutation in enumerate(mutations):
            with self.subTest(case=index):
                reset()
                mutation()
                result = self.observe()
                self.assert_blocked(result, 'ownerState')
                if index != 7:
                    self.assertTrue(result['files']['deploymentProgress']['snapshotRechecked'])

    def test_over64k_plus_wrong_permission_is_not_waived(self):
        write(PROGRESS, progress_value(), 0, 70000)
        os.chmod(PROGRESS, 0o400)
        result = self.observe()
        self.assert_blocked(result, 'deploymentProgress')
        self.assertEqual(result['successfullyReadTargetStateFiles'], 1)

    def test_metadata_to_read_permission_change_original_reader_rejects(self):
        def change():
            metadata = ORIGINAL[1]()
            with fixture_fault():
                os.chmod(STATE, 0o644)
            return metadata
        M.collect = change
        result = self.observe()
        self.assert_blocked(result, 'ownerState')
        self.assertEqual(result['files']['ownerState']['code'], 'LIFECYCLE_FILE_METADATA')

    def test_file_body_change_at_end_removes_public_observation(self):
        count = collections.Counter()
        def change(path, uid, limit):
            count[str(path)] += 1
            if str(path) == str(STATE) and count[str(path)] == 2:
                with fixture_fault():
                    write(STATE, state_value() | {'revision': 3}, 1000)
            return ORIGINAL[3](path, uid, limit)
        L.safe_file = change
        result = self.observe()
        self.assert_blocked(result, 'ownerState')
        self.assertEqual(result['files']['ownerState']['code'], 'DETAIL_FILE_CONTENT_CHANGED')
        self.assertEqual(result['priorTemplateComparison']['status'], 'not-compared')

    def test_original_reader_after_content_identity_refusal_counts_attempt(self):
        original_stat = os.stat
        armed = [False]
        changed = [False]

        def stat_after_read(path, *args, **kwargs):
            if armed[0] and path == 'state.json' and not changed[0]:
                changed[0] = True
                with fixture_fault():
                    write(STATE, state_value() | {'private': SECRET}, 1000)
            return original_stat(path, *args, **kwargs)

        def read(path, uid, limit):
            armed[0] = str(path) == str(STATE)
            try:
                return ORIGINAL[3](path, uid, limit)
            finally:
                armed[0] = False

        os.stat = stat_after_read
        L.safe_file = read
        try:
            result = self.observe()
        finally:
            os.stat = original_stat
        self.assertTrue(changed[0])
        self.assert_blocked(result, 'ownerState')
        row = result['files']['ownerState']
        self.assertEqual(row['code'], 'LIFECYCLE_FILE_CHANGED')
        self.assertTrue(row['readAttempted'])
        self.assertFalse(row['readCompleted'])
        self.assertFalse(row['recheckAttempted'])
        self.assertTrue(result['refusedReadMayHaveConsumedContent'])
        self.assertEqual(result['targetStateFileReadAttempts'], 3)
        self.assertEqual(result['successfulStateFileReads'], 2)

    def test_missing_nss_owner_does_not_block_root_progress(self):
        M.owner_uid = lambda: None
        result = self.observe()
        self.assert_blocked(result, 'ownerState')
        self.assertEqual(result['successfullyReadTargetStateFiles'], 1)
        self.assertTrue(result['files']['deploymentProgress']['snapshotRechecked'])

    def test_unsafe_unknown_state_field_not_output(self):
        write(STATE, state_value() | {'private': SECRET}, 1000)
        result = self.observe()
        self.assert_blocked(result, 'ownerState')
        self.assertEqual(result['files']['ownerState']['code'], 'LIFECYCLE_STATE_SHAPE')

    def test_metadata_incomplete_changed_or_contract_tamper_skips_body(self):
        mutations = [lambda chain: chain.update(pathWalkComplete=False),
                     lambda chain: chain.update(metadataStable=False),
                     lambda chain: chain['nodes'].pop(1),
                     lambda chain: chain['nodes'][-1].update(identityStable=False),
                     lambda chain: chain['nodes'][-1]['checks'].pop('mode0600'),
                     lambda chain: chain['nodes'][-1]['checks'].update(mode0600=1),
                     lambda chain: chain['issues'].append({'path': str(STATE), 'code': 'METADATA_SNAPSHOT_CHANGED'})]
        for index, mutation in enumerate(mutations):
            with self.subTest(case=index):
                def collect():
                    result = ORIGINAL[1]()
                    mutation(result['paths']['ownerState'])
                    return result
                M.collect = collect
                result = self.observe()
                self.assert_blocked(result, 'ownerState')
                self.assertEqual(result['successfullyReadTargetStateFiles'], 1)

    def test_safe_owner_template_difference_is_not_authenticated(self):
        write(STATE, state_value() | {'runtimeTemplateSha256': 'c'*64}, 1000)
        result = self.observe()
        self.assert_blocked(result)
        self.assertEqual(result['priorTemplateComparison']['status'], 'differs-from-prior-snapshot')
        self.assertTrue(result['files']['ownerState']['snapshotRechecked'])

    def test_progress_json_invalid_does_not_remove_state_or_units(self):
        write(PROGRESS, progress_value() | {'phase': SECRET+'!'}, 0)
        result = self.observe()
        self.assert_blocked(result, 'deploymentProgress')
        self.assertEqual(result['files']['deploymentProgress']['code'], 'LIFECYCLE_PROGRESS_SHAPE')
        self.assertTrue(result['files']['ownerState']['snapshotRechecked'])


stream = io.StringIO()
result = unittest.TextTestRunner(stream=stream, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(DetailTests))
proof = dict(status='local-linux-detail-tests-passed' if result.wasSuccessful() else 'local-linux-detail-tests-failed',
             testsRun=result.testsRun, failures=len(result.failures), errors=len(result.errors), skipped=len(result.skipped),
             modulePins={key: hashlib.sha256(raw.encode()).hexdigest() for key, raw in SOURCES.items()},
             realLinuxFilesystem=True, syntheticSystemctl=True, syntheticNssUid=1000, targetHostAccess=False,
             forbiddenEvents=AUDIT['violations'], contentReadOpens=AUDIT['readOpens'], metadataOpens=AUDIT['metadataOpens'])
sys.stderr.write(stream.getvalue())
print(json.dumps(proof, sort_keys=True))
sys.exit(0 if result.wasSuccessful() else 1)
