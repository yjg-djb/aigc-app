"""Read-only successor checks against shared, real-format synthetic Docker fixtures."""
import importlib.util
import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent


def load(name, identity):
    spec = importlib.util.spec_from_file_location(identity, HERE / name)
    value = importlib.util.module_from_spec(spec)
    sys.modules[identity] = value
    spec.loader.exec_module(value)
    return value


M = load('creation-repair-maintenance.py', 'creation_repair_maintenance_test_target')
F = load('test_output_review_maintenance.py', 'creation_repair_shared_transport_fixtures')


class ReadonlyTransportTests(unittest.TestCase):
    def setUp(self):
        binding = patch.object(F, 'M', M)
        binding.start()
        self.addCleanup(binding.stop)

    def fixture(self, **kwargs):
        kwargs.setdefault('proof', F.successful(present=True))
        return F.TransportTests.fixture(self, **kwargs)

    # Reuse the exact prior regressions against THIS module, never the old transport.
    test_credentials_stay_on_owned_stdin = F.TransportTests.test_credentials_only_cross_stdin_of_own_attached_container
    test_json_format_brace_regression = F.TransportTests.test_missing_json_object_brace_in_actual_database_format_is_not_hidden
    test_all_actual_inspect_formats = F.TransportTests.test_every_production_inspect_format_is_rendered_and_decoded
    test_invalid_volume_declarations = F.TransportTests.test_api_volumes_and_wrong_image_are_rejected_before_credentials_and_create
    test_invalid_image_labels = F.TransportTests.test_missing_or_changed_image_identity_and_invalid_labels_fail_before_credentials
    test_complete_database_labels = F.TransportTests.test_extra_missing_or_changed_database_labels_are_rejected
    test_wrong_database_or_multiple_networks = F.TransportTests.test_wrong_database_image_and_multiple_networks_still_fail
    test_external_network = F.TransportTests.test_foreign_or_external_network_refused_before_create
    test_unrelated_container_not_removed = F.TransportTests.test_unrelated_container_is_never_removed
    test_cleanup_uncertainty_refuses_success = F.TransportTests.test_cleanup_failure_never_reports_success
    test_real_subprocess_timeout = F.TransportTests.test_real_subprocess_timeout_is_bounded_and_redacted
    test_output_limits = F.TransportTests.test_output_limits_and_empty_success_are_not_accepted
    test_credential_reader_binding_and_erasure = F.TransportTests.test_credential_reader_is_pinned_and_frame_erased_on_failure

    def test_fixed_successor_image_database_and_current_reader(self):
        self.assertEqual(M.IMAGE, 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43')
        self.assertEqual(M.DB_IMAGE, 'sha256:77cd1f6423f3d87f6e237aaaef44684bca94fa95c71f000aac945cb64dec6d0b')
        self.assertEqual((M.DATABASE, M.SYSTEM, M.OID),
                         ('ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867', '7683155203019587622', '16384'))
        self.assertEqual(M.READER.as_posix(), '/srv/ido-mobile-candidate-v1/restriction-20261003-v1/runtime/linux-credentials.py')
        self.assertEqual(M.READER_SHA, '124b4fc5c371dcf479d4c7993454bea7f3289bae561ad3d39e89c4d77e5376e3')

    def test_verified_schema_is_the_only_successful_receipt(self):
        with self.fixture() as value:
            self.assertEqual(M.operate('check'), {**F.successful(present=True), 'maintenanceContainerRemoved': True})
            self.assertTrue(value.removed)
            self.assertEqual(sum(args[0] == 'create' for args, _ in value.calls), 1)
            self.assertEqual(sum(args[0] == 'start' for args, _ in value.calls), 1)

    def test_missing_schema_refuses_after_readonly_check_and_cleanup(self):
        with self.fixture(proof=F.successful(present=False)) as value:
            with self.assertRaisesRegex(M.Refused, '^AI_OUTPUT_REVIEW_SCHEMA_REQUIRED$'):
                M.operate('check')
            self.assertTrue(value.removed)
            self.assertEqual(sum(args[0] == 'start' for args, _ in value.calls), 1)
            self.assertFalse(any('--apply' in str(args) for args, _ in value.calls))

    def test_install_recover_and_missing_operation_refused_before_any_host_access(self):
        with patch.object(M, 'protect') as protect, patch.object(M, 'topology') as topology:
            for operation in ('install', 'recover', '', None):
                with self.subTest(operation=operation), self.assertRaisesRegex(M.Refused, '^OPERATION_REQUIRED$'):
                    M.operate(operation)
            protect.assert_not_called()
            topology.assert_not_called()
        for entry in (M.program, M.receipt):
            with self.assertRaisesRegex(M.Refused, '^OPERATION_REQUIRED$'):
                if entry is M.program:
                    entry('install', '127.0.0.1')
                else:
                    entry(b'{}', 'install')

    def test_cli_requires_explicit_check_and_does_not_default_to_an_operation(self):
        for args in ([], ['install'], ['recover'], ['check', '--apply']):
            with self.subTest(args=args), patch.object(M.sys, 'argv', ['maintenance', *args]), \
                    patch.object(M, 'operate') as operate, patch('sys.stdout', new_callable=io.StringIO) as out:
                self.assertEqual(M.main(), 1)
                operate.assert_not_called()
                value = json.loads(out.getvalue())
                self.assertEqual((value['stage'], value['code']), ('arguments', 'OPERATION_REQUIRED'))
        with self.fixture(), patch.object(M.sys, 'argv', ['maintenance', 'check']), \
                patch('sys.stdout', new_callable=io.StringIO) as out:
            self.assertEqual(M.main(), 0)
            self.assertEqual(json.loads(out.getvalue())['status'], 'output-review-schema-verified')

    def test_operator_is_literal_check_only_and_preserved_schemas_are_verified_twice(self):
        program = M.program('check', '127.0.0.1')
        self.assertIn("'--operation','check'", program)
        self.assertNotIn('options.operation', program)
        self.assertNotIn('--apply', program)
        self.assertNotIn("'install'", program)
        self.assertNotIn("'recover'", program)
        self.assertIn("readPostgresSchemaGate(tx,designerOrderIntentsMigrations,'0138_designer_order_intents')", program)
        for verifier in ('verifyDesignerGenerationSchema(tx)', 'verifyDesignerWorkspaceSchema(tx)', 'verifySavedWorkRetentionSchema(tx)'):
            self.assertIn(verifier, program)
        for stage in ('baseline-before', 'baseline-after'):
            self.assertIn("stage='" + stage + "';await baseline()", program)
        self.assertIn('set transaction read only;', program)
        self.assertIn("killSignal:'SIGKILL'", program)

    def test_optional_api_volumes_and_inherited_database_labels_keep_compatibility(self):
        for config in ({}, {'Volumes': None}, {'Volumes': {}}):
            with self.subTest(config=config), self.fixture(api_config=config) as value:
                self.assertEqual(M.operate('check')['status'], 'output-review-schema-verified')
                self.assertEqual(value.image_labels, F.DB_IMAGE_LABELS)
                self.assertTrue(value.removed)
        for labels in (None, {}):
            with self.subTest(labels=labels), self.fixture(image_labels=labels):
                self.assertEqual(M.operate('check')['status'], 'output-review-schema-verified')

    def test_database_restart_and_sandbox_changes_refuse_before_start(self):
        for fault in ('db-restarted', 'sandbox-changed', 'direct-network', 'foreign-namespace', 'extra-network', 'mounted-volume'):
            with self.subTest(fault=fault), self.fixture(fault=fault) as value:
                with self.assertRaises(M.Refused):
                    M.operate('check')
                self.assertFalse(value.started)
                self.assertTrue(value.removed)

    def test_create_and_start_timeouts_cleanup_without_retry(self):
        for fault in ('create-timeout', 'start-timeout'):
            with self.subTest(fault=fault), self.fixture(fault=fault) as value:
                with self.assertRaisesRegex(M.Refused, '^COMMAND_TIMEOUT$'):
                    M.operate('check')
                self.assertTrue(value.removed)
                self.assertEqual(sum(args[0] == 'create' for args, _ in value.calls), 1)
                self.assertLessEqual(sum(args[0] == 'start' for args, _ in value.calls), 1)

    def test_installed_wrong_or_private_receipts_are_not_accepted(self):
        good = F.successful(present=True)
        bad = [F.successful('install'), dict(good, extra=F.SECRET.decode()), dict(good, paidCalls=1),
               dict(good, schemaChecksum='0' * 64), dict(good, alreadyPresent=False),
               dict(good, preservedSchemasVerified=False), dict(good, paidCalls=False)]
        for proof in bad:
            with self.subTest(keys=list(proof)), self.fixture(proof=proof) as value:
                with self.assertRaisesRegex(M.Refused, '^OPERATOR_RECEIPT_INVALID$'):
                    M.operate('check')
                self.assertTrue(value.removed)
        with self.fixture(fault='start-private-error'), patch.object(M.sys, 'argv', ['maintenance', 'check']), \
                patch('sys.stdout', new_callable=io.StringIO) as out:
            self.assertEqual(M.main(), 1)
            self.assertNotIn(F.SECRET.decode().strip(), out.getvalue())
            self.assertEqual(json.loads(out.getvalue())['code'], 'JSON_RECEIPT_INVALID')

    def test_known_operator_failure_keeps_fixed_code(self):
        proof = {'status': 'output-review-maintenance-refused', 'stage': 'operator',
                 'code': 'AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED'}
        with self.fixture(proof=proof) as value:
            with self.assertRaisesRegex(M.Refused, '^AI_OUTPUT_REVIEW_GUARD_BASELINE_REQUIRED$'):
                M.operate('check')
            self.assertTrue(value.removed)


if __name__ == '__main__':
    unittest.main()
