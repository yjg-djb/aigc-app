"""Local verifier boundary tests; no pytest, Docker, server or provider calls."""
import builtins
import importlib.util
import json
import shutil
import socket
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
BACKEND = ROOT / 'ido-ai-engine/backend'
SPEC = importlib.util.spec_from_file_location('creation_repair_agent_verifier', HERE / 'verify-creation-repair-agent.py')
V = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(V)
SOURCE = 'b5e9a37a2c9f89b913b48d77324e4027d68c8aea'


class CreationRepairAgentVerifierTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_path = list(sys.path)
        sys.path.insert(0, str(BACKEND))

    @classmethod
    def tearDownClass(cls):
        sys.path[:] = cls.original_path

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='restriction-agent-proof-')
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        (self.root / 'designer-flow-source.json').write_text(json.dumps({'role': 'agent', 'sourceCommit': SOURCE}))
        fixtures = self.root / 'quality-dto-baseline'
        fixtures.mkdir()
        for name in V.DTO_HASHES:
            shutil.copyfile(BACKEND / 'tests/fixtures/quality_dto_42054527a' / (name + '.py.txt'),
                            fixtures / (name + '.py.txt'))

    def test_real_agent_behavior_and_old_dto_parse_without_dev_tools(self):
        original = builtins.__import__
        def imports(name, *args, **kwargs):
            if name == 'pytest' or name == 'tests' or name.startswith('tests.'):
                raise AssertionError('developer test dependencies must not be imported')
            return original(name, *args, **kwargs)
        with patch('builtins.__import__', side_effect=imports), \
             patch('subprocess.run', side_effect=AssertionError('no subprocess')), \
             patch('subprocess.Popen', side_effect=AssertionError('no subprocess')):
            proof = V.verify(self.root, source_commit=SOURCE)
        self.assertEqual(proof['restrictionQualityCases'], 31)
        self.assertEqual(proof['candidateRefinementCases'], 8)
        self.assertIs(proof['sourceCompositionVerified'], True)
        self.assertEqual(proof['sourceCompositionCases'], 4)
        self.assertEqual(proof['creationRepairSourceCommit'], SOURCE)
        for name in ('candidateRefinementVerified', 'candidateReferenceOrderVerified',
                     'candidateIdentityVerified', 'candidateExecutionIsolationVerified',
                     'candidateRefusalBeforeExtraCallVerified',
                     'candidateProviderIdempotencyVerified', 'candidatePixelsNotPersistedVerified'):
            self.assertIs(proof[name], True)
        self.assertTrue(proof['qualityLegacyDtoVerified'])
        self.assertTrue(proof['restrictionSimplificationVerified'])
        self.assertTrue(proof['qualityAdvisoryVerified'])
        self.assertTrue(proof['legacyDtoCompatible'])
        self.assertEqual(proof['qualityVerificationMode'], 'offline-synthetic-responses')
        self.assertTrue(proof['qualitySelectedPersonStrictVerified'])
        self.assertEqual(proof['qualityVerificationPaidCalls'], 0)
        self.assertFalse(proof['qualityVerificationRuntimeStarted'])
        self.assertFalse(any(name.startswith('_offline_quality_dto_') for name in sys.modules))

    def test_wrong_source_rejected_before_agent_import(self):
        (self.root / 'designer-flow-source.json').write_text(json.dumps({'role': 'agent', 'sourceCommit': '0' * 40}))
        with patch.object(V, 'behavior_checks', side_effect=AssertionError('must not run')), \
             self.assertRaisesRegex(ValueError, 'QUALITY_SOURCE_COMMIT'):
            V.verify(self.root, source_commit=SOURCE)

    def test_changed_snapshot_rejected(self):
        source = self.root / 'quality-dto-baseline/image_generation.py.txt'
        source.write_bytes(source.read_bytes() + b'\n')
        with self.assertRaisesRegex(ValueError, 'QUALITY_DTO_DIGEST'):
            V.verify(self.root, source_commit=SOURCE)

    def test_missing_snapshot_rejected(self):
        (self.root / 'quality-dto-baseline/presentation.py.txt').unlink()
        with self.assertRaisesRegex(ValueError, 'QUALITY_DTO_FILE_REQUIRED'):
            V.verify(self.root, source_commit=SOURCE)
        self.assertFalse(any(name.startswith('_offline_quality_dto_') for name in sys.modules))

    def test_crlf_checkout_snapshots_have_same_digest(self):
        for name in V.DTO_HASHES:
            source = self.root / 'quality-dto-baseline' / (name + '.py.txt')
            source.write_bytes(source.read_bytes().replace(b'\r\n', b'\n').replace(b'\n', b'\r\n'))
        with V.previous_schemas(self.root) as schemas:
            self.assertIn('ImageAgentOutput', vars(schemas['image_generation']))

    def test_network_guard_refuses_real_connections(self):
        with V.no_network(), self.assertRaisesRegex(RuntimeError, 'OFFLINE_VERIFIER_NETWORK_REFUSED'):
            socket.create_connection(('127.0.0.1', 1))

    def test_verifier_detects_loose_person_score_regression(self):
        from app.agents import presentation
        original = presentation.require_review_evidence
        def loose(raw, *, flags, scores):
            if raw.get('person_consistency_score') is True:
                raw = {**raw, 'person_consistency_score': 0.98}
            original(raw, flags=flags, scores=scores)
        with patch.object(presentation, 'require_review_evidence', side_effect=loose), \
             self.assertRaisesRegex(ValueError, 'QUALITY_PERSON_STRICT_EVIDENCE'):
            V.verify(self.root, source_commit=SOURCE)


    def test_source_must_be_explicit_and_valid_before_any_import(self):
        for source in (None, True, '', 'HEAD', 'f' * 39, 'F' * 40, 'f' * 41):
            with self.subTest(source=source), \
                 patch.object(V, 'behavior_checks', side_effect=AssertionError('must not run')), \
                 self.assertRaisesRegex(ValueError, 'CREATION_REPAIR_SOURCE_COMMIT_REQUIRED'):
                V.verify(self.root, source_commit=source)
        with self.assertRaises(TypeError):
            V.verify(self.root)

    def test_source_is_supplied_by_new_sealed_caller_not_old_global(self):
        newer = '1' * 40
        (self.root / 'designer-flow-source.json').write_text(
            json.dumps({'role': 'agent', 'sourceCommit': newer}))
        with patch.object(V, 'behavior_checks', return_value=31), \
             patch.object(V, 'refinement_checks', return_value=8), \
             patch.object(V, 'composition_checks', return_value=4):
            proof = V.verify(self.root, source_commit=newer)
        self.assertEqual(proof['creationRepairSourceCommit'], newer)
        self.assertNotIn('SOURCE', vars(V))

    def test_verifier_detects_removed_candidate_reference(self):
        from app.agents import image
        original = image.refinement_request
        async def dropped(*args, **kwargs):
            prompt, references = await original(*args, **kwargs)
            return prompt, references[:-1]
        with patch.object(image, 'refinement_request', side_effect=dropped), \
             self.assertRaisesRegex(ValueError, 'REFINEMENT_REFERENCE_ORDER'):
            V.verify(self.root, source_commit=SOURCE)

    def test_verifier_detects_lost_reference_authority(self):
        from app.agents import image
        original = image.refinement_request
        async def reversed_order(*args, **kwargs):
            prompt, references = await original(*args, **kwargs)
            return prompt, list(reversed(references))
        with patch.object(image, 'refinement_request', side_effect=reversed_order), \
             self.assertRaisesRegex(ValueError, 'REFINEMENT_REFERENCE_ORDER'):
            V.verify(self.root, source_commit=SOURCE)

    def test_verifier_detects_provider_idempotency_collision(self):
        from app.models.providers.app_image import AppImageProvider
        original = AppImageProvider.generate
        async def collide(self, request):
            request = request.model_copy(update={'metadata': {**request.metadata, 'asset_index': '0'}})
            return await original(self, request)
        with patch.object(AppImageProvider, 'generate', new=collide), \
             self.assertRaisesRegex(ValueError, 'REFINEMENT_PROVIDER_IDEMPOTENCY'):
            V.verify(self.root, source_commit=SOURCE)



    def test_verifier_detects_unprojected_category_views(self):
        from app.agents import image
        original = image.source_review_context
        def unchanged(brief):
            current = original(brief)
            if 'source_composition_policy' not in current:
                return current
            return {'identity_fingerprint': brief.identity_fingerprint.model_dump(mode='json'),
                    'category_capability': brief.category_capability.model_dump(mode='json')}
        with patch.object(image, 'source_review_context', side_effect=unchanged), \
             self.assertRaisesRegex(ValueError, 'COMPOSITION_SCOPE_REQUIRED'):
            V.verify(self.root, source_commit=SOURCE)

    def test_verifier_detects_removing_standard_template_scope(self):
        from app.skills import image_generation, source_composition
        original = source_composition.is_template_source_edit
        def direct_only(brief):
            return original(brief) and brief.interpretation_policy.mode.value == 'direct'
        with patch.object(source_composition, 'is_template_source_edit', side_effect=direct_only), \
             patch.object(image_generation, 'is_template_source_edit', side_effect=direct_only), \
             self.assertRaisesRegex(ValueError, 'COMPOSITION_SCOPE_REQUIRED'):
            V.verify(self.root, source_commit=SOURCE)


if __name__ == '__main__':
    unittest.main()
