"""nginx-real-ip.py against stand-in nginx/systemctl binaries. Never run on the deployment host (root, replaces
/usr/sbin/nginx); requires a disposable container."""
import json
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONF = Path('/etc/nginx/sites-enabled/ido.conf')
# The live block as observed 2026-10-29 (nginx -T | grep), around the lines this change touches.
LIVE = '''server {
    listen 443 ssl;
    location ^~ /mobile-candidate/ {
        access_log /var/log/nginx/ido-mobile-candidate.access.log ido_candidate_safe;
        # Encoded aliases that normalize INTO this location are also rejected.
        if ($ido_candidate_canonical_path = 0) {
            return 400 '{"error":"CANDIDATE_PATH_REJECTED"}';
        }
        proxy_pass https://127.0.0.1:18443;
        proxy_http_version 1.1;
        proxy_set_header Host staging.fcztcx.com;
        proxy_set_header Connection close;
        proxy_set_header Upgrade "";
        proxy_pass_request_headers on;
        proxy_pass_request_body on;
    }
    location / { proxy_set_header Upgrade ""; }
}
'''
NGINX = '''#!/bin/sh
# Stand-in: -T dumps the files nginx would read; -t fails while /tmp/nginx-broken exists.
if [ "$1" = "-T" ]; then echo "# configuration file /etc/nginx/nginx.conf:"; echo "include /etc/nginx/sites-enabled/*;"; echo;
  echo "# configuration file /etc/nginx/sites-enabled/ido.conf:"; cat /etc/nginx/sites-enabled/ido.conf; echo; exit 0; fi
if [ "$1" = "-t" ]; then [ -e /tmp/nginx-broken ] && exit 1; exit 0; fi
exit 2
'''
SYSTEMCTL = '#!/bin/sh\necho "$@" >> /tmp/systemctl.log\n'


@unittest.skipUnless(sys.platform == 'linux' and os.geteuid() == 0 and Path('/.dockerenv').exists(), 'requires a disposable Linux container')
class NginxRealIpTests(unittest.TestCase):
    def setUp(self):
        for path, text in ((Path('/usr/sbin/nginx'), NGINX), (Path('/usr/bin/systemctl'), SYSTEMCTL)):
            path.write_text(text); path.chmod(0o755)
        CONF.parent.mkdir(parents=True, exist_ok=True); CONF.write_text(LIVE); CONF.chmod(0o644)
        for leftover in ('/tmp/nginx-broken', '/tmp/systemctl.log'): Path(leftover).unlink(missing_ok=True)
        shutil.rmtree('/var/backups/ido-nginx-real-ip', ignore_errors=True)

    def run_script(self):
        result = subprocess.run([sys.executable, '-I', '-B', str(HERE/'nginx-real-ip.py')], capture_output=True, text=True)
        return result.returncode, json.loads((result.stdout or result.stderr).strip().splitlines()[-1])

    def test_adds_the_line_once_in_the_candidate_location_only(self):
        code, report = self.run_script()
        self.assertEqual((code, report['status']), (0, 'nginx-real-ip-applied'))
        text = CONF.read_text()
        self.assertEqual(text.count('proxy_set_header X-Real-IP $remote_addr;'), 1)
        self.assertIn('        proxy_set_header Upgrade "";\n        proxy_set_header X-Real-IP $remote_addr;\n        proxy_pass_request_headers on;', text)
        self.assertEqual(text.replace('        proxy_set_header X-Real-IP $remote_addr;\n', ''), LIVE)  # Nothing else changed.
        self.assertEqual(Path('/tmp/systemctl.log').read_text().split(), ['reload', 'nginx'])
        backups = list(Path('/var/backups/ido-nginx-real-ip').iterdir())
        self.assertEqual([b.read_text() for b in backups], [LIVE]); self.assertEqual(oct(backups[0].stat().st_mode & 0o777), '0o400')
        self.assertEqual(self.run_script(), (0, {'status': 'nginx-real-ip-already-present', 'file': str(CONF)}))

    def test_a_failed_check_restores_the_original_and_never_reloads_it_broken(self):
        Path('/tmp/nginx-broken').write_text('x')
        code, report = self.run_script()
        self.assertEqual((code, report['status'], report['originalRestored']), (1, 'nginx-real-ip-restored', True))
        self.assertEqual(CONF.read_text(), LIVE)
        self.assertFalse(Path('/tmp/systemctl.log').exists())

    def test_refuses_an_unexpected_block(self):
        CONF.write_text(LIVE.replace('proxy_set_header Upgrade "";\n        proxy_pass_request_headers', 'proxy_pass_request_headers'))
        self.assertEqual(self.run_script(), (1, {'status': 'nginx-real-ip-refused', 'code': 'ANCHOR_NOT_UNIQUE'}))
        CONF.write_text(LIVE.replace('proxy_set_header Connection close;', 'proxy_set_header X-Real-IP $http_x_real_ip;'))
        self.assertEqual(self.run_script()[1]['code'], 'OTHER_X_REAL_IP_PRESENT')


if __name__ == '__main__':
    unittest.main(verbosity=2)
