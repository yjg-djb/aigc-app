"""Synthetic transport checks. Never contacts Docker, production DB or credentials."""
import contextlib
import copy
import hashlib
import importlib.util
import io
import json
import re
import shutil
import subprocess
import sys
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('review_maintenance', HERE / 'output-review-maintenance.py')
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)
SECRET = b'a' * 64 + b'\n'
OWNER = 'b' * 32
CID, DBID, NETID = 'c' * 64, 'd' * 64, 'e' * 64
# Read-only evidence from the exact DB_IMAGE on 2026-10-03, not an unlabelled
# upstream Postgres fixture: the deployed image adds the pgvector package.
DB_IMAGE_LABELS = {
    'io.ido.ai.pgvector-package-sha256': '9aea9c1617bc99991d3730cfbf5878a0e9dc377e0d3d5ca2e41488a2309319bc',
    'io.ido.ai.pgvector-version': '0.8.6-1.pgdg13+1',
    'io.ido.ai.postgres-base': 'sha256:f1c3376c26f2609ab9f29f71f824103fe2fcd8ee0346485cb6122a4f93df6f94',
}


def output(value, code=0, stderr=b''):
    return SimpleNamespace(returncode=code, stdout=json.dumps(value).encode(), stderr=stderr)


def formatted_output(args, inspect_value):
    """Render the json/field Go template subset used by actual inspect calls.

    Keep the caller's JSON punctuation intact so a malformed production format
    produces malformed stdout, just as Docker does, instead of hiding it.
    """
    pattern = args[args.index('--format') + 1]
    expressions = re.findall(r'\{\{(.*?)\}\}', pattern)
    if not expressions:
        raise AssertionError('inspect fixture requires the actual --format')
    def render(match):
        expression = match.group(1).strip()
        encoded = expression.startswith('json ')
        field = expression[5:] if encoded else expression
        index = re.fullmatch(r'\(index (\.[A-Za-z][A-Za-z0-9_.]*) "([A-Za-z][A-Za-z0-9_]*)"\)', field)
        if index:
            field = index[1]
        if not re.fullmatch(r'\.[A-Za-z][A-Za-z0-9_.]*', field):
            raise AssertionError('unsupported Docker format expression')
        value = inspect_value
        for part in field[1:].split('.'):
            value = value[part]
        if index:
            if not isinstance(value, dict):
                raise AssertionError('Docker index fixture requires a map')
            value = value.get(index[2])
        return json.dumps(value) if encoded else str(value)
    rendered = re.sub(r'\{\{(.*?)\}\}', render, pattern)
    return SimpleNamespace(returncode=0, stdout=(rendered + '\n').encode(), stderr=b'')


def successful(operation='check', present=False):
    return {'status': 'output-review-schema-installed' if operation == 'install' else
            'output-review-schema-verified' if present else 'output-review-schema-not-installed',
        'alreadyPresent': present, 'schemaChecksum': M.CHECKSUM, 'preservedSchemasVerified': True,
        'historicalMigrationsRewritten': False, 'runtimeSwitched': False, 'paidCalls': 0, 'mobileBuilds': 0}


