"""Negative archive boundaries are tested without Docker or network access."""
import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('candidate_v3', Path(__file__).resolve().parents[2] / 'scripts/build-mobile-candidate-v3.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class ArchiveBoundary(unittest.TestCase):
    def test_only_runtime_roots(self):
        for name in ['server/api/app-api.mjs', 'tests/contract/api.test.mjs', 'ops/staging/app-gateway/package.runtime.json']:
            self.assertEqual(module.safe_path(name), name)

    def test_escape_and_unreviewed_inputs_fail(self):
        for name in ['../server/a', '/server/a', 'server/../.env', 'server/./a', 'server//a', 'server/a:stream',
                     'server\\a', '.env', 'node_modules/a', 'ops/staging/app-gateway/.env', 'tests/unit/a']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                module.safe_path(name)

    def test_no_ambient_credentials(self):
        self.assertFalse(any(k.upper().endswith(('TOKEN', 'SECRET', 'PASSWORD', 'DATABASE_URL')) for k in module.ENV))

if __name__ == '__main__':
    unittest.main()
