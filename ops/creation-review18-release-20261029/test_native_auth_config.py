"""native-auth-config.py: the files it writes are what the API loader and the plugin accept, root/0400/1000 only,
never replaced, and nothing secret is printed. The permission test needs a disposable Linux container (root)."""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
spec = importlib.util.spec_from_file_location('native_auth_config', HERE/'native-auth-config.py')
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)
NODE = os.environ.get('NODE', shutil.which('node') or '')


class ConfigShapeTests(unittest.TestCase):
    def test_documents_match_the_api_loader_and_the_plugin(self):
        api, identity = M.documents('LTAI5tSyntheticKey01', 'synthetic-secret-0123456789')
        self.assertEqual(set(identity), {'gatewaySecret', 'accountsSecret'})  # NativeRealmSetup's SECRETS.
        self.assertEqual((api['gatewaySecret'], api['accountsSecret']), (identity['gatewaySecret'], identity['accountsSecret']))
        self.assertNotEqual(api['gatewaySecret'], api['accountsSecret'])
        self.assertEqual(api['sms']['templateCode'], 'SMS_339107724')
        if not NODE: self.skipTest('node not available')
        directory = Path(tempfile.mkdtemp(prefix='ido-native-config-'))  # Outside the checkout, as the loader requires.
        try:
            (directory/'api.json').write_text(json.dumps(api, ensure_ascii=False), encoding='utf-8')
            program = ('import { loadMobileNativeAuthConfiguration as load } from ' + json.dumps((ROOT/'server/candidates/mobile-native-auth-runtime.ts').as_uri()) + ';'
                       'const c = load({ MOBILE_NATIVE_AUTH_CONFIG_PATH: process.argv[1] });'
                       'console.log(JSON.stringify({ sms: !!c.sms, version: c.policy.version, gateway: c.gatewayClientId, template: c.sms.templateCode, quota: c.quotaSecret.byteLength, pepper: c.sms.pepper.byteLength }));')
            out = subprocess.run([NODE, '--input-type=module', '-e', program, str(directory/'api.json')], capture_output=True, text=True, encoding='utf-8', check=True, cwd=ROOT).stdout
            self.assertEqual(json.loads(out), {'sms': True, 'version': '2026-10-29', 'gateway': 'ido-native-gateway', 'template': 'SMS_339107724', 'quota': 32, 'pepper': 32})
        finally: shutil.rmtree(directory)


@unittest.skipUnless(sys.platform == 'linux' and hasattr(os, 'geteuid') and os.geteuid() == 0, 'requires a disposable Linux container')
class ConfigFileTests(unittest.TestCase):
    def test_writes_two_0400_files_for_uid_1000_prints_no_secret_and_never_replaces(self):
        directory = Path(tempfile.mkdtemp()) / 'ido-mobile-native-auth' / '20261029-v1'
        answers = iter(['LTAI5tSyntheticKey01', 'synthetic-secret-0123456789'])
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(io.StringIO()):
            M.main(reader=lambda prompt: next(answers), directory=directory)
        report = json.loads(out.getvalue())
        self.assertEqual(report['status'], 'native-auth-config-prepared')
        for name in ('api.json', 'identity.json'):
            stat = (directory/name).stat()
            self.assertEqual((stat.st_uid, stat.st_gid, oct(stat.st_mode & 0o777)), (1000, 1000, '0o400'))
        api = json.loads((directory/'api.json').read_text())
        for secret in (api['gatewaySecret'], api['sms']['secret'], api['sms']['keyId'], api['quotaSecret']):
            self.assertNotIn(secret, out.getvalue())
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as refused:
            M.main(reader=lambda prompt: 'x', directory=directory)
        self.assertIn('ALREADY_PREPARED', str(refused.exception))
        bad = Path(tempfile.mkdtemp()) / 'x' / 'v1'
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as invalid:
            M.main(reader=lambda prompt: 'not valid!', directory=bad)
        self.assertIn('INPUT_INVALID', str(invalid.exception)); self.assertFalse(bad.exists())


if __name__ == '__main__':
    unittest.main(verbosity=2)
