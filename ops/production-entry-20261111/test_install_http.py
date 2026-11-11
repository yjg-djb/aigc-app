"""Real POSIX and Nginx checks; only systemd is adapted to the fixture master."""
import hashlib, importlib.util, json, os, shutil, signal, socket, ssl, subprocess, sys, time, unittest
from pathlib import Path
from unittest.mock import patch
HERE = Path(__file__).resolve().parent

def isolated():
    if os.name != 'posix' or os.geteuid() != 0 or not Path('/.dockerenv').is_file() or os.environ.get('IDO_HTTP_INSTALL_ISOLATED') != '1':
        raise RuntimeError('DEDICATED_ISOLATED_CONTAINER_REQUIRED')

def run(*argv):
    return subprocess.run(argv, capture_output=True, timeout=15)

def snapshot(paths):
    result = {}
    for p in paths:
        st = p.lstat()
        result[str(p)] = (hashlib.sha256(p.read_bytes()).hexdigest(), st.st_mode, st.st_uid, st.st_gid, st.st_ino, st.st_mtime_ns)
    return result

class InstallHttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        isolated()
        run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
            '-subj', '/CN=fcztcx.com', '-addext',
            'subjectAltName=DNS:fcztcx.com,DNS:www.fcztcx.com,DNS:staging.fcztcx.com',
            '-keyout', '/tmp/fixture-key.pem', '-out', '/tmp/fixture-cert.pem').check_returncode()
        os.environ['SSL_CERT_FILE'] = '/tmp/fixture-cert.pem'

    def setUp(self):
        isolated()
        self.nginx = None
        self.addCleanup(self.stop_nginx)
        for p in Path('/etc/nginx').iterdir():
            if p.is_dir() and not p.is_symlink(): shutil.rmtree(p)
            else: p.unlink()
        for p in (Path('/var/lib/letsencrypt'), Path('/var/lib/ido-api-http-bootstrap-20261111-v1')):
            if p.is_symlink() or p.is_file(): p.unlink()
            elif p.exists(): shutil.rmtree(p)
        Path('/etc/nginx/conf.d').mkdir(mode=0o755)
        Path('/etc/nginx/sites-enabled').mkdir(mode=0o755)
        Path('/var/lib/letsencrypt').mkdir(mode=0o755)
        self.main = Path('/etc/nginx/nginx.conf')
        self.legacy = Path('/etc/nginx/conf.d/legacy.conf')
        self.main.write_text('user root;\nworker_processes 1;\npid /tmp/ido-http-fixture.pid;\n'
            'error_log /var/log/nginx/fixture-error.log warn;\nevents { worker_connections 64; }\n'
            'http { access_log off; include /etc/nginx/conf.d/*.conf; }\n')
        certs = 'ssl_certificate /tmp/fixture-cert.pem; ssl_certificate_key /tmp/fixture-key.pem;'
        self.legacy.write_text(
            'server { listen 80 default_server; server_name _; return 200 "original-default"; }\n'
            'server { listen 80; server_name fcztcx.com www.fcztcx.com; return 301 https://$host$request_uri; }\n'
            'server { listen 80; server_name staging.fcztcx.com; return 301 https://staging.fcztcx.com$request_uri; }\n'
            'server { listen 443 ssl; server_name fcztcx.com www.fcztcx.com; ' + certs +
            'default_type text/html; return 200 "existing-website"; }\n'
            'server { listen 443 ssl; server_name staging.fcztcx.com; ' + certs +
            'location = /mobile-candidate/app-api/api/health/ready { default_type application/json; return 200 \'{"ready":true}\'; }'
            'location / { return 404; } }\n')
        self.main.chmod(0o644); self.legacy.chmod(0o644)
        spec = importlib.util.spec_from_file_location('install_http_tested', HERE/'install-http.py')
        self.mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.mod)
        self.real_command = self.mod.command
        self.real_probe = self.mod.http_probe
        self.probes = []
        def observed_probe(*args, **kwargs):
            value = self.real_probe(*args, **kwargs)
            self.probes.append((args[0], args[1], value['status'], value['body'][:100].decode(errors='replace'), kwargs.get('method', args[4] if len(args) > 4 else 'GET')))
            return value
        self.mod.http_probe = observed_probe
        self.mod.command = self.command
        self.calls = []; self.reload_count = 0; self.fault = None
        mock = patch.object(self.mod.socket, 'gethostname', return_value=self.mod.HOST)
        mock.start(); self.addCleanup(mock.stop)
        run('/usr/sbin/nginx', '-t').check_returncode()
        self.nginx = subprocess.Popen(['/usr/sbin/nginx', '-g', 'daemon off;'], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.wait_for('127.0.0.1', '/', 200)
        self.old = snapshot((self.main, self.legacy))

    def stop_nginx(self):
        if self.nginx is None:
            return
        if self.nginx.poll() is None:
            self.nginx.send_signal(signal.SIGQUIT)
        stdout, stderr = self.nginx.communicate(timeout=8)
        if hasattr(self, 'probes'):
            print('FIXTURE_PROBES ' + self.id() + ' ' + json.dumps(self.probes[-20:]))
        if self.nginx.returncode not in (0,):
            raise RuntimeError('FIXTURE_NGINX_EXIT: ' + stderr.decode(errors='replace')[-2000:])

    def wait_for(self, host, path, expected):
        for _ in range(100):
            try:
                reply = self.mod.http_probe(host, path, 80, False)
                if reply['status'] == expected: return reply
            except OSError: pass
            time.sleep(.02)
        self.fail('Real Nginx did not reach expected response')

    def command(self, argv, timeout=20):
        self.calls.append(list(argv))
        if argv == [self.mod.SYSTEMCTL, 'is-active', 'nginx']:
            os.kill(int(Path('/tmp/ido-http-fixture.pid').read_text()), 0)
            return subprocess.CompletedProcess(argv, 0, b'active\n', b'')
        if argv == [self.mod.SYSTEMCTL, 'reload', 'nginx']:
            self.reload_count += 1
            result = self.real_command([self.mod.NGINX, '-s', 'reload'], timeout)
            if self.fault == 'reload-unknown':
                self.wait_for('api.fcztcx.com', '/api/health', 426)
                raise subprocess.TimeoutExpired(argv, timeout)
            return result
        if argv == [self.mod.NGINX, '-t'] and self.fault == 'nginx-test':
            # Real syntax test executes; nonzero outcome is then explicitly injected.
            self.real_command(argv, timeout).check_returncode()
            return subprocess.CompletedProcess(argv, 1, b'', b'explicit fixture failure\n')
        return self.real_command(argv, timeout)

    def old_untouched(self):
        self.assertEqual(snapshot((self.main, self.legacy)), self.old)
        self.assertEqual(self.mod.http_probe('127.0.0.1', '/', 80, False)['body'], b'original-default')
        self.assertEqual(self.mod.http_probe('fcztcx.com', '/', 443, True)['body'], b'existing-website')
        self.assertEqual(self.mod.http_probe('staging.fcztcx.com', '/mobile-candidate/app-api/api/health/ready', 443, True)['status'], 200)

    def refused(self, code):
        with self.assertRaisesRegex(self.mod.Refused, code): self.mod.install()
        self.assertEqual(self.reload_count, 0)
        self.assertFalse(self.mod.WEBROOT.exists())

    def test_install_preserves_website_staging_default_and_old_files(self):
        r = self.mod.install()
        self.assertEqual(r['status'], 'http-bootstrap-installed')
        self.assertEqual(self.reload_count, 1)
        self.assertEqual(sum(probe[4] == 'POST' for probe in self.probes), 1, 'readiness retries must use GET only')
        self.assertTrue(r['httpOnly'])
        for key in ('httpsEnabled','certificateIssued','apiEnabled'): self.assertFalse(r[key])
        self.old_untouched()
        self.assertEqual(list((self.mod.WEBROOT/'.well-known/acme-challenge').iterdir()), [])
        self.assertEqual(self.mod.CONFIG.stat().st_mode & 0o777, 0o444)
        self.assertTrue((self.mod.OP/'complete.json').is_file())
        self.assertFalse((self.mod.OP/'failure.json').exists())

    def test_embedded_standalone_install_and_readonly_repeat(self):
        source = (HERE/'install-http.py').read_text()
        assignment = 'HTTP_TEMPLATE = None  # Package builder embeds committed http-entry.conf.in bytes here.'
        self.assertEqual(source.count(assignment), 1)
        source = source.replace(assignment, 'HTTP_TEMPLATE = ' + repr((HERE/'http-entry.conf.in').read_bytes()))
        directory = Path('/tmp/embedded-installer')
        directory.mkdir(exist_ok=True)
        target = directory/'run.py'
        target.write_text(source)
        self.assertFalse(target.with_name('http-entry.conf.in').exists())
        spec = importlib.util.spec_from_file_location('embedded_install_http_tested', target)
        embedded = importlib.util.module_from_spec(spec); spec.loader.exec_module(embedded)
        self.mod = embedded
        self.real_command = embedded.command
        self.mod.command = self.command
        self.assertEqual(self.mod.install()['status'], 'http-bootstrap-installed')
        before = snapshot((self.mod.CONFIG, self.mod.OP/'complete.json'))
        self.assertEqual(self.mod.install()['status'], 'http-bootstrap-already-verified')
        self.assertEqual(snapshot((self.mod.CONFIG, self.mod.OP/'complete.json')), before)
        self.assertEqual(self.reload_count, 1)
        self.old_untouched()

    def test_success_repeat_is_readonly_and_does_not_reload(self):
        self.mod.install()
        paths = [p for p in self.mod.OP.iterdir() if p.is_file()] + [self.mod.CONFIG,self.main,self.legacy]
        before = snapshot(paths)
        r = self.mod.install()
        self.assertEqual(r['status'], 'http-bootstrap-already-verified')
        self.assertTrue(r['readonly']); self.assertEqual(r['reloads'], 0)
        self.assertEqual(self.reload_count, 1)
        self.assertEqual(snapshot(paths), before)
        self.old_untouched()

    def test_wrong_host_default_200_never_receives_challenge(self):
        self.mod.install()
        token = 'Fixture_Only_Public_Challenge_01234567890123456'
        value = b'fixture-domain-bound-value'
        p = self.mod.WEBROOT/'.well-known/acme-challenge'/token
        p.write_bytes(value); p.chmod(0o644)
        uri = '/.well-known/acme-challenge/' + token
        self.assertEqual(self.mod.http_probe('api.fcztcx.com',uri,80,False)['body'], value)
        wrong = self.mod.http_probe('unmatched.invalid',uri,80,False)
        self.assertEqual(wrong['status'], 200); self.assertNotIn(value, wrong['body'])
        p.unlink()

    def test_wrong_include_is_refused(self):
        Path('/etc/nginx/sites-enabled/legacy.conf').write_bytes(self.legacy.read_bytes()); self.legacy.unlink()
        self.main.write_text(self.main.read_text().replace('/etc/nginx/conf.d/*.conf','/etc/nginx/sites-enabled/*'))
        self.refused('HTTP_INCLUDE_NOT_UNIQUE')
        self.assertFalse(self.mod.CONFIG.exists())

    def test_include_in_server_context_is_refused(self):
        self.main.write_text(self.main.read_text().replace('include /etc/nginx/conf.d/*.conf;',
            'include /etc/nginx/sites-enabled/*; server { listen 8088; include /etc/nginx/conf.d/*.conf; }'))
        Path('/etc/nginx/sites-enabled/legacy.conf').write_bytes(self.legacy.read_bytes()); self.legacy.unlink()
        self.refused('ENTRY_INCLUDE_SCOPE_INVALID')

    def test_existing_config_is_never_overwritten(self):
        self.mod.CONFIG.write_text('# existing unrelated file\n')
        before = self.mod.CONFIG.read_bytes()
        self.refused('NEW_ENTRY_PATH_EXISTS')
        self.assertEqual(self.mod.CONFIG.read_bytes(), before)
        self.old_untouched()

    def test_existing_api_host_is_refused(self):
        self.legacy.write_text(self.legacy.read_text()+'\nserver { listen 80; server_name api.fcztcx.com; return 200 "occupied"; }\n')
        self.refused('ENTRY_HOST_CONFLICT')

    def test_existing_wildcard_host_is_refused(self):
        self.legacy.write_text(self.legacy.read_text()+'\nserver { listen 80; server_name *.fcztcx.com; return 200 "wildcard"; }\n')
        self.refused('ENTRY_HOST_CONFLICT')

    def test_no_explicit_default_is_refused(self):
        self.legacy.write_text(self.legacy.read_text().replace('80 default_server','80'))
        self.refused('EXISTING_HTTP_DEFAULT_REQUIRED')

    def test_webroot_symlink_is_not_followed(self):
        self.mod.WEBROOT.symlink_to('/tmp', target_is_directory=True)
        with self.assertRaisesRegex(self.mod.Refused,'NEW_ENTRY_PATH_EXISTS'): self.mod.install()
        self.assertTrue(self.mod.WEBROOT.is_symlink()); self.assertEqual(self.reload_count,0)

    def test_nginx_t_failure_never_reloads_and_retry_is_refused(self):
        self.fault = 'nginx-test'
        with self.assertRaises(self.mod.Refused): self.mod.install()
        self.assertEqual(self.reload_count,0); self.assertFalse(self.mod.CONFIG.exists())
        failure = json.loads((self.mod.OP/'failure.json').read_text())
        self.assertFalse(failure['reloadIssued']); self.assertFalse(failure['automaticRetry'])
        self.old_untouched()
        with self.assertRaisesRegex(self.mod.Refused,'PRIOR_FAILURE_REQUIRES_REVIEW'): self.mod.install()
        self.assertEqual(self.reload_count,0)

    def test_reload_unknown_keeps_config_and_never_retries(self):
        self.fault = 'reload-unknown'
        with self.assertRaises(subprocess.TimeoutExpired): self.mod.install()
        self.assertEqual(self.reload_count,1)
        failure = json.loads((self.mod.OP/'failure.json').read_text())
        self.assertEqual(failure['effectiveState'],'unknown-requires-review')
        self.assertTrue(self.mod.CONFIG.is_file())
        paths = (self.mod.CONFIG,self.mod.OP/'failure.json')
        before = snapshot(paths)
        with self.assertRaisesRegex(self.mod.Refused,'PRIOR_FAILURE_REQUIRES_REVIEW'): self.mod.install()
        self.assertEqual(snapshot(paths),before); self.assertEqual(self.reload_count,1)
        self.old_untouched()

    def test_failed_postcheck_keeps_config_and_never_retries(self):
        original = self.mod.verify_challenge
        def fault(*args):
            original(*args)
            raise self.mod.Refused('EXPLICIT_POSTCHECK_TEST_FAULT')
        self.mod.verify_challenge = fault
        with self.assertRaisesRegex(self.mod.Refused,'EXPLICIT_POSTCHECK_TEST_FAULT'): self.mod.install()
        failure = json.loads((self.mod.OP/'failure.json').read_text())
        self.assertTrue(failure['reloadIssued']); self.assertTrue(self.mod.CONFIG.is_file())
        self.assertFalse((self.mod.OP/'complete.json').exists())
        with self.assertRaisesRegex(self.mod.Refused,'PRIOR_FAILURE_REQUIRES_REVIEW'): self.mod.install()
        self.assertEqual(self.reload_count,1); self.old_untouched()

    def test_persistent_readiness_failure_stops_without_second_reload(self):
        original = self.mod.verify_challenge
        attempts = []
        def persistent(*args):
            attempts.append(1)
            original(*args)
            raise self.mod.Refused('CHALLENGE_READBACK_FAILED')
        self.mod.verify_challenge = persistent
        with self.assertRaisesRegex(self.mod.Refused, 'ENTRY_STABLE_READINESS_FAILED'):
            self.mod.install()
        self.assertGreater(len(attempts), 1)
        self.assertLessEqual(len(attempts), 30)
        self.assertEqual(self.reload_count, 1)
        self.assertTrue(self.mod.CONFIG.is_file())
        self.assertFalse((self.mod.OP/'complete.json').exists())
        failure = json.loads((self.mod.OP/'failure.json').read_text())
        self.assertEqual(failure['effectiveState'], 'unknown-requires-review')
        with self.assertRaisesRegex(self.mod.Refused, 'PRIOR_FAILURE_REQUIRES_REVIEW'):
            self.mod.install()
        self.assertEqual(self.reload_count, 1)

    def test_wrong_host_exposure_fault_is_not_retried(self):
        original = self.mod.verify_challenge
        leaks = []
        def exposure(*args):
            self.assertEqual(leaks, [], 'must never retry after a domain exposure failure')
            original(*args)
            leaks.append(1)
            raise self.mod.Refused('CHALLENGE_WRONG_HOST_EXPOSED')
        self.mod.verify_challenge = exposure
        with self.assertRaisesRegex(self.mod.Refused, '^CHALLENGE_WRONG_HOST_EXPOSED$'):
            self.mod.install()
        self.assertEqual(leaks, [1])
        self.assertEqual(self.reload_count, 1)
        self.assertFalse((self.mod.OP/'complete.json').exists())
        failure = json.loads((self.mod.OP/'failure.json').read_text())
        self.assertEqual(failure['code'], 'CHALLENGE_WRONG_HOST_EXPOSED')

    def test_busy_flock_does_not_change_first_operation_state(self):
        import fcntl
        self.mod.OP.mkdir(mode=0o700)
        lock = self.mod.OP/'lock'; lock.write_bytes(b''); lock.chmod(0o600)
        progress = self.mod.OP/'progress.jsonl'
        progress.write_bytes(b'{"phase":"owned-by-first-execution"}\n'); progress.chmod(0o600)
        before = snapshot((lock, progress))
        with lock.open('rb') as first:
            fcntl.flock(first.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            with self.assertRaisesRegex(self.mod.Refused, '^OPERATION_BUSY$'):
                self.mod.install()
            self.assertEqual(snapshot((lock, progress)), before)
            self.assertFalse((self.mod.OP/'failure.json').exists())
            self.assertFalse((self.mod.OP/'complete.json').exists())
            self.assertFalse(self.mod.CONFIG.exists())
            self.assertFalse(self.mod.WEBROOT.exists())
            self.assertEqual(self.reload_count, 0)

    def test_pending_operation_is_not_retried(self):
        self.mod.OP.mkdir(mode=0o700)
        lock = self.mod.OP/'lock'; lock.write_bytes(b''); lock.chmod(0o600)
        with self.assertRaisesRegex(self.mod.Refused,'PRIOR_INCOMPLETE_REQUIRES_REVIEW'): self.mod.install()
        self.assertEqual(self.reload_count,0)
        self.assertFalse(self.mod.CONFIG.exists()); self.assertFalse(self.mod.WEBROOT.exists())

if __name__ == '__main__':
    isolated()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(InstallHttpTests)
    cases = [test.id() for test in suite]
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    print('IDO_HTTP_TEST_RESULT='+json.dumps({'status':'passed' if result.wasSuccessful() else 'failed',
        'passed':result.wasSuccessful(),'testsRun':result.testsRun,'skipped':len(result.skipped),'cases':cases,
        'nginxVersion':run('/usr/sbin/nginx','-v').stderr.decode().strip(),
        'pythonVersion':sys.version,'opensslVersion':ssl.OPENSSL_VERSION,
        'realPosixFiles':True,'realNginxConfigTests':True,'realHttpTls':True}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