class DockerFixture:
    def __init__(self, operation='check', proof=None, fault=None, image_labels=DB_IMAGE_LABELS, api_config=None):
        self.api_config = copy.deepcopy({} if api_config is None else api_config)
        self.image_labels = copy.deepcopy(image_labels)
        self.operation, self.fault = operation, fault
        self.proof = successful(operation) if proof is None else proof
        self.calls, self.created, self.started, self.removed = [], False, False, False
        self.network_reads = 0

    def docker(self, args, **kwargs):
        self.calls.append((list(args), kwargs.copy()))
        if args[:2] == ['network', 'inspect']:
            self.network_reads += 1
            value = {'id': NETID, 'name': M.NETWORK, 'driver': 'bridge', 'internal': True,
                'labels': {M.BASE_LABEL + 'deployment': M.ID, M.BASE_LABEL + 'role': 'app-data',
                           M.BASE_LABEL + 'runtime': 'linux-v1'},
                'containers': {DBID: {'Name': 'ido-mobile-candidate-v1-' + M.ID + '-app-db',
                                      'IPv4Address': '172.26.0.2/16'}}}
            if self.fault == 'external-network':
                value['internal'] = False
            return formatted_output(args, {'Id': value['id'], 'Name': value['name'],
                'Driver': value['driver'], 'Internal': value['internal'], 'Labels': value['labels'],
                'Containers': value['containers']})
        if args[:2] == ['image', 'inspect']:
            if args[-1] == M.DB_IMAGE:
                value = {'Id': M.DB_IMAGE, 'Config': {'Labels': self.image_labels}}
                if self.fault == 'db-image-id':
                    value['Id'] = 'sha256:' + 'f' * 64
                if self.fault == 'db-image-labels-missing':
                    # A malformed inspect receipt, separate from template rendering.
                    return output({'id': M.DB_IMAGE})
                return formatted_output(args, value)
            # Current Docker omits optional empty image configuration keys.
            image = 'sha256:' + 'f' * 64 if self.fault == 'api-image' else M.IMAGE
            return formatted_output(args, {'Id': image, 'Config': self.api_config})
        if args[:2] == ['inspect', '--type'] and args[-1].endswith('-app-db'):
            value = {'id': DBID, 'image': M.DB_IMAGE, 'running': True,
                'started': 'fixed' if self.fault != 'db-restarted' or self.network_reads < 2 else 'changed',
                'restarts': 0,
                'labels': {**(self.image_labels or {}), M.BASE_LABEL + 'deployment': M.ID,
                           M.BASE_LABEL + 'role': 'app-db', M.BASE_LABEL + 'runtime': 'linux-v1'},
                'networks': {M.NETWORK: {'NetworkID': NETID, 'IPAddress': '172.26.0.2'}}}
            if self.fault == 'db-label-extra':
                value['labels']['foreign.label'] = 'not-from-image'
            if self.fault == 'db-label-required-missing':
                del value['labels'][M.BASE_LABEL + 'deployment']
            if self.fault == 'db-label-required-changed':
                value['labels'][M.BASE_LABEL + 'role'] = 'identity-db'
            if self.fault == 'db-label-inherited-missing':
                del value['labels']['io.ido.ai.pgvector-version']
            if self.fault == 'db-label-inherited-changed':
                value['labels']['io.ido.ai.pgvector-version'] = 'foreign-version'
            if self.fault == 'db-image':
                value['image'] = 'sha256:' + 'f' * 64
            if self.fault == 'db-extra-network':
                value['networks']['foreign-network'] = {'NetworkID': 'f' * 64, 'IPAddress': '10.0.0.2'}
            return formatted_output(args, {'Id': value['id'], 'Image': value['image'],
                'State': {'Running': value['running'], 'StartedAt': value['started']},
                'RestartCount': value['restarts'], 'Config': {'Labels': value['labels']},
                'NetworkSettings': {'Networks': value['networks']}})
        if args[0] == 'create':
            self.created = True
            if self.fault == 'create-timeout':
                raise M.Refused('create', 'COMMAND_TIMEOUT')
            return SimpleNamespace(returncode=0, stdout=(CID + '\n').encode(), stderr=b'')
        if args[:2] == ['inspect', '--type']:
            if not self.created:
                raise AssertionError('inspection before create')
            return formatted_output(args, {'Id': CID, 'Name': '/ido-output-review-' + OWNER, 'Image': M.IMAGE,
                'Config': {'Labels': {M.OWNER_LABEL: 'foreign' if self.fault == 'foreign-owner' else OWNER,
                                     M.DEPLOY_LABEL: M.ID}},
                'State': {'Running': False, 'ExitCode': 0},
                'HostConfig': {'ReadonlyRootfs': self.fault != 'sandbox-changed',
                    'NetworkMode': NETID if self.fault == 'direct-network' else 'container:' + ('f' * 64 if self.fault == 'foreign-namespace' else DBID)},
                'Mounts': [{'Type': 'volume'}] if self.fault == 'mounted-volume' else [], 'NetworkSettings': {'Networks': {M.NETWORK: {'NetworkID': NETID}} if self.fault == 'extra-network' else {}}})
        if args[0] == 'start':
            self.started = True
            if self.fault == 'start-timeout':
                raise M.Refused('operator', 'COMMAND_TIMEOUT')
            if self.fault == 'start-private-error':
                return SimpleNamespace(returncode=1, stdout=b'invalid ' + SECRET, stderr=SECRET)
            return output(self.proof, 1 if self.proof.get('status') == 'output-review-maintenance-refused' else 0)
        if args[0] == 'rm':
            self.assert_removal(args)
            if self.fault == 'cleanup-failed':
                raise M.Refused('cleanup', 'COMMAND_FAILED')
            self.removed = True
            return SimpleNamespace(returncode=0, stdout=(CID + '\n').encode(), stderr=b'')
        if args[:2] == ['container', 'ls']:
            return SimpleNamespace(returncode=0, stdout=b'', stderr=b'')
        raise AssertionError('unexpected Docker action: ' + str(args[:2]))

    def assert_removal(self, args):
        if args != ['rm', '--force', CID] or not self.created:
            raise AssertionError('out-of-scope deletion')


