import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

PATH = Path(__file__).resolve().parents[2] / 'ops/management/derive-designer-allowance-runtime.py'


class DesignerGrantDerivationTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('designer_grant', PATH)
        self.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.m)
        env = {'AGENT_APP_DESIGNER_ENABLED': 'true', 'AGENT_APP_DESIGNER_GENERATION_ENABLED': 'true',
               'AGENT_APP_DESIGNER_MAX_CALLS': '30', 'AGENT_APP_DESIGNER_DAILY_USER_LIMIT': '30',
               'AGENT_APP_DESIGNER_ALLOWANCE_ID': 'original-grant',
               'AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT': '2026-09-14T12:00:00Z', 'AGENT_APP_REVIEW_MAX_CALLS': '18'}
        template = {'compose': {'services': {'api': {'image': 'fixed-api-image', 'environment': env}, 'agent': {'image': 'fixed-agent-image'}}}}
        data = self.m.canonical(template)
        self.files = {self.m.TEMPLATE: data, 'runtime/linux-runtime.py': f'TEMPLATE_SHA256 = "{self.m.sha(data)}"'.encode(),
                      'runtime/linux-release.py': b"ROOT_PARTS = ('srv','ido-mobile-candidate-v1','phone-login-20260922-v1','release')",
                      'management-web/index.html': b'fixed UI', 'release/launcher.py': b'# unchanged'}
        parent = {'destination': self.m.BEFORE, 'schema': '0138_designer_order_intents', 'newTemplateSha256': self.m.sha(data),
                  'files': {name: self.m.spec(raw) for name, raw in self.files.items()}}
        self.files[self.m.MANIFEST] = self.m.canonical(parent)
        self.m.PARENT = self.m.sha(self.files[self.m.MANIFEST])

    def derive(self, **overrides):
        args = {'starts_at': '2026-09-22T13:00:00Z', 'source_commit': 'a' * 40, **overrides}
        return self.m.derive(self.files.__getitem__, **args)

    def test_separate_seven_day_grant_preserves_all_other_budgets_and_files(self):
        original = self.files.copy()
        result = self.derive()
        self.assertEqual(result, self.derive())
        self.assertEqual(self.files, original)
        old = json.loads(original[self.m.TEMPLATE])
        new = json.loads(result[self.m.TEMPLATE])
        old_env = old['compose']['services']['api']['environment']
        new_env = new['compose']['services']['api']['environment']
        changed = {key for key in old_env if old_env[key] != new_env[key]}
        self.assertEqual(changed, {'AGENT_APP_DESIGNER_ALLOWANCE_ID', 'AGENT_APP_DESIGNER_MAX_CALLS', 'AGENT_APP_DESIGNER_DAILY_USER_LIMIT', 'AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT'})
        self.assertEqual(new_env['AGENT_APP_DESIGNER_MAX_CALLS'], '23')
        self.assertEqual(new_env['AGENT_APP_DESIGNER_ALLOWANCE_EXPIRES_AT'], '2026-09-29T13:00:00Z')
        for key in changed:
            new_env[key] = old_env[key]
        self.assertEqual(new, old)
        manifest = json.loads(result[self.m.MANIFEST])
        self.assertFalse(manifest['designerGrantProposal']['executionAuthorized'])
        self.assertEqual(result['management-web/index.html'], original['management-web/index.html'])
        self.assertEqual(result['release/launcher.py'], original['release/launcher.py'])
        self.assertIn(self.m.sha(result[self.m.TEMPLATE]).encode(), result['runtime/linux-runtime.py'])

    def test_rejects_modified_input_and_invalid_activation_time(self):
        self.files['release/launcher.py'] += b'changed'
        with self.assertRaises(ValueError):
            self.derive()
        for value in ['', 'tomorrow', '2026-09-22T13:00:00', '2026-09-22T13:00:00Z;replay']:
            with self.assertRaises(ValueError):
                self.derive(starts_at=value)


if __name__ == '__main__':
    unittest.main()
