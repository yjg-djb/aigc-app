"""Exercise the actual deployed entry, including lazy route dependency loading."""
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch


class DeployedRuntimeFactory(unittest.TestCase):
    def test_continuous_runtime_preserves_routes_and_deployed_model_policy(self):
        root = Path(__file__).resolve().parents[3]
        environment = json.loads((root / 'tests/fixtures/ai-agent-startup-environment.json').read_bytes())
        environment.update(DATABASE_URL='postgresql+asyncpg://postgres:synthetic_only@127.0.0.1:5432/unused',
                           TASK_SERVICE_TOKEN='b' * 64, DIRECT_ARK_API_KEY='c' * 32)
        with patch.dict(os.environ, environment, clear=True), patch('socket.socket.connect', side_effect=AssertionError('network forbidden')):
            from app.config.settings import get_settings
            from app.models.dependencies import get_model_gateway
            get_settings.cache_clear()
            from app.runtime import create_runtime_app
            app = create_runtime_app()
            paths = app.openapi()['paths']
            self.assertIn('/api/v1/health/ready', paths)
            self.assertTrue(any('/presentations/' in path for path in paths))
            self.assertTrue(any('/tasks/' in path for path in paths))
            self.assertIsNone(app.docs_url)
            provider = next(p for p in get_model_gateway()._providers.values() if hasattr(p, 'policy_sha256'))
            self.assertEqual(provider.policy_sha256, 'b9d045b128adb358b828040950b73d06d2fd894fae899caf86e663ab8e54ee42')
            get_settings.cache_clear()


if __name__ == '__main__':
    unittest.main()