class TransportTests(unittest.TestCase):
    @contextlib.contextmanager
    def fixture(self, **kwargs):
        value = DockerFixture(**kwargs)
        frame = bytearray(SECRET)
        used = []
        @contextlib.contextmanager
        def password():
            used.append(True)
            try:
                yield frame
            finally:
                frame[:] = b'\0' * len(frame)
        with patch.object(M, 'protect'), patch.object(M, 'docker', side_effect=value.docker), \
             patch.object(M, 'password_frame', password), patch.object(M.secrets, 'token_hex', return_value=OWNER):
            yield value
        if used:
            self.assertEqual(frame, bytearray(len(SECRET)))

    def test_readonly_check_and_explicit_install_have_exact_receipts(self):
        for operation in ('check', 'install'):
            for present in (False, True):
                with self.subTest(operation=operation, present=present), self.fixture(operation=operation, proof=successful(operation, present)) as value:
                    self.assertEqual(M.operate(operation), {**successful(operation, present), 'maintenanceContainerRemoved': True})
                    self.assertTrue(value.removed)

    def test_credentials_only_cross_stdin_of_own_attached_container(self):
        with self.fixture() as value:
            M.operate('check')
        for args, kwargs in value.calls:
            self.assertNotIn(SECRET.decode().strip(), json.dumps(args))
            self.assertNotIn('DATABASE_URL=', json.dumps(args))
            self.assertNotIn('--env', args)
            if kwargs.get('data') is not None:
                self.assertEqual(args, ['start', '--attach', '--interactive', CID])
        creates = [args for args, _ in value.calls if args[0] == 'create']
        self.assertEqual(len(creates), 1)
        create = creates[0]
        for flag in ('--pull=never', '--read-only', '--cap-drop=ALL', '--security-opt=no-new-privileges:true',
                     '--restart=no', '--log-driver=none', '--user=1000:1000', '--pids-limit=64'):
            self.assertIn(flag, create)
        self.assertEqual(create[create.index('--network') + 1], 'container:' + DBID)
        self.assertEqual(create.count('--network'), 1)
        for flag in ('--hostname', '--dns', '--dns-search', '--dns-option', '--publish', '-p', '--publish-all', '-P', '--expose', '--add-host'):
            self.assertFalse(any(arg == flag or arg.startswith(flag + '=') for arg in create))
        self.assertIn('"address": "127.0.0.1"', create[-1])
        self.assertFalse(any(arg.startswith(M.BASE_LABEL + key + '=') for arg in create for key in ('deployment', 'role', 'runtime')))
        self.assertNotEqual(create[create.index('--name') + 1], 'ido-mobile-candidate-v1-' + M.ID + '-app-db')
        self.assertEqual(create[create.index('--entrypoint=node') + 1], M.IMAGE)
        self.assertNotIn('-v', create)

    def test_exact_inherited_image_labels_are_accepted_without_weakening_container_match(self):
        with self.fixture() as value:
            self.assertEqual(M.operate('check')['status'], 'output-review-schema-not-installed')
            db_inspect = next(args for args, _ in value.calls if args[:2] == ['image', 'inspect'])
            self.assertEqual(db_inspect[-1], M.DB_IMAGE)
            self.assertEqual(value.image_labels, DB_IMAGE_LABELS)
            row = json.loads(value.docker(['inspect', '--type', 'container', '--format', '{"labels":{{json .Config.Labels}}}', 'fixture-app-db']).stdout)
            self.assertEqual(len(row['labels']), 6)
            self.assertEqual(row['labels'], {**DB_IMAGE_LABELS, M.BASE_LABEL + 'deployment': M.ID,
                M.BASE_LABEL + 'role': 'app-db', M.BASE_LABEL + 'runtime': 'linux-v1'})

    def test_missing_json_object_brace_in_actual_database_format_is_not_hidden(self):
        with self.fixture() as value:
            original = value.docker
            def malformed_format(args, **kwargs):
                changed = list(args)
                if changed[:2] == ['image', 'inspect'] and changed[-1] == M.DB_IMAGE:
                    index = changed.index('--format') + 1
                    self.assertTrue(changed[index].endswith('}}}'))
                    changed[index] = changed[index][:-1]
                return original(changed, **kwargs)
            with patch.object(M, 'docker', side_effect=malformed_format), \
                 patch.object(M, 'password_frame') as credentials:
                with self.assertRaisesRegex(M.Refused, 'JSON_RECEIPT_INVALID') as caught:
                    M.operate('check')
                self.assertEqual(caught.exception.stage, 'database')
                credentials.assert_not_called()
            self.assertFalse(value.created)
            self.assertFalse(value.started)

    def test_every_production_inspect_format_is_rendered_and_decoded(self):
        rendered = []
        original = formatted_output
        def recording(args, inspect_value):
            result = original(args, inspect_value)
            row = json.loads(result.stdout)
            self.assertIsInstance(row, dict)
            rendered.append((tuple(args[:2]), args[-1], args[args.index('--format') + 1]))
            return result
        with self.fixture() as value, patch(__name__ + '.formatted_output', side_effect=recording):
            M.operate('check')
            self.assertTrue(value.removed)
        self.assertEqual(len({pattern for _, _, pattern in rendered}), 5)
        self.assertTrue(any(kind == ('network', 'inspect') for kind, _, _ in rendered))
        for image in (M.DB_IMAGE, M.IMAGE):
            self.assertTrue(any(kind == ('image', 'inspect') and reference == image
                                for kind, reference, _ in rendered))
        self.assertTrue(any(reference.endswith('-app-db') for _, reference, _ in rendered))
        self.assertTrue(any(reference == CID for _, reference, _ in rendered))

    def test_optional_api_volumes_accept_missing_null_and_empty_map(self):
        for config in ({}, {'Volumes': None}, {'Volumes': {}}):
            with self.subTest(config=config), self.fixture(api_config=config) as value:
                self.assertEqual(M.operate('check')['status'], 'output-review-schema-not-installed')
                self.assertTrue(value.removed)
        # A strict dot lookup must still reveal the original missing-key defect;
        # only Go's explicit index operation treats a missing map key as null.
        direct = ['image', 'inspect', '--format', '{"volumes":{{json .Config.Volumes}}}', M.IMAGE]
        with self.assertRaises(KeyError):
            formatted_output(direct, {'Id': M.IMAGE, 'Config': {}})

    def test_api_volumes_and_wrong_image_are_rejected_before_credentials_and_create(self):
        cases = [{'api_config': {'Volumes': value}} for value in
                 ({'/private': {}}, [], '', False, 1)] + [{'fault': 'api-image'}]
        for case in cases:
            with self.subTest(case=case), self.fixture(**case) as value, \
                 patch.object(M, 'password_frame') as credentials:
                with self.assertRaisesRegex(M.Refused, 'MAINTENANCE_IMAGE_CHANGED') as caught:
                    M.operate('check')
                self.assertEqual(caught.exception.stage, 'image')
                credentials.assert_not_called()
                self.assertFalse(value.created)
                self.assertFalse(value.started)

    def test_optional_image_labels_accept_null_or_empty_dictionary(self):
        for labels in (None, {}):
            with self.subTest(labels=labels), self.fixture(image_labels=labels) as value:
                self.assertEqual(M.operate('check')['status'], 'output-review-schema-not-installed')
                self.assertTrue(value.removed)

    def test_missing_or_changed_image_identity_and_invalid_labels_fail_before_credentials(self):
        cases = [{'fault': 'db-image-id'}, {'fault': 'db-image-labels-missing'},
                 {'image_labels': []}, {'image_labels': 'invalid'}, {'image_labels': {'label': False}}]
        for case in cases:
            with self.subTest(case=case), self.fixture(**case) as value:
                with self.assertRaisesRegex(M.Refused, 'CANDIDATE_DATABASE_IMAGE_CHANGED'):
                    M.operate('check')
                self.assertFalse(value.created)
                self.assertFalse(value.started)

    def test_extra_missing_or_changed_database_labels_are_rejected(self):
        for fault in ('db-label-extra', 'db-label-required-missing', 'db-label-required-changed',
                      'db-label-inherited-missing', 'db-label-inherited-changed'):
            with self.subTest(fault=fault), self.fixture(fault=fault) as value:
                with self.assertRaisesRegex(M.Refused, 'CANDIDATE_DATABASE_CHANGED'):
                    M.operate('check')
                self.assertFalse(value.created)
                self.assertFalse(value.started)

    def test_wrong_database_image_and_multiple_networks_still_fail(self):
        for fault in ('db-image', 'db-extra-network'):
            with self.subTest(fault=fault), self.fixture(fault=fault) as value:
                with self.assertRaisesRegex(M.Refused, 'CANDIDATE_DATABASE_CHANGED'):
                    M.operate('check')
                self.assertFalse(value.created)
                self.assertFalse(value.started)

    def test_foreign_or_external_network_refused_before_create(self):
        with self.fixture(fault='external-network') as value:
            with self.assertRaisesRegex(M.Refused, 'CANDIDATE_NETWORK_CHANGED'):
                M.operate('check')
            self.assertFalse(value.created)

    def test_changed_database_and_sandbox_stop_before_start_and_cleanup(self):
        for fault in ('db-restarted', 'sandbox-changed', 'direct-network', 'foreign-namespace', 'extra-network', 'mounted-volume'):
            with self.subTest(fault=fault), self.fixture(fault=fault) as value:
                with self.assertRaises(M.Refused):
                    M.operate('install')
                self.assertFalse(value.started)
                self.assertTrue(value.removed)

    def test_timeouts_clean_only_this_created_container_without_retry(self):
        for fault in ('create-timeout', 'start-timeout'):
            with self.subTest(fault=fault), self.fixture(fault=fault) as value:
                with self.assertRaisesRegex(M.Refused, 'COMMAND_TIMEOUT'):
                    M.operate('install')
                self.assertTrue(value.removed)
                self.assertEqual(sum(args[0] == 'create' for args, _ in value.calls), 1)
                self.assertLessEqual(sum(args[0] == 'start' for args, _ in value.calls), 1)

    def test_unrelated_container_is_never_removed(self):
        with self.fixture(fault='foreign-owner') as value:
            with self.assertRaisesRegex(M.Refused, 'MAINTENANCE_CLEANUP_UNCONFIRMED'):
                M.operate('check')
            self.assertFalse(any(args[0] == 'rm' for args, _ in value.calls))
            self.assertFalse(value.started)

    def test_cleanup_failure_never_reports_success(self):
        with self.fixture(fault='cleanup-failed') as value:
            with self.assertRaisesRegex(M.Refused, 'MAINTENANCE_CLEANUP_UNCONFIRMED'):
                M.operate('check')
            self.assertTrue(value.started)
            self.assertFalse(value.removed)

    def test_wrong_or_private_receipts_refused_without_sensitive_errors(self):
        bad_values = [dict(successful(), extra=SECRET.decode()), dict(successful(), paidCalls=1),
                      dict(successful(), schemaChecksum='0' * 64), dict(successful(), alreadyPresent=True),
                      dict(successful(), preservedSchemasVerified=False), dict(successful(), paidCalls=False)]
        for value in bad_values:
            with self.subTest(keys=list(value)), self.fixture(proof=value) as fixture:
                with self.assertRaisesRegex(M.Refused, 'OPERATOR_RECEIPT_INVALID'):
                    M.operate('check')
                self.assertTrue(fixture.removed)
        with self.fixture(fault='start-private-error'), patch.object(M.sys, 'argv', ['maintenance']), patch('sys.stdout', new_callable=io.StringIO) as out:
            self.assertEqual(M.main(), 1)
            self.assertNotIn(SECRET.decode().strip(), out.getvalue())
            self.assertEqual(json.loads(out.getvalue())['code'], 'JSON_RECEIPT_INVALID')

    def test_known_operator_failure_keeps_diagnostic_code(self):
        proof = {'status': 'output-review-maintenance-refused', 'stage': 'operator', 'code': 'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED'}
        with self.fixture(proof=proof) as value:
            with self.assertRaisesRegex(M.Refused, 'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED'):
                M.operate('install')
            self.assertTrue(value.removed)

    def test_recovery_and_extra_arguments_have_no_effect(self):
        with self.fixture() as value:
            with self.assertRaisesRegex(M.Refused, 'OPERATION_REQUIRED'):
                M.operate('recover')
            self.assertFalse(value.calls)
        with patch.object(M.sys, 'argv', ['maintenance', 'install', 'extra']), patch('sys.stdout', new_callable=io.StringIO):
            self.assertEqual(M.main(), 1)

    def test_real_subprocess_timeout_is_bounded_and_redacted(self):
        started = time.monotonic()
        with self.assertRaisesRegex(M.Refused, 'COMMAND_TIMEOUT'):
            M.execute([sys.executable, '-I', '-B', '-c', 'import time; time.sleep(5)'], stage='test', timeout=0.05)
        self.assertLess(time.monotonic() - started, 3)
        with self.assertRaisesRegex(M.Refused, 'COMMAND_FAILED') as caught:
            M.execute([sys.executable, '-I', '-B', '-c', "import sys;sys.stderr.write('synthetic-private');sys.exit(1)"], stage='test')
        self.assertNotIn('synthetic-private', str(caught.exception))

    def test_output_limits_and_empty_success_are_not_accepted(self):
        with self.assertRaisesRegex(M.Refused, 'COMMAND_OUTPUT_LIMIT'):
            M.execute([sys.executable, '-I', '-B', '-c', "print('x'*100)"], stage='test', limit=64)
        with self.assertRaises(M.Refused):
            M.receipt(b'{}', 'check')

    def test_node_program_uses_actual_0138_and_all_preserved_verifiers(self):
        program = M.program('install', '127.0.0.1')
        self.assertIn("readPostgresSchemaGate(tx,designerOrderIntentsMigrations,'0138_designer_order_intents')", program)
        self.assertNotIn('verifyAgentAppSchema', program)
        for verifier in ('verifyDesignerGenerationSchema(tx)', 'verifyDesignerWorkspaceSchema(tx)', 'verifySavedWorkRetentionSchema(tx)'):
            self.assertIn(verifier, program)
        self.assertIn("stage='baseline-before';await baseline()", program)
        self.assertIn("stage='baseline-after';await baseline()", program)
        self.assertIn("killSignal:'SIGKILL'", program)
        self.assertIn("statement_timeout=20000", program)
        self.assertNotIn("'recover'", program)


    def test_credential_reader_is_pinned_and_frame_erased_on_failure(self):
        source = b'''closed=False
received=None
class Material:
 def frame(self,role):
  assert role=='app-db'
  return bytearray(b'a'*64+bytes([10]))
 def close(self):
  global closed
  closed=True
def parse_credentials(raw,identifier):
 global received
 received=raw
 return Material()
'''
        modules = []
        original_module = M.types.ModuleType
        def module(name):
            value = original_module(name)
            modules.append(value)
            return value
        def read(path, limit):
            return bytearray(source if path == M.READER else b'synthetic-encrypted-frame')
        with patch.object(M, 'read', side_effect=read), patch.object(M, 'READER_SHA', hashlib.sha256(source).hexdigest()), \
             patch.object(M.Path, 'lstat', return_value=SimpleNamespace(st_mode=0o400)), \
             patch.object(M.types, 'ModuleType', side_effect=module), \
             patch.object(M, 'execute', return_value=SimpleNamespace(stdout=b'synthetic-private-decrypted', returncode=0, stderr=b'')) as execute:
            with self.assertRaisesRegex(RuntimeError, 'synthetic-consumer-failure'), M.password_frame() as frame:
                self.assertEqual(frame, bytearray(SECRET))
                raise RuntimeError('synthetic-consumer-failure')
            self.assertEqual(frame, bytearray(65))
            self.assertTrue(modules[0].closed)
            self.assertFalse(any(modules[0].received))
            self.assertNotIn('synthetic-private', json.dumps(execute.call_args.args))
        with patch.object(M, 'read', side_effect=read), patch.object(M, 'READER_SHA', '0' * 64), patch.object(M, 'execute') as execute:
            with self.assertRaisesRegex(M.Refused, 'CREDENTIAL_READER_CHANGED'), M.password_frame():
                self.fail('must not reach password consumer')
            execute.assert_not_called()

    def test_embedded_node_program_parses_without_running_imports_or_database(self):
        node = shutil.which('node')
        self.assertIsNotNone(node)
        result = subprocess.run([node, '--check', '--input-type=module'],
            input=M.program('check', '127.0.0.1'), text=True, capture_output=True, timeout=10, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_existing_supervisor_accepts_shared_namespace_but_rejects_extra_endpoint(self):
        spec = importlib.util.spec_from_file_location('original_docker_guard', HERE.parent / 'mobile-candidate' / 'linux-docker.py')
        guard = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(guard)
        labels = {M.BASE_LABEL + 'deployment': M.ID, M.BASE_LABEL + 'role': 'app-data', M.BASE_LABEL + 'runtime': 'linux-v1'}
        value = {'Id': NETID, 'Name': M.NETWORK, 'Driver': 'bridge', 'Scope': 'local',
                 'Internal': True, 'EnableIPv6': False, 'Attachable': False, 'Ingress': False,
                 'Labels': labels, 'IPAM': {'Driver': 'default', 'Options': {},
                     'Config': [{'Subnet': '172.26.0.0/16', 'Gateway': '172.26.0.1'}]},
                 'Containers': {DBID: {'Name': 'ido-mobile-candidate-v1-' + M.ID + '-app-db'}}}
        network = {'name': M.NETWORK, 'internal': True, 'labels': labels}
        members = {DBID: value['Containers'][DBID]['Name']}
        # container:<db-id> shares its namespace and does not allocate another endpoint.
        self.assertEqual(guard.verify_network(value, network, members), NETID)
        broken = copy.deepcopy(value)
        broken['Containers'][CID] = {'Name': 'ido-output-review-' + OWNER}
        with self.assertRaisesRegex(guard.DockerError, 'DOCKER_FOREIGN_NETWORK_MEMBER'):
            guard.verify_network(broken, network, members)

    def test_original_recovery_only_matches_recorded_role_name_and_id(self):
        spec = importlib.util.spec_from_file_location('original_recovery', HERE.parent / 'mobile-candidate' / 'linux-recovery.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        recovery = module.Recovery.__new__(module.Recovery)
        db_name = 'ido-mobile-candidate-v1-' + M.ID + '-app-db'
        rows = [{'ID': DBID, 'Names': db_name}, {'ID': CID, 'Names': 'ido-output-review-' + OWNER}]
        recovery._call = lambda args: '\n'.join(json.dumps(row) for row in rows).encode()
        self.assertEqual(recovery._present('container', db_name, DBID), DBID)
        rows.pop(0)
        self.assertIsNone(recovery._present('container', db_name, DBID))

    def test_process_deadline_is_reset_after_preflight_failure(self):
        with self.fixture(fault='external-network'):
            before = M.DEADLINE
            with self.assertRaises(M.Refused):
                M.operate('check')
            self.assertIs(M.DEADLINE, before)

if __name__ == '__main__':
    unittest.main()
