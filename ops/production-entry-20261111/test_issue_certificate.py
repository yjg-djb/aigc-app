"""Isolated POSIX preflight and real Certbot argument parsing. Never issues a certificate."""
import hashlib
import importlib.metadata
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import unittest
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = Path('/var/lib/cert-issue-fixture')


def isolated():
    if os.name != 'posix' or os.geteuid() != 0 or not Path('/.dockerenv').is_file() or os.environ.get('IDO_CERT_PARSER_ISOLATED') != '1':
        raise RuntimeError('ISOLATED_POSIX_CONTAINER_REQUIRED')


class CertificateGuardTests(unittest.TestCase):
    def setUp(self):
        isolated()
        if ROOT.exists(): shutil.rmtree(ROOT)
        ROOT.mkdir(mode=0o755)
        self.base = ROOT/'letsencrypt'
        self.base.mkdir(mode=0o755)
        self.webroot = ROOT/'validation'
        (self.webroot/'.well-known/acme-challenge').mkdir(parents=True, mode=0o755)
        self.accounts = self.base/'accounts/acme-v02.api.letsencrypt.org/directory'
        self.accounts.mkdir(parents=True, mode=0o755)
        self.account = self.accounts/('a'*32)
        self.account.mkdir(mode=0o700)
        self.config = ROOT/'cli.ini'
        self.config.write_text('max-log-backups = 0\npreconfigured-renewal = True\n')
        self.config.chmod(0o644)
        spec = importlib.util.spec_from_file_location('tested_certificate_guard', HERE/'issue-certificate.py')
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def args(self):
        return self.mod.prepare('/usr/local/bin/certbot',self.base,self.webroot,(self.config,))

    def parse(self, argv):
        from certbot._internal import cli, constants
        from certbot._internal.plugins import disco
        with patch.dict(constants.CLI_DEFAULTS, {'config_files': [str(self.config)]}):
            return cli.prepare_and_parse_args(disco.PluginsRegistry.find_all(), argv[1:])

    def test_xdg_empty_relative_tilde_and_glob_are_refused(self):
        for value in ('','relative','~/config','/root/config*','/root/config?','/root/[config]'):
            with self.subTest(value=value), patch.dict(os.environ, {'XDG_CONFIG_HOME':value}):
                with self.assertRaisesRegex(RuntimeError,'XDG_CONFIG_PATH_REQUIRES_REVIEW'):
                    self.mod.default_configuration_files(self.base)

    def test_xdg_absolute_and_unset_match_expected_paths(self):
        with patch.dict(os.environ, {'XDG_CONFIG_HOME':str(ROOT/'xdg')}):
            self.assertEqual(self.mod.default_configuration_files(self.base),
                (self.base/'cli.ini',ROOT/'xdg/letsencrypt/cli.ini'))
        with patch.dict(os.environ, {}, clear=True):
            self.assertEqual(self.mod.default_configuration_files(self.base),
                (self.base/'cli.ini',Path.home()/'.config/letsencrypt/cli.ini'))

    def test_safe_distribution_config_and_exact_existing_account(self):
        with patch.object(self.mod.subprocess, 'run') as run:
            args = self.args()
        run.assert_not_called()
        self.assertEqual(args[1], 'certonly')
        self.assertEqual(args[args.index('--domain')+1], 'api.fcztcx.com')
        self.assertEqual(args[args.index('--cert-name')+1], 'ido-production-api')
        self.assertEqual(args[args.index('--account')+1], self.account.name)
        self.assertNotIn('renew',args)
        self.assertNotIn('--nginx',args)
        self.assertNotIn('--force-renewal',args)
        self.assertNotIn('--expand',args)
        self.assertNotIn('--register-unsafely-without-email',args)

    def test_real_certbot_parser_selects_webroot_without_installer_or_hooks(self):
        from certbot._internal.plugins import selection
        cfg = self.parse(self.args())
        self.assertEqual(selection.cli_plugin_requests(cfg), ('webroot',None))
        self.assertIsNone(cfg.installer)
        self.assertIsNone(cfg.configurator)
        self.assertFalse(cfg.nginx)
        self.assertFalse(cfg.apache)
        for key in ('pre_hook','post_hook','deploy_hook'):
            self.assertIsNone(getattr(cfg,key))
        self.assertFalse(cfg.directory_hooks)
        self.assertEqual(cfg.domains,['api.fcztcx.com'])
        self.assertEqual(cfg.certname,'ido-production-api')
        self.assertEqual(cfg.webroot_path,[str(self.webroot)])
        self.assertEqual(cfg.account,self.account.name)
        self.assertEqual(cfg.server,self.mod.SERVER)
        self.assertFalse(cfg.dry_run)
        self.assertEqual(cfg.config_dir,str(self.base))

    def test_real_parser_dev_null_does_not_clear_default_configuration(self):
        self.config.write_text('installer = nginx\n')
        cfg = self.parse(['/usr/local/bin/certbot','certonly','--config','/dev/null'])
        self.assertEqual(cfg.installer,'nginx')
        with self.assertRaisesRegex(RuntimeError,'CONFIG_KEY_REQUIRES_REVIEW:installer'):
            self.args()

    def test_all_service_hooks_and_extra_scope_keys_are_rejected(self):
        for key in ('installer','nginx','apache','authenticator','domains','domain','webroot-path',
                    'pre_hook','post-hook','deploy-hook','renew-hook','config','config-dir','server',
                    'manual-auth-hook','force-renewal','duplicate','expand'):
            with self.subTest(key=key):
                self.config.write_text(key+' = unsafe-value\n')
                with self.assertRaisesRegex(RuntimeError,'CONFIG_KEY_REQUIRES_REVIEW:'):
                    self.args()

    def test_multiline_and_unknown_config_syntax_refused(self):
        for raw in (b'email = [\ninstaller = nginx\n]\n', b'[unsafe-section]\n', b'email = x\n--nginx\n'):
            with self.subTest(raw=raw):
                with self.assertRaises(RuntimeError):
                    self.mod.configuration_keys(raw)

    def test_writable_config_refused(self):
        self.config.chmod(0o666)
        with self.assertRaisesRegex(RuntimeError,'CONFIG_FILE_REQUIRES_REVIEW'):
            self.args()

    def test_symlink_config_refused_without_following(self):
        target=ROOT/'other.ini'; target.write_text('max-log-backups=0\n')
        self.config.unlink(); self.config.symlink_to(target)
        with self.assertRaises(OSError): self.args()

    def test_large_config_refused(self):
        self.config.write_bytes(b'#'+b'x'*65536)
        with self.assertRaisesRegex(RuntimeError,'CONFIG_FILE_REQUIRES_REVIEW'):
            self.args()

    def test_missing_multiple_or_invalid_accounts_refused(self):
        self.account.rmdir()
        with self.assertRaisesRegex(RuntimeError,'EXPECTED_ONE_EXISTING_ACCOUNT'): self.args()
        self.account.mkdir(mode=0o700)
        extra=self.accounts/('b'*32); extra.mkdir(mode=0o700)
        with self.assertRaisesRegex(RuntimeError,'EXPECTED_ONE_EXISTING_ACCOUNT'): self.args()
        extra.rmdir(); self.account.rename(self.accounts/'invalid-account')
        with self.assertRaisesRegex(RuntimeError,'EXPECTED_ONE_EXISTING_ACCOUNT'): self.args()

    def test_account_symlink_refused(self):
        self.account.rmdir()
        self.account.symlink_to(self.webroot,target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError,'DIRECTORY_REQUIRES_REVIEW'): self.args()

    def test_each_existing_lineage_location_refused(self):
        targets=(self.base/'live'/self.mod.NAME,self.base/'archive'/self.mod.NAME,
                 self.base/'renewal'/(self.mod.NAME+'.conf'))
        for target in targets:
            with self.subTest(path=target):
                target.parent.mkdir(mode=0o755,exist_ok=True)
                target.write_text('existing-content')
                with self.assertRaisesRegex(RuntimeError,'CERTIFICATE_PATH_ALREADY_EXISTS'): self.args()
                self.assertEqual(target.read_text(),'existing-content')
                target.unlink()
        targets[0].symlink_to(ROOT/'missing')
        with self.assertRaisesRegex(RuntimeError,'CERTIFICATE_PATH_ALREADY_EXISTS'): self.args()

    def test_webroot_writable_or_symlink_refused(self):
        self.webroot.chmod(0o777)
        with self.assertRaisesRegex(RuntimeError,'DIRECTORY_REQUIRES_REVIEW'): self.args()
        self.webroot.chmod(0o755)
        shutil.rmtree(self.webroot)
        self.webroot.symlink_to(self.base,target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError,'DIRECTORY_REQUIRES_REVIEW'): self.args()


if __name__ == '__main__':
    isolated()
    suite=unittest.defaultTestLoader.loadTestsFromTestCase(CertificateGuardTests)
    cases=[case.id() for case in suite]
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    print('IDO_CERT_GUARD_RESULT='+json.dumps({'status':'passed' if result.wasSuccessful() else 'failed',
        'testsRun':result.testsRun,'skipped':len(result.skipped),'cases':cases,
        'certbotVersion':importlib.metadata.version('certbot'),'pythonVersion':sys.version,
        'realPosixPermissions':True,'realCertbotArgumentParser':True,'acmeCalls':0,
        'certificatesIssued':0,'systemdCalls':0,'nginxReloads':0}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
