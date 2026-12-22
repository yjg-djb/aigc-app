"""Real Nginx HTTPS activation on the already verified HTTP bootstrap fixture."""
import hashlib, importlib.util, json, os, shutil, socket, ssl, subprocess, sys, time, unittest
from pathlib import Path
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('http_fixture_helpers', HERE/'test_install_http.py')
http = importlib.util.module_from_spec(spec); spec.loader.exec_module(http)

def isolated():
    http.isolated()
    if os.environ.get('IDO_HTTPS_INSTALL_ISOLATED') != '1':
        raise RuntimeError('DEDICATED_HTTPS_FIXTURE_REQUIRED')

def load_https():
    spec = importlib.util.spec_from_file_location('https_installer_tested', HERE/'install-https.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module

class InstallHttpsTests(http.InstallHttpTests):
    def setUp(self):
        isolated()
        for p in Path('/etc/letsencrypt').iterdir():
            if p.is_dir() and not p.is_symlink(): shutil.rmtree(p)
            else: p.unlink()
        op = Path('/var/lib/ido-api-https-20261111-v1')
        if op.exists(): shutil.rmtree(op)
        super().setUp()
        # Rebuild the pre-existing fixture configuration before creating its HTTP receipt.
        self.stop_nginx(); self.nginx = None
        self.legacy.rename('/etc/nginx/sites-enabled/default')
        self.legacy = Path('/etc/nginx/sites-enabled/default')
        self.main.write_text(self.main.read_text().replace(
            'include /etc/nginx/conf.d/*.conf;', 'include /etc/nginx/conf.d/*.conf; include /etc/nginx/sites-enabled/*;'))
        self.legacy.write_text(self.legacy.read_text() +
            'server { listen 127.0.0.1:18443 ssl; server_name staging.fcztcx.com;\n'
            'ssl_certificate /tmp/fixture-cert.pem; ssl_certificate_key /tmp/fixture-key.pem;\n'
            'location = /mobile-candidate/app-api/api/health/ready { default_type application/json; return 200 \'{"ready":true}\'; }\n'
            'location / { default_type application/json; return 401 \'{"error":"AUTH_REQUIRED"}\'; } }\n')
        ca = Path('/etc/nginx/ido-mobile-candidate')
        ca.mkdir(mode=0o755)
        (ca/'authority.pem').write_bytes(Path('/tmp/fixture-cert.pem').read_bytes())
        (ca/'authority.pem').chmod(0o644)
        self.main.chmod(0o644); self.legacy.chmod(0o644)
        http.run('/usr/sbin/nginx','-t').check_returncode()
        self.nginx = subprocess.Popen(['/usr/sbin/nginx','-g','daemon off;'], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.wait_for('127.0.0.1','/',200)
        self.bootstrap = self.mod
        self.bootstrap.install()
        self.http_config = Path('/etc/nginx/conf.d/ido-production-api.conf')
        self.boot_op = Path('/var/lib/ido-api-http-bootstrap-20261111-v1')
        self.make_api_certificate('api.fcztcx.com')
        os.environ['IDO_KEYCLOAK_REVOKE_UPSTREAM'] = '10.254.254.99:18080'
        self.https = load_https()
        self.mod = self.https.b
        self.real_command = self.mod.command
        self.mod.command = self.command
        self.calls = []; self.reload_count = 0; self.fault = None
        self.old = http.snapshot((self.main, self.legacy))
        self.preserved_paths = [self.main,self.legacy,self.http_config] + [p for p in self.boot_op.iterdir() if p.is_file()]
        self.preserved = http.snapshot(self.preserved_paths)
        self.default_before = self.default_tls()

    def make_api_certificate(self, name):
        archive = Path('/etc/letsencrypt/archive/ido-production-api')
        live = Path('/etc/letsencrypt/live/ido-production-api')
        archive.mkdir(parents=True, exist_ok=True, mode=0o700)
        live.mkdir(parents=True, exist_ok=True, mode=0o700)
        http.run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','7',
            '-subj','/CN='+name,'-addext','subjectAltName=DNS:'+name,
            '-keyout',str(archive/'privkey1.pem'),'-out',str(archive/'fullchain1.pem')).check_returncode()
        (archive/'privkey1.pem').chmod(0o600); (archive/'fullchain1.pem').chmod(0o644)
        for stem in ('fullchain','privkey'):
            p = live/(stem+'.pem')
            if p.is_symlink(): p.unlink()
            p.symlink_to('../../archive/ido-production-api/'+stem+'1.pem')
        trusted = Path('/tmp/https-fixture-trust.pem')
        trusted.write_bytes(Path('/tmp/fixture-cert.pem').read_bytes()+(archive/'fullchain1.pem').read_bytes())
        os.environ['SSL_CERT_FILE'] = str(trusted)

    def default_tls(self):
        context = ssl.create_default_context()
        context.check_hostname = False
        with socket.create_connection(('127.0.0.1',443), timeout=3) as raw:
            with context.wrap_socket(raw, server_hostname='unmatched.invalid') as tls:
                fingerprint = hashlib.sha256(tls.getpeercert(binary_form=True)).hexdigest()
                tls.sendall(b'GET / HTTP/1.1\r\nHost: unmatched.invalid\r\nConnection: close\r\n\r\n')
                data = b''
                while True:
                    chunk = tls.recv(16384)
                    if not chunk: break
                    data += chunk
        head, _, body = data.partition(b'\r\n\r\n')
        return fingerprint, head.split(b'\r\n',1)[0], body

    def command(self, argv, timeout=20):
        self.calls.append(list(argv))
        if argv == [self.mod.SYSTEMCTL,'is-active','nginx']:
            os.kill(int(Path('/tmp/ido-http-fixture.pid').read_text()),0)
            return subprocess.CompletedProcess(argv,0,b'active\n',b'')
        if argv == [self.mod.SYSTEMCTL,'reload','nginx']:
            self.reload_count += 1
            result = self.real_command([self.mod.NGINX,'-s','reload'],timeout)
            if self.fault == 'reload-unknown':
                time.sleep(.2)
                raise subprocess.TimeoutExpired(argv,timeout)
            return result
        if argv == [self.mod.NGINX,'-t'] and self.fault == 'nginx-test':
            self.real_command(argv,timeout).check_returncode()
            return subprocess.CompletedProcess(argv,1,b'',b'explicit fixture test refusal\n')
        return self.real_command(argv,timeout)

    def old_unchanged(self):
        self.assertEqual(http.snapshot(self.preserved_paths),self.preserved)
        self.assertEqual(self.default_tls(),self.default_before)
        self.assertEqual(self.mod.http_probe('api.fcztcx.com','/api/health',80,False)['status'],426)
        self.assertEqual(self.mod.http_probe('fcztcx.com','/',443,True)['status'],200)
        self.assertEqual(self.mod.http_probe('staging.fcztcx.com','/mobile-candidate/app-api/api/health/ready',443,True)['status'],200)

    def test_missing_or_invalid_revoke_upstream_stops_before_changes(self):
        name = self.https.renderer.REVOKE_UPSTREAM_ENV
        del os.environ[name]
        with self.assertRaisesRegex(self.https.Refused, '^ENTRY_REVOKE_UPSTREAM_REQUIRED$'):
            self.https.install()
        os.environ[name] = '10.1.2.3:80; return 200;'
        with self.assertRaisesRegex(self.https.Refused, '^ENTRY_REVOKE_UPSTREAM_INVALID$'):
            self.https.install()
        self.assertFalse(self.https.OP.exists())
        self.assertFalse(self.https.CONFIG.exists())
        self.assertFalse(self.https.HOOK.parent.exists())
        self.assertEqual(self.reload_count, 0)

    def test_activate_https_preserves_http_and_original_default_tls(self):
        receipt = self.https.install()
        self.assertEqual(receipt['status'],'https-entry-installed')
        self.assertTrue(receipt['httpsEnabled'])
        self.assertFalse(receipt['businessAccepted']); self.assertFalse(receipt['renewalConfigured'])
        self.assertEqual(self.reload_count,1)
        self.assertEqual(self.mod.http_probe('api.fcztcx.com','/api/health/ready',443,True)['status'],200)
        self.old_unchanged()

    def test_repeat_is_readonly_without_reloading(self):
        self.https.install()
        paths = self.preserved_paths + [self.https.CONFIG,self.https.HOOK] + [p for p in self.https.OP.iterdir() if p.is_file()]
        before = http.snapshot(paths)
        receipt = self.https.install()
        self.assertEqual(receipt['status'],'https-entry-already-verified')
        self.assertEqual(self.reload_count,1)
        self.assertEqual(http.snapshot(paths),before)
        self.old_unchanged()

    def test_occupied_https_destination_is_not_overwritten(self):
        self.https.CONFIG.write_text('# unrelated existing path\n')
        before = self.https.CONFIG.read_bytes()
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertEqual(self.https.CONFIG.read_bytes(),before)
        self.assertEqual(self.reload_count,0)

    def test_missing_http_success_receipt_is_refused(self):
        (self.boot_op/'complete.json').unlink()
        with self.assertRaises(FileNotFoundError): self.https.install()
        self.assertFalse(self.https.CONFIG.exists()); self.assertEqual(self.reload_count,0)

    def test_wrong_api_san_is_refused_before_install(self):
        self.make_api_certificate('wrong.invalid')
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertFalse(self.https.CONFIG.exists()); self.assertEqual(self.reload_count,0)

    def test_mismatched_api_private_key_is_refused(self):
        p = Path('/etc/letsencrypt/archive/ido-production-api/privkey1.pem')
        p.write_bytes(Path('/tmp/fixture-key.pem').read_bytes()); p.chmod(0o600)
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertFalse(self.https.CONFIG.exists()); self.assertEqual(self.reload_count,0)

    def test_wrong_upstream_ca_is_refused(self):
        Path('/etc/nginx/ido-mobile-candidate/authority.pem').write_bytes(
            Path('/etc/letsencrypt/archive/ido-production-api/fullchain1.pem').read_bytes())
        with self.assertRaises(ssl.SSLCertVerificationError): self.https.install()
        self.assertFalse(self.https.CONFIG.exists()); self.assertEqual(self.reload_count,0)

    def test_nginx_t_failure_removes_only_new_config_without_reload(self):
        self.fault = 'nginx-test'
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertFalse(self.https.CONFIG.exists()); self.assertEqual(self.reload_count,0)
        self.assertTrue((self.https.OP/'failure.json').is_file())
        self.old_unchanged()

    def test_reload_unknown_keeps_new_config_and_refuses_retry(self):
        self.fault = 'reload-unknown'
        with self.assertRaises(subprocess.TimeoutExpired): self.https.install()
        self.assertTrue(self.https.CONFIG.is_file()); self.assertEqual(self.reload_count,1)
        failure = self.https.OP/'failure.json'
        before = http.snapshot((self.https.CONFIG,failure))
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertEqual(http.snapshot((self.https.CONFIG,failure)),before)
        self.assertEqual(self.reload_count,1)

    def test_post_reload_health_failure_keeps_scene_and_refuses_retry(self):
        original = self.https.probe
        def unavailable(host,path,*args,**kwargs):
            value = original(host,path,*args,**kwargs)
            if self.reload_count and host == 'api.fcztcx.com' and path == '/api/health/ready':
                value = dict(value,status=503)
            return value
        self.https.probe = unavailable
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertTrue(self.https.CONFIG.is_file()); self.assertEqual(self.reload_count,1)
        self.assertTrue((self.https.OP/'failure.json').is_file())
        with self.assertRaises(self.https.Refused): self.https.install()
        self.assertEqual(self.reload_count,1)

    def test_singlefile_embedded_source_installs_and_repeats(self):
        spec = importlib.util.spec_from_file_location('https_package_builder',HERE/'package-https.py')
        builder = importlib.util.module_from_spec(spec); spec.loader.exec_module(builder)
        source = builder.standalone('isolated-rehearsal-not-published')
        self.assertNotIn(os.environ['IDO_KEYCLOAK_REVOKE_UPSTREAM'].encode(), source)
        folder = Path('/tmp/https-standalone')
        folder.mkdir(exist_ok=True)
        path = folder/'run.py'
        path.write_bytes(source)
        self.assertEqual(list(folder.iterdir()),[path])
        spec = importlib.util.spec_from_file_location('https_singlefile',path)
        self.https = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.https)
        self.mod = self.https.b
        self.real_command = self.mod.command
        self.mod.command = self.command
        os.environ['IDO_KEYCLOAK_REVOKE_UPSTREAM'] = '192.168.42.99:18081'
        self.assertEqual(self.https.install()['status'],'https-entry-installed')
        self.assertIn('proxy_pass http://192.168.42.99:18081;', self.https.CONFIG.read_text())
        self.assertEqual(self.https.install()['status'],'https-entry-already-verified')
        self.assertEqual(self.reload_count,1)
        self.old_unchanged()

    def test_main_inline_tls_after_include_is_refused(self):
        # A real loadable source whose nginx -T file order is not effective directive order.
        content = self.main.read_text()
        extra = ('server { listen 443 ssl; server_name inline.invalid; '
                 'ssl_certificate /tmp/fixture-cert.pem; ssl_certificate_key /tmp/fixture-key.pem; '
                 'return 200 "inline-site"; }')
        end = content.rfind('}')
        self.main.write_text(content[:end]+extra+content[end:])
        http.run('/usr/sbin/nginx','-t').check_returncode()
        with self.assertRaisesRegex(self.https.Refused,'LEGACY_TLS_LOAD_ORDER_UNSUPPORTED'):
            self.https.install()
        self.assertFalse(self.https.CONFIG.exists())
        self.assertFalse(self.https.HOOK.parent.exists())
        self.assertEqual(self.reload_count,0)

    def test_first_hook_atomic_write_failure_cleans_new_directory(self):
        # Let the real atomic_new reach its actual POSIX file-open path; inject that one failure.
        original = self.mod.os.open
        def fail_hook_temporary(path,flags,*args,**kwargs):
            p = Path(path)
            if p.parent == self.https.HOOK.parent and p.name.startswith('.ido-new-'):
                raise OSError('explicit fixture write failure')
            return original(path,flags,*args,**kwargs)
        from unittest.mock import patch
        with patch.object(self.mod.os,'open',side_effect=fail_hook_temporary):
            with self.assertRaisesRegex(OSError,'explicit fixture write failure'):
                self.https.install()
        self.assertFalse(self.https.CONFIG.exists())
        self.assertFalse(self.https.HOOK.parent.exists())
        self.assertEqual(self.reload_count,0)
        failure = json.loads((self.https.OP/'failure.json').read_text())
        self.assertIsNone(failure['cleanupError'])
        self.old_unchanged()

if __name__ == '__main__':
    isolated()
    names = sorted(name for name in InstallHttpsTests.__dict__ if name.startswith('test_'))
    suite = unittest.TestSuite(InstallHttpsTests(name) for name in names)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print('IDO_HTTPS_TEST_RESULT='+json.dumps({'status':'passed' if result.wasSuccessful() else 'failed',
        'passed':result.wasSuccessful(),'testsRun':result.testsRun,'skipped':len(result.skipped),'cases':names,
        'nginxVersion':http.run('/usr/sbin/nginx','-v').stderr.decode().strip(),
        'pythonVersion':sys.version,'opensslVersion':ssl.OPENSSL_VERSION,
        'realPosixFiles':True,'realNginxConfigTests':True,'realHttpTls':True,
        'syntheticCertificates':True,'realPublicCertificateIssued':False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
