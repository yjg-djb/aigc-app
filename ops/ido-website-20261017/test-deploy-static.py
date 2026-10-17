"""Offline Linux tests. Run only inside an isolated disposable container."""
import gzip
import ast
import base64
import importlib.util
import io
import json
import os
from pathlib import Path
import socket
import stat
import subprocess
import tarfile
import tempfile
import unittest
from unittest.mock import patch


def module(name, filename):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parent / filename)
    value = importlib.util.module_from_spec(spec); spec.loader.exec_module(value)
    return value


deploy = module('deploy', 'deploy-static.py')
pack = module('pack', 'package-static.py')
SITE = Path('/etc/nginx/sites-available/ido-staging')
ENABLED = Path('/etc/nginx/sites-enabled/ido-staging')
DOMAIN = 'staging.fcztcx.com'
ORIGINAL = ('''# Preserve these exact bytes: 中文
server {
    include /etc/nginx/candidate.server.conf;
    server_name staging.fcztcx.com;
    listen 443 ssl;
    location /auth/ { proxy_pass http://127.0.0.1:8081/auth/; }
    location / {
        proxy_pass http://127.0.0.1:3000;
    }
}
server { listen 80; server_name staging.fcztcx.com; return 301 https://$host$request_uri; }
''').encode()
MAPS = r'''map $request_uri $ido_candidate_raw_scope {
    default 0;
    "~^/mobile-candidate(?:/|%|\\\\|\\?|$)" 1;
}
map $request_uri $ido_candidate_canonical_path { default 0; "~^/mobile-candidate/" 1; }
map "$ido_candidate_raw_scope:$ido_candidate_canonical_path" $ido_candidate_reject { default 0; "1:0" 1; }
'''


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.work = Path(tempfile.mkdtemp(prefix='ido-proof-', dir='/proof'))
        self.dist = self.work / 'dist'; self.dist.mkdir()
        (self.dist / 'index.html').write_bytes(b'<!doctype html><link rel="stylesheet" href="/ido/site.css"><h1>IDO</h1>')
        (self.dist / 'site.css').write_bytes(b'body{color:#202020}')
        self.receipt = pack.package(self.dist, self.work / 'package')
        self.archive = self.work / 'package' / self.receipt['archive']
        SITE.parent.mkdir(parents=True, exist_ok=True); ENABLED.parent.mkdir(parents=True, exist_ok=True)
        SITE.write_bytes(ORIGINAL); SITE.chmod(0o644)
        if not ENABLED.is_symlink(): ENABLED.symlink_to(SITE)
        Path('/etc/nginx/nginx.conf').write_text('http { include /etc/nginx/maps.conf; include /etc/nginx/sites-enabled/*; }')
        Path('/etc/nginx/maps.conf').write_text(MAPS)
        Path('/etc/nginx/candidate.server.conf').write_text('access_log /var/log/nginx/candidate.log combined;\nif ($ido_candidate_reject) { return 400 "rejected"; }\n')
        self.plan = {'format': 'ido-static-deploy-plan-v1', 'reviewed': True, 'hostname': socket.gethostname().split('.')[0], 'domain': DOMAIN,
                     'sitePath': str(SITE), 'enabledLink': str(ENABLED), 'runtimeNginxScopeCheckRequired': True,
                     'configurationFiles': {str(SITE): {'sha256': deploy.sha(ORIGINAL)}},
                     'regressionPaths': ['/', '/manage/', '/auth/', '/mobile-candidate/app-api/api/health/ready'],
                     'expectedStatuses': {'/': 200}, **{key: self.receipt[key] for key in ('releaseId', 'archiveBytes', 'archiveSha256', 'manifestSha256')}}
        self.calls = []; self.fail_nginx_once = False; self.concurrent_failure = False
        self.patchers = [patch.object(deploy, 'STATIC_ROOT', self.work / 'releases'), patch.object(deploy, 'FRAGMENT_ROOT', self.work / 'fragments'), patch.object(deploy, 'STATE_ROOT', self.work / 'state'), patch.object(deploy.subprocess, 'run', self.run_command), patch.object(deploy, 'probe', self.probe)]
        for item in self.patchers: item.start()
        self.addCleanup(lambda: [item.stop() for item in reversed(self.patchers)])

    def run_command(self, argv, **options):
        self.calls.append(argv)
        if argv == ['/usr/sbin/nginx', '-T']:
            names = ['/etc/nginx/nginx.conf', '/etc/nginx/maps.conf', str(ENABLED), '/etc/nginx/candidate.server.conf']
            dump = ''.join('# configuration file ' + name + ':\n' + Path(name).read_text() + '\n' for name in names)
            return subprocess.CompletedProcess(argv, 0, stdout=dump.encode(), stderr=b'')
        self.assertIn(argv, [['/usr/sbin/nginx', '-t'], ['/usr/bin/systemctl', 'reload', 'nginx']])
        if self.fail_nginx_once and SITE.read_bytes() != ORIGINAL:
            self.fail_nginx_once = False
            if self.concurrent_failure: SITE.write_bytes(SITE.read_bytes() + b'# concurrent administrator change\n')
            return subprocess.CompletedProcess(argv, 1, stdout=b'', stderr=b'sensitive diagnostic is not printed')
        return subprocess.CompletedProcess(argv, 0, stdout=b'', stderr=b'')

    def probe(self, domain, path, limit=10 * 1024 * 1024):
        self.assertEqual(domain, DOMAIN)
        if path == '/ido': return {'status': 308, 'locationSha256': deploy.sha(('https://' + DOMAIN + '/ido/').encode()), 'bodySha256': deploy.sha(b'')}
        if path.startswith('/ido/'):
            file = deploy.STATIC_ROOT / self.plan['releaseId'] / 'site' / (path[5:] or 'index.html')
            return {'status': 200 if file.is_file() else 404, 'locationSha256': deploy.sha(b''), 'bodySha256': deploy.sha(file.read_bytes() if file.is_file() else b'Not found\n')}
        return {'status': 200 if path != '/auth/' else 302, 'locationSha256': deploy.sha(b'/login' if path == '/auth/' else b''), 'bodySha256': deploy.sha(b'dynamic')}

    def test_precise_insertion_preserves_utf8_original(self):
        offset = deploy.server_insert(ORIGINAL, DOMAIN)
        marker = b'    include /etc/nginx/ido-website/release.conf;\n'
        after = ORIGINAL[:offset] + marker + ORIGINAL[offset:]
        self.assertIn(marker + b'    location / {', after)
        self.assertEqual(after.replace(marker, b''), ORIGINAL)

    def test_ambiguous_https_server_refused(self):
        with self.assertRaisesRegex(ValueError, 'HTTPS_SERVER_NOT_UNIQUE'):
            deploy.server_insert(ORIGINAL + b'\nserver { listen 443 ssl; server_name staging.fcztcx.com; }', DOMAIN)

    def test_current_map_proves_candidate_if_disjoint(self):
        graph = deploy.current_nginx_scope(self.plan)
        self.assertEqual(graph[str(ENABLED)]['sha256'], deploy.sha(ORIGINAL))

    def test_changed_map_which_can_match_ido_refused(self):
        Path('/etc/nginx/maps.conf').write_text(MAPS.replace('/mobile-candidate', '/ido'))
        with self.assertRaisesRegex(ValueError, 'SERVER_IF_CANNOT_PROVE_IDO_UNAFFECTED'):
            deploy.current_nginx_scope(self.plan)

    def test_case_insensitive_and_top_level_alternation_are_not_proven_safe(self):
        for expression in ['~*^/IDO', '~^/mobile-candidate|^/ido', '~^/x*ido', '/IDO/']:
            with self.subTest(expression=expression):
                maps = {'$reject': ("$request_uri", deploy.parse_nginx('default 0; "' + expression + '" 1;'))}
                self.assertIsNone(deploy.scope_constant('$reject', maps))

    def test_unconditional_server_rewrite_refused(self):
        Path('/etc/nginx/candidate.server.conf').write_text('rewrite ^ /other last;')
        with self.assertRaisesRegex(ValueError, 'SERVER_DIRECTIVE_SCOPE_UNSUPPORTED'):
            deploy.current_nginx_scope(self.plan)

    def test_conflict_in_included_file_refused(self):
        Path('/etc/nginx/candidate.server.conf').write_text('location = /ido { return 418; }')
        with self.assertRaisesRegex(ValueError, 'IDO_LOCATION_ALREADY_PRESENT'):
            deploy.current_nginx_scope(self.plan)

    def test_package_deterministic_and_hash_pinned(self):
        self.assertEqual(pack.assemble(self.dist)[2], self.archive.read_bytes())
        self.assertEqual(len(deploy.package(self.archive, self.plan)[0]['files']), 2)
        altered = self.archive.read_bytes() + b'changed'; self.archive.write_bytes(altered)
        with self.assertRaisesRegex(ValueError, 'ARCHIVE_BINDING_CHANGED'): deploy.package(self.archive, self.plan)

    def test_static_scope_rejects_private_key_and_root_assets(self):
        (self.dist / 'index.html').write_text('<img src="/assets/photo.png">')
        with self.assertRaisesRegex(ValueError, 'ROOT_ASSET_URL_REJECTED'): pack.capture(self.dist)
        (self.dist / 'index.html').write_text('-----BEGIN PRIVATE KEY-----')
        with self.assertRaisesRegex(ValueError, 'PRIVATE_KEY_MARKER_REJECTED'): pack.capture(self.dist)

    def test_final_self_contained_payload_matches_reviewed_sources_and_archive(self):
        folder = Path(__file__).parent.parent
        wrapper = (folder / 'delivery/install-ido-website-20261017.py').read_bytes()
        tree = ast.parse(wrapper)
        payload = next(ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id == 'PAYLOAD')
        for item in payload.values(): self.assertEqual(deploy.sha(base64.b64decode(item['base64'], validate=True)), item['sha256'])
        self.assertEqual(base64.b64decode(payload['source']['base64']), (folder / 'ops/deploy-static.py').read_bytes())
        self.assertEqual(base64.b64decode(payload['plan']['base64']), (folder / 'ops/plan.json').read_bytes())
        final_plan, _ = deploy.load_plan(folder / 'ops/plan.json')
        final_archive = folder / 'release-v1' / (final_plan['releaseId'] + '.tar.gz')
        self.assertEqual(base64.b64decode(payload['archive']['base64']), final_archive.read_bytes())
        self.assertEqual(len(deploy.package(final_archive, final_plan)[0]['files']), 7)

    def test_preflight_zero_writes(self):
        result = deploy.preflight(self.plan, self.archive)
        self.assertEqual(result[2], ORIGINAL)
        self.assertFalse(deploy.STATIC_ROOT.exists()); self.assertFalse(deploy.STATE_ROOT.exists())
        self.assertNotIn(['/usr/bin/systemctl', 'reload', 'nginx'], self.calls)

    def test_successful_install_and_explicit_rollback(self):
        os.umask(0o077)
        result = deploy.install(self.plan, self.archive, deploy.canonical(self.plan))
        self.assertEqual(result['status'], 'local-tls-verified')
        after = SITE.read_bytes(); self.assertNotEqual(after, ORIGINAL)
        self.assertEqual(after.count(b'include ' + str(deploy.FRAGMENT_ROOT).encode()), 1)
        self.assertEqual(stat.S_IMODE((deploy.STATIC_ROOT / self.plan['releaseId'] / 'site/index.html').stat().st_mode), 0o644)
        self.assertEqual(stat.S_IMODE((deploy.STATE_ROOT / self.plan['releaseId']).stat().st_mode), 0o700)
        result = deploy.rollback(self.plan)
        self.assertEqual(result['status'], 'original-configuration-restored'); self.assertEqual(SITE.read_bytes(), ORIGINAL)
        self.assertEqual(os.readlink(ENABLED), str(SITE))

    def test_nginx_test_failure_restores_bytes_and_reloads_original(self):
        self.fail_nginx_once = True
        with self.assertRaisesRegex(ValueError, 'INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED'):
            deploy.install(self.plan, self.archive, deploy.canonical(self.plan))
        self.assertEqual(SITE.read_bytes(), ORIGINAL)
        self.assertEqual(self.calls.count(['/usr/bin/systemctl', 'reload', 'nginx']), 1)
        self.assertTrue((deploy.STATE_ROOT / self.plan['releaseId'] / 'failure.json').is_file())

    def test_async_reload_old_worker_response_is_retried(self):
        original_probe = self.probe
        stale = [True]
        def delayed(domain, path, **kwargs):
            if path.startswith('/ido/') and stale[0]:
                stale[0] = False
                return {'status': 200, 'locationSha256': deploy.sha(b''), 'bodySha256': deploy.sha(b'old root application')}
            return original_probe(domain, path, **kwargs)
        with patch.object(deploy, 'probe', delayed), patch.object(deploy.time, 'sleep'):
            result = deploy.install(self.plan, self.archive, deploy.canonical(self.plan))
        self.assertFalse(stale[0]); self.assertEqual(result['status'], 'local-tls-verified')

    def test_persistent_static_mismatch_restores_original(self):
        original_probe = self.probe
        ticks = iter(range(0, 1000, 10))
        def wrong(domain, path, **kwargs):
            result = original_probe(domain, path, **kwargs)
            if path.startswith('/ido/'): result['bodySha256'] = deploy.sha(b'wrong')
            return result
        with patch.object(deploy, 'probe', wrong), patch.object(deploy.time, 'monotonic', side_effect=lambda: next(ticks)), patch.object(deploy.time, 'sleep'):
            with self.assertRaisesRegex(ValueError, 'INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED'):
                deploy.install(self.plan, self.archive, deploy.canonical(self.plan))
        self.assertEqual(SITE.read_bytes(), ORIGINAL)

    def test_failure_never_overwrites_concurrent_admin_edit(self):
        self.fail_nginx_once = True; self.concurrent_failure = True
        with self.assertRaisesRegex(ValueError, 'ROLLBACK_REFUSED_CONCURRENT_CONFIGURATION_CHANGE'):
            deploy.install(self.plan, self.archive, deploy.canonical(self.plan))
        self.assertTrue(SITE.read_bytes().endswith(b'# concurrent administrator change\n'))
        self.assertNotIn(['/usr/bin/systemctl', 'reload', 'nginx'], self.calls)


if __name__ == '__main__':
    if not Path('/.dockerenv').is_file() or not Path('/proof').is_dir(): raise SystemExit('Isolated Docker /proof required')
    unittest.main(verbosity=2)
