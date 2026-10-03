"""Offline host-template checks. No Docker, build, server or model execution."""
import base64
import copy
import hashlib
import importlib.util
import json
import tempfile
import unittest
import zlib
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SOURCE = 'b5e9a37a2c9f89b913b48d77324e4027d68c8aea'


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def pin(raw):
    return {'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()}


class CreationRepairImageTemplateTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.template = load('creation-repair-images-template.py')
        cls.parent = json.loads((ROOT / 'docs/optimizations/2026-10-03/restriction-images-observation.json').read_bytes())
        cls.manifest = b'local parent manifest fixture'
        cls.config = {
            'deployment': '34bcd68236c945dcaa6c181b1d505867',
            'sourceCommit': SOURCE,
            'runtimeRoot': '/srv/ido-mobile-candidate-v1/restriction-20261003-v1',
            'runtimeManifest': hashlib.sha256(cls.manifest).hexdigest(),
            'buildRoot': '/srv/ido-mobile-candidate-v1/creation-repair-images-test',
            'generationChecksum': cls.parent['expectedOfflineProofs']['api']['schemaChecksum'],
            'workspaceChecksum': cls.parent['expectedOfflineProofs']['api']['workspaceSchemaChecksum'],
            'savedWorkChecksum': cls.parent['expectedOfflineProofs']['api']['savedWorkSchemaChecksum'],
            'outputReviewChecksum': cls.parent['expectedOfflineProofs']['api']['outputReviewSchemaChecksum'],
            'roles': {
                role: {'parentImage': cls.parent['images'][role],
                       'baselineCommit': cls.parent['sourceCommit'],
                       'parentFiles': count, 'newFiles': count + delta,
                       'sourceCommit': SOURCE,
                       'baseTag': 'ido-workspace-' + role + '-base:' + SOURCE[:12]}
                for role, count, delta in (('api', 527, 2), ('agent', 148, 1))
            },
        }
        payload = {'api/source.txt': b'api fixture', 'agent/source.txt': b'agent fixture'}
        delivery = json.dumps({'format': 'ido-workspace-image-inputs-v1',
                               'roles': cls.config['roles'],
                               'files': {name: pin(raw) for name, raw in payload.items()}}).encode()
        cls.config['deliverySha256'] = hashlib.sha256(delivery).hexdigest()
        cls.parts = {'offline-build.py': (HERE / 'offline-build.py').read_bytes(),
                     'stage-support.py': b'"""Unused reader fixture; all calls mocked."""\n',
                     'config.json': json.dumps(cls.config).encode(), 'build/delivery.json': delivery,
                     **{'build/' + name: raw for name, raw in payload.items()}}

    def proof(self, role, new):
        result = copy.deepcopy(self.parent['expectedOfflineProofs'][role])
        if new:
            result['sourceCommit'] = SOURCE
            result['files'] = self.config['roles'][role]['newFiles']
            if role == 'agent':
                result.update(sourceCompositionVerified=True, sourceCompositionCases=4,
                              creationRepairSourceCommit=SOURCE,
                              creationRepairVerificationMode='offline-synthetic-responses',
                              candidateRefinementCases=8)
                for key in ('candidateRefinementVerified', 'candidateReferenceOrderVerified',
                            'candidateIdentityVerified', 'candidateExecutionIsolationVerified',
                            'candidateRefusalBeforeExtraCallVerified', 'candidateProviderIdempotencyVerified',
                            'candidatePixelsNotPersistedVerified'):
                    result[key] = True
        return result

    def invoke(self, role, new, proof):
        value = self.template.builder(self.parts, self.config)
        calls = []
        value.docker = lambda args: calls.append(args) or SimpleNamespace(stdout=json.dumps(proof))
        image = 'sha256:' + '3' * 64 if new else self.config['roles'][role]['parentImage']
        source = SOURCE if new else self.parent['sourceCommit']
        return value.proof(role, image, source, new), calls

    def test_original_parent_and_successor_proofs_pass_with_offline_command(self):
        for role in ('api', 'agent'):
            for new in (False, True):
                with self.subTest(role=role, new=new):
                    expected = self.proof(role, new)
                    actual, calls = self.invoke(role, new, expected)
                    self.assertEqual(actual, expected)
                    self.assertEqual(len(calls), 1)
                    for option in ('--pull=never', '--network=none', '--read-only',
                                   '--cap-drop=ALL', '--security-opt=no-new-privileges'):
                        self.assertIn(option, calls[0])

    def test_preserved_output_review_saved_work_and_policy_required_for_both_api_images(self):
        keys = ('schemaChecksum', 'workspaceSchemaChecksum', 'workspaceOperatorVerified',
                'savedWorkSchemaChecksum', 'savedWorkOperatorVerified', 'outputReviewSchemaChecksum',
                'outputReviewOperatorVerified', 'outputReviewSchemaImported',
                'inputPolicyVersion', 'policyVersion', 'inputIntegrityVerified',
                'diagnosticPrivacyVerified', 'outputReviewDefaultDisabledVerified',
                'outputReviewOptInVerified', 'restrictionSimplificationVerified')
        for new in (False, True):
            for key in keys:
                with self.subTest(new=new, key=key), self.assertRaises(ValueError):
                    self.invoke('api', new, {**self.proof('api', new), key: None})
            for key, value in (('databaseWrites', False), ('schemaInstalled', True)):
                with self.subTest(new=new, key=key), self.assertRaises(ValueError):
                    self.invoke('api', new, {**self.proof('api', new), key: value})

    def test_quality_and_legacy_compatibility_required_for_both_agent_images(self):
        keys = ('qualityAdvisoryVerified', 'legacyDtoCompatible', 'restrictionQualityVerified',
                'qualityAdvisoryDeliveryVerified', 'qualityHardEvidenceVerified', 'qualityLegacyDtoVerified',
                'qualitySelectedPersonStrictVerified', 'restrictionQualityCases',
                'qualityVerificationMode', 'qualityVerificationRuntimeStarted',
                'qualityVerificationPaidCalls', 'qualityVerificationDatabaseWrites',
                'restrictionSimplificationVerified')
        for new in (False, True):
            for key in keys:
                with self.subTest(new=new, key=key), self.assertRaises(ValueError):
                    self.invoke('agent', new, {**self.proof('agent', new), key: None})
            with self.assertRaises(ValueError):
                self.invoke('agent', new, {**self.proof('agent', new), 'qualityVerificationPaidCalls': False})

    def test_new_agent_requires_every_candidate_proof_and_correct_source(self):
        proof = self.proof('agent', True)
        keys = [name for name in proof if name.startswith(('candidate', 'creationRepair', 'sourceComposition'))]
        for key in keys:
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'AGENT_REPAIR_PROOF'):
                self.invoke('agent', True, {**proof, key: None})
        for key, value in (('creationRepairSourceCommit', self.parent['sourceCommit']),
                           ('candidateRefinementCases', True), ('candidateRefinementVerified', 1),
                           ('sourceCompositionCases', True), ('sourceCompositionVerified', 1)):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'AGENT_REPAIR_PROOF'):
                self.invoke('agent', True, {**proof, key: value})

    def test_old_agent_cannot_masquerade_as_new_by_source_and_count_only(self):
        old = self.proof('agent', False)
        old.update(sourceCommit=SOURCE, files=self.config['roles']['agent']['newFiles'])
        with self.assertRaisesRegex(ValueError, 'AGENT_REPAIR_PROOF'):
            self.invoke('agent', True, old)

    def test_common_proof_rejects_wrong_source_work_or_bool_counters(self):
        for role in ('api', 'agent'):
            for new in (False, True):
                for key, bad in (('sourceCommit', '0' * 40), ('runtimeStarted', True),
                                 ('paidCalls', 1), ('paidCalls', False), ('files', True),
                                 ('files', 0), ('status', 'unverified'), ('role', 'other')):
                    with self.subTest(role=role, new=new, key=key, bad=bad), self.assertRaises(ValueError):
                        self.invoke(role, new, {**self.proof(role, new), key: bad})
                with self.assertRaises(ValueError):
                    self.invoke(role, new, [])
                for key in ('runtimeStarted', 'paidCalls', 'files'):
                    incomplete = self.proof(role, new)
                    del incomplete[key]
                    with self.assertRaises(ValueError):
                        self.invoke(role, new, incomplete)

    def test_wrong_proof_call_scope_stops_before_docker(self):
        value = self.template.builder(self.parts, self.config)
        with patch.object(value, 'docker') as docker:
            for role, image, source, new in (
                ('unknown', 'image', SOURCE, True),
                ('api', 'image', self.parent['sourceCommit'], True),
                ('api', 'wrong-parent', self.parent['sourceCommit'], False),
                ('api', 'image', SOURCE, 1),
            ):
                with self.assertRaisesRegex(ValueError, 'IMAGE_PROOF_SCOPE'):
                    value.proof(role, image, source, new)
            docker.assert_not_called()

    def live_builder(self, **overrides):
        value = self.template.builder(self.parts, self.config)
        def docker(args):
            role = args[-1].rsplit('-', 1)[-1]
            return SimpleNamespace(stdout=json.dumps({
                'image': self.config['roles'][role]['parentImage'], 'running': True,
                'deployment': self.config['deployment'], 'role': role, **overrides}))
        value.docker = docker
        return value

    def test_live_identity_and_real_boolean_required(self):
        reader = SimpleNamespace(safe_read=lambda *args, **kwargs: self.manifest)
        self.template.live_parents(self.live_builder(), self.config, reader)
        for values in ({'image': 'wrong'}, {'running': False}, {'running': 1},
                       {'role': 'wrong'}, {'deployment': 'other'}, {'extra': 'unexpected'}):
            with self.subTest(values=values), self.assertRaisesRegex(ValueError, 'LIVE_PARENT_CHANGED'):
                self.template.live_parents(self.live_builder(**values), self.config, reader)
        with self.assertRaisesRegex(ValueError, 'LIVE_RUNTIME_MANIFEST_CHANGED'):
            self.template.live_parents(self.live_builder(), self.config,
                                       SimpleNamespace(safe_read=lambda *args, **kwargs: b'changed'))

    def test_sealed_roundtrip_and_tamper_detection(self):
        packed = {name: {**pin(raw), 'data': base64.b64encode(zlib.compress(raw)).decode()}
                  for name, raw in self.parts.items()}
        with patch.object(self.template, 'SEALED', packed):
            self.assertEqual(self.template.unpack(), self.parts)
            packed['offline-build.py']['sha256'] = '0' * 64
            with self.assertRaisesRegex(ValueError, 'SEALED_SOURCE_CHANGED'):
                self.template.unpack()

    def test_stage_and_repeat_attempt_preserve_original_evidence(self):
        value = self.template.builder(self.parts, self.config)
        with tempfile.TemporaryDirectory() as directory:
            config = {**self.config, 'buildRoot': str(Path(directory) / 'build')}
            with patch.object(self.template, 'protected_directory'):
                root, delivery = self.template.stage(self.parts, config, value)
                self.assertEqual(set(delivery['roles']), {'api', 'agent'})
                with self.assertRaisesRegex(ValueError, 'BUILD_ALREADY_ATTEMPTED'):
                    self.template.stage(self.parts, config, value)
            self.assertEqual((root / 'api/source.txt').read_bytes(), b'api fixture')
            target = root / 'api/source.txt'
            target.chmod(0o600)
            target.write_bytes(b'tampered')
            with self.assertRaisesRegex(ValueError, 'DELIVERY_FILE_DIGEST'):
                value.verify_delivery(root, config['deliverySha256'])

    def test_path_escape_refused_before_writing_outside_source(self):
        value = self.template.builder(self.parts, self.config)
        with tempfile.TemporaryDirectory() as directory:
            config = {**self.config, 'buildRoot': str(Path(directory) / 'build')}
            with patch.object(self.template, 'protected_directory'), \
                 self.assertRaisesRegex(ValueError, 'BUILD_SOURCE_PATH'):
                self.template.stage({**self.parts, 'build/../../escaped.txt': b'bad'}, config, value)
            self.assertFalse((Path(directory) / 'escaped.txt').exists())

    def run_double(self, directory, *, fail_parent=False, fail_agent=False, changed_live=False):
        calls = []
        def build(root, delivery, role):
            calls.append(('build', role))
            if role == 'agent' and fail_agent:
                raise ValueError('IMAGE_BUILD_FAILED_PRESERVE_LOG')
            return {'image': 'sha256:' + ('1' if role == 'api' else '2') * 64}
        def proof(role, *args):
            calls.append(('parent-proof', role))
            if role == 'agent' and fail_parent:
                raise ValueError('AGENT_QUALITY_PROOF')
        def live(*args):
            calls.append(('live-check',))
            if changed_live and calls.count(('live-check',)) == 2:
                raise ValueError('LIVE_PARENT_CHANGED')
        value = SimpleNamespace(inspect=lambda image: {'Id': image}, proof=proof, build=build)
        with ExitStack() as stack:
            stack.enter_context(patch.object(self.template, 'builder', return_value=value))
            stack.enter_context(patch.object(self.template, 'live_parents', side_effect=live))
            staged = stack.enter_context(patch.object(
                self.template, 'stage', return_value=(Path(directory) / 'source', {})))
            if fail_parent or fail_agent or changed_live:
                with self.assertRaises(ValueError):
                    self.template.run(self.parts)
                self.assertFalse((Path(directory) / 'images-ready.json').exists())
                if fail_parent:
                    staged.assert_not_called()
                    self.assertFalse(any(event[0] == 'build' for event in calls))
            else:
                result = self.template.run(self.parts)
                self.assertEqual(result['status'], 'creation-repair-images-ready-not-deployed')
                self.assertEqual(set(result['images']), {'api', 'agent'})
                self.assertIs(result['configurationUnchanged'], True)
                self.assertNotIn('outputReviewEnabled', result)
                self.assertIs(result['runtimeSwitched'], False)
                self.assertIs(result['schemaInstalled'], False)
                for key in ('databaseWrites', 'servicesRestarted', 'paidCalls', 'mobileBuilds'):
                    self.assertEqual(result[key], 0)
                self.assertEqual(json.loads((Path(directory) / 'images-ready.json').read_bytes()), result)
            self.assertEqual(len([event for event in calls if event == ('build', 'agent')]),
                             0 if fail_parent else 1)
            if not fail_parent:
                first_build = next(index for index, event in enumerate(calls) if event[0] == 'build')
                self.assertEqual({event[1] for event in calls[:first_build] if event[0] == 'parent-proof'},
                                 {'api', 'agent'})

    def test_ready_receipt_only_after_both_images_and_final_live_check(self):
        with tempfile.TemporaryDirectory() as directory:
            self.run_double(directory)

    def test_bad_parent_proof_prevents_stage_or_build(self):
        with tempfile.TemporaryDirectory() as directory:
            self.run_double(directory, fail_parent=True)

    def test_partial_failure_never_retries_or_claims_ready(self):
        with tempfile.TemporaryDirectory() as directory:
            self.run_double(directory, fail_agent=True)

    def test_changed_runtime_after_build_never_claims_ready(self):
        with tempfile.TemporaryDirectory() as directory:
            self.run_double(directory, changed_live=True)

    def test_missing_role_stops_before_docker(self):
        config = copy.deepcopy(self.config)
        del config['roles']['agent']
        with patch.object(self.template, 'builder') as build, \
             self.assertRaisesRegex(ValueError, 'BOTH_ROLES_REQUIRED'):
            self.template.run({**self.parts, 'config.json': json.dumps(config).encode()})
        build.assert_not_called()

    def test_wrong_host_stops_before_unpack_and_error_does_not_leak(self):
        with patch.object(self.template.sys, 'platform', 'win32'), \
             patch.object(self.template, 'unpack') as unpack, patch('builtins.print') as output:
            self.assertEqual(self.template.main(), 1)
            unpack.assert_not_called()
        self.assertEqual(json.loads(output.call_args.args[0])['code'], 'WRONG_HOST')
        with patch.object(self.template, 'require', side_effect=ValueError('private input https://private')), \
             patch('builtins.print') as output:
            self.assertEqual(self.template.main(), 1)
        receipt = json.loads(output.call_args.args[0])
        self.assertEqual(receipt['status'], 'creation-repair-images-not-completed')
        self.assertEqual(receipt['code'], 'ValueError')
        self.assertNotIn('private', output.call_args.args[0])


if __name__ == '__main__':
    unittest.main()
