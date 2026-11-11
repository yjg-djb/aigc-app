"""Isolated Certbot 2.9 parser/ConfigObj checks; external reconfigure is mocked."""
import contextlib
import copy
import hashlib
import importlib.metadata
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
BASE = Path('/etc/letsencrypt')
OP = Path('/var/lib/ido-api-renewal-20261111-v1')
HOOK = Path('/etc/nginx/ido-production-api/renew-api-certificate.sh')
WEBROOT = Path('/var/lib/letsencrypt/ido-production-api')
ACCOUNT = 'a'*32


def isolated():
    if os.name != 'posix' or os.geteuid() != 0 or not Path('/.dockerenv').is_file() or os.environ.get('IDO_RENEWAL_ISOLATED') != '1':
        raise RuntimeError('DEDICATED_NETWORK_NONE_CONTAINER_REQUIRED')


class ConfigureRenewalTests(unittest.TestCase):
    def setUp(self):
        isolated()
        for root in (BASE, OP, HOOK.parent, WEBROOT):
            if root.exists():
                for child in root.iterdir():
                    if child.is_dir() and not child.is_symlink(): shutil.rmtree(child)
                    else: child.unlink()
            root.mkdir(parents=True, mode=0o755, exist_ok=True)
        OP.rmdir()
        spec = importlib.util.spec_from_file_location('tested_renewal', HERE/'configure-renewal.py')
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)
        self.renewal = BASE/'renewal/ido-production-api.conf'
        self.renewal.parent.mkdir(mode=0o755)
        self.raw = ('version = 2.9.0\narchive_dir = /etc/letsencrypt/archive/ido-production-api\n'
                    + ''.join(f'{key} = /etc/letsencrypt/live/ido-production-api/{key}.pem\n'
                              for key in ('cert','privkey','chain','fullchain'))
                    + '\n[renewalparams]\naccount = '+ACCOUNT+'\nauthenticator = webroot\n'
                    + 'server = https://acme-v02.api.letsencrypt.org/directory\nkey_type = rsa\n'
                    + 'webroot_path = /var/lib/letsencrypt/ido-production-api,\n'
                    + '[[webroot_map]]\napi.fcztcx.com = /var/lib/letsencrypt/ido-production-api\n').encode()
        self.renewal.write_bytes(self.raw)
        self.old = {}
        for name in ('staging.fcztcx.com', 'fcztcx-official'):
            path = self.renewal.parent/(name+'.conf')
            path.write_bytes(('# Independent existing '+name+'\n[renewalparams]\nauthenticator = nginx\n').encode())
            self.old[path] = path.read_bytes()
        HOOK.write_text('#!/bin/sh\nexit 99\n')
        HOOK.chmod(0o700)
        archive = BASE/'archive/ido-production-api'
        archive.mkdir(parents=True, mode=0o700)
        self.mod.LINEAGE.mkdir(parents=True, mode=0o700)
        for stem in ('cert','chain','fullchain','privkey'):
            target=archive/(stem+'1.pem')
            target.write_bytes(('synthetic-public-state-'+stem).encode())
            target.chmod(0o600)
            (self.mod.LINEAGE/(stem+'.pem')).symlink_to('../../archive/ido-production-api/'+stem+'1.pem')
        self.repeat = Mock()
        self.external_calls = []
        self.fault = None

    def configured_bytes(self):
        return self.raw.replace(b'[[webroot_map]]', ('renew_hook = '+str(HOOK)+'\n[[webroot_map]]').encode())

    def parsed_pair(self):
        return self.mod.validate_renewal(self.raw,None), self.mod.validate_renewal(self.configured_bytes(),str(HOOK))

    def certificate(self):
        return {'leafSha256':hashlib.sha256((self.mod.LINEAGE/'fullchain.pem').read_bytes()).hexdigest()}

    def atomic_new(self, path, raw):
        with path.open('xb') as stream: stream.write(raw)
        path.chmod(0o600)

    def external_reconfigure(self, argv, **kwargs):
        self.assertEqual(argv,self.mod.command())
        self.assertEqual(kwargs,{'stdout':subprocess.PIPE,'stderr':subprocess.STDOUT,'timeout':300})
        self.external_calls.append(argv)
        self.renewal.write_bytes(self.configured_bytes())
        if self.fault == 'certificate':
            (self.mod.LINEAGE/'fullchain.pem').write_bytes(b'changed-production-certificate')
        if self.fault == 'old-renewal':
            next(iter(self.old)).write_bytes(b'changed-old-renewal')
        output = b'Configuration updated\n' if self.fault == 'marker' else b'Hook output:\nIDO_API_CERT_HOOK_RELOADED\n'
        return subprocess.CompletedProcess(argv,0,stdout=output)

    def invoke(self):
        def timer(argv):
            self.assertEqual(argv[0],'/usr/bin/systemctl')
            self.assertIn(argv[1],('is-active','is-enabled','show'))
            self.assertIn('certbot.timer',argv)
            return subprocess.CompletedProcess(argv,0,stdout=b'ActiveState=active\nUnitFileState=enabled\nNextElapseUSecRealtime=Thu 2026-11-12 00:10:53 CST\n')
        b=SimpleNamespace(checked_dirs=lambda p:self.assertTrue(p.is_dir()),
            read_regular=lambda p,**k:(p.read_bytes(),None),atomic_new=self.atomic_new,
            command=timer,SYSTEMCTL='/usr/bin/systemctl')
        issued={'default_configuration_files':lambda _:(), 'configuration_keys':lambda _:None}
        https={'b':b,'repeat':self.repeat,'templates':lambda:(b'config',b'hook'),'certificate':self.certificate}
        def dependency(name,*_):
            return issued if name=='ido-api-certificate-20261111-v1.py' else https
        from certbot._internal import constants
        with patch.object(self.mod,'load_reviewed',side_effect=dependency), \
             patch.object(self.mod.socket,'gethostname',return_value='ido-staging-app-01'), \
             patch.object(self.mod.subprocess,'check_output',return_value='certbot 2.9.0\n'), \
             patch.object(self.mod.subprocess,'run',side_effect=self.external_reconfigure), \
             patch.dict(constants.CLI_DEFAULTS,{'config_files':[]}), contextlib.redirect_stdout(io.StringIO()):
            self.mod.main()

    def test_real_parser_reconfigure_retains_existing_lineage_settings(self):
        from certbot._internal import constants
        with patch.dict(constants.CLI_DEFAULTS,{'config_files':[]}):
            cfg=self.mod.validate_effective_config(self.mod.command())
        self.assertEqual(cfg.verb,'reconfigure')
        self.assertEqual(cfg.certname,self.mod.NAME)
        self.assertTrue(cfg.run_deploy_hooks)
        self.assertFalse(cfg.directory_hooks)
        self.assertFalse(cfg.quiet)
        self.assertIsNone(cfg.installer)
        self.assertFalse(cfg.pre_hook)
        self.assertFalse(cfg.post_hook)
        self.assertEqual(cfg.deploy_hook,str(HOOK))
        self.assertEqual(cfg.renew_hook,str(HOOK))
        # Reconfigure must load the reviewed lineage webroot/account/server, not override them.
        for flag in ('--domain','--domains','--account','--server','--webroot-path','--nginx','--force-renewal'):
            self.assertNotIn(flag,self.mod.command())

    def test_real_configobj_accepts_exact_paths_webroot_map_and_hook(self):
        before,after=self.parsed_pair()
        self.assertEqual(before['renewalparams']['account'],ACCOUNT)
        self.assertEqual(before['renewalparams']['webroot_map'],{self.mod.DOMAIN:str(WEBROOT)})
        self.assertEqual(after['renewalparams']['renew_hook'],str(HOOK))
        self.mod.validate_completion(before,after,{'leaf':'stable'},{'leaf':'stable'},'IDO_API_CERT_HOOK_RELOADED',0)

    def test_mismatched_domain_server_account_paths_or_hooks_are_refused(self):
        cases=(
            (b'api.fcztcx.com =',b'other.fcztcx.com ='),
            (b'acme-v02.api.letsencrypt.org',b'acme-staging-v02.api.letsencrypt.org'),
            (('account = '+ACCOUNT).encode(),b'account ='),
            (b'cert.pem',b'fullchain.pem'),
            (b'archive/ido-production-api',b'archive/other'),
            (b'key_type = rsa',b'key_type = rsa\npre_hook = unsafe'),
            (b'key_type = rsa',b'key_type = rsa\npost_hook = unsafe'),
            (b'key_type = rsa',b'key_type = rsa\ndeploy_hook = unsafe'),
            (b'webroot_path = /var/lib/letsencrypt/ido-production-api,',b'webroot_path = /var/lib/letsencrypt/ido-production-api, /other'),
            (b'[[webroot_map]]',b'[[webroot_map]]\nother.fcztcx.com = /other'))
        for old,new in cases:
            with self.subTest(change=new),self.assertRaises(RuntimeError):
                self.mod.validate_renewal(self.raw.replace(old,new),None)

    def test_nonzero_or_failure_hook_marker_is_refused(self):
        before,after=self.parsed_pair()
        for code,output in ((1,'IDO_API_CERT_HOOK_RELOADED'),(0,'IDO_API_CERT_HOOK_RELOADED IDO_API_CERT_HOOK_RELOAD_FAILED'),
                            (0,'IDO_API_CERT_HOOK_RELOADED IDO_API_CERT_HOOK_NGINX_TEST_FAILED')):
            with self.subTest(code=code,output=output),self.assertRaises(RuntimeError):
                self.mod.validate_completion(before,after,{}, {},output,code)

    def test_other_lineage_setting_change_is_refused(self):
        before,after=self.parsed_pair()
        after['renewalparams']['account']='b'*32
        with self.assertRaisesRegex(RuntimeError,'UNEXPECTED_RENEWAL_CONFIGURATION_CHANGE'):
            self.mod.validate_completion(before,after,{}, {},'IDO_API_CERT_HOOK_RELOADED',0)

    def test_main_success_preserves_old_renewal_bytes(self):
        self.invoke()
        self.assertEqual(len(self.external_calls),1)
        self.assertEqual(self.repeat.call_count,2)
        self.assertTrue(json.loads((OP/'complete.json').read_text())['oldRenewalConfigurationsUnchanged'])
        self.assertEqual((OP/'renewal-before.conf').read_bytes(),self.raw)
        for path,raw in self.old.items(): self.assertEqual(path.read_bytes(),raw)

    def test_exit_zero_without_hook_success_marker_fails(self):
        self.fault='marker'
        with self.assertRaisesRegex(RuntimeError,'RENEWAL_HOOK_SUCCESS_NOT_OBSERVED'): self.invoke()
        self.assertFalse((OP/'complete.json').exists())
        self.assertEqual(json.loads((OP/'failure.json').read_text())['code'],'RENEWAL_HOOK_SUCCESS_NOT_OBSERVED')

    def test_production_certificate_change_fails(self):
        self.fault='certificate'
        with self.assertRaisesRegex(RuntimeError,'PRODUCTION_CERTIFICATE_CHANGED'): self.invoke()
        self.assertFalse((OP/'complete.json').exists())

    def test_old_renewal_mutation_fails(self):
        self.fault='old-renewal'
        with self.assertRaisesRegex(RuntimeError,'OLD_CERTIFICATE_RENEWAL_CONFIGURATION_CHANGED'): self.invoke()
        self.assertFalse((OP/'complete.json').exists())


if __name__=='__main__':
    isolated()
    suite=unittest.defaultTestLoader.loadTestsFromTestCase(ConfigureRenewalTests)
    cases=[case.id() for case in suite]
    result=unittest.TextTestRunner(verbosity=2).run(suite)
    print('IDO_RENEWAL_TEST_RESULT='+json.dumps({'status':'passed' if result.wasSuccessful() else 'failed',
        'testsRun':result.testsRun,'skipped':len(result.skipped),'cases':cases,
        'certbotVersion':importlib.metadata.version('certbot'),'configobjVersion':importlib.metadata.version('configobj'),
        'pythonVersion':sys.version,'realCertbotParser':True,'realConfigObjParser':True,
        'externalCertbotExecution':'mocked','acmeCalls':0,'certificatesIssued':0,'nginxReloads':0,'systemdCalls':0}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
