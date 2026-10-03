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
SPEC = importlib.util.spec_from_file_location('restriction_agent_verifier', HERE / 'verify-restriction-agent.py')
V = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(V)


class RestrictionAgentVerifierTests(unittest.TestCase):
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
        (self.root / 'designer-flow-source.json').write_text(json.dumps({'role': 'agent', 'sourceCommit': V.SOURCE}))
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
            proof = V.verify(self.root)
        self.assertEqual(proof['restrictionQualityCases'], 31)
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
            V.verify(self.root)

    def test_changed_snapshot_rejected(self):
        source = self.root / 'quality-dto-baseline/image_generation.py.txt'
        source.write_bytes(source.read_bytes() + b'\n')
        with self.assertRaisesRegex(ValueError, 'QUALITY_DTO_DIGEST'):
            V.verify(self.root)

    def test_missing_snapshot_rejected(self):
        (self.root / 'quality-dto-baseline/presentation.py.txt').unlink()
        with self.assertRaisesRegex(ValueError, 'QUALITY_DTO_FILE_REQUIRED'):
            V.verify(self.root)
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
            V.verify(self.root)


if __name__ == '__main__':
    unittest.main()
