"""Offline Linux tests. Run only inside an isolated disposable container."""
import gzip
import ast
import base64
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import shutil
import socket
import stat
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import patch
from contextlib import redirect_stdout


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

NEW_INDEX = '<!doctype html><link rel="stylesheet" href="styles.css"><h1>享你所想</h1>'.encode()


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
        self.extra_nginx_paths = []; self.healthy_site = ORIGINAL
        self.patchers = [patch.object(deploy, 'STATIC_ROOT', self.work / 'releases'), patch.object(deploy, 'FRAGMENT_ROOT', self.work / 'fragments'), patch.object(deploy, 'STATE_ROOT', self.work / 'state'), patch.object(deploy.subprocess, 'run', self.run_command), patch.object(deploy, 'probe', self.probe)]
        for item in self.patchers: item.start()
        self.addCleanup(lambda: [item.stop() for item in reversed(self.patchers)])

    def run_command(self, argv, **options):
        self.calls.append(argv)
        if argv == ['/usr/sbin/nginx', '-T']:
            active = [path for path in re.findall(r'include (\S+);', SITE.read_text()) if path.startswith(str(deploy.FRAGMENT_ROOT) + '/')]
            names = ['/etc/nginx/nginx.conf', '/etc/nginx/maps.conf', str(ENABLED), '/etc/nginx/candidate.server.conf', *active, *self.extra_nginx_paths]
            dump = ''.join('# configuration file ' + name + ':\n' + Path(name).read_text() + '\n' for name in names)
            return subprocess.CompletedProcess(argv, 0, stdout=dump.encode(), stderr=b'')
        self.assertIn(argv, [['/usr/sbin/nginx', '-t'], ['/usr/bin/systemctl', 'reload', 'nginx']])
        if self.fail_nginx_once and SITE.read_bytes() != self.healthy_site:
            self.fail_nginx_once = False
            if self.concurrent_failure: SITE.write_bytes(SITE.read_bytes() + b'# concurrent administrator change\n')
            return subprocess.CompletedProcess(argv, 1, stdout=b'', stderr=b'sensitive diagnostic is not printed')
        return subprocess.CompletedProcess(argv, 0, stdout=b'', stderr=b'')

    def probe(self, domain, path, limit=10 * 1024 * 1024):
        self.assertEqual(domain, DOMAIN)
        if path == '/ido': return {'status': 308, 'locationSha256': deploy.sha(('https://' + DOMAIN + '/ido/').encode()), 'bodySha256': deploy.sha(b'')}
        if path.startswith('/ido/') and self.active_release():
            file = deploy.STATIC_ROOT / self.active_release() / 'site' / (path[5:] or 'index.html')
            return {'status': 200 if file.is_file() else 404, 'locationSha256': deploy.sha(b''), 'bodySha256': deploy.sha(file.read_bytes() if file.is_file() else b'Not found\n')}
        return {'status': 200 if path != '/auth/' else 302, 'locationSha256': deploy.sha(b'/login' if path == '/auth/' else b''), 'bodySha256': deploy.sha(b'dynamic')}

    def active_release(self):
        # Simulates nginx: /ido/ is served from the release whose fragment the site currently includes.
        match = re.search(r'include ' + re.escape(str(deploy.FRAGMENT_ROOT)) + r'/(ido-20261017-[a-f0-9]{16})\.conf;', SITE.read_text())
        return match[1] if match else None

    def install_previous_release(self):
        # The live state: a verified first release whose fragment nginx -T reports under /etc/nginx.
        fragments = Path('/etc/nginx/ido-website'); shutil.rmtree(fragments, ignore_errors=True)
        patcher = patch.object(deploy, 'FRAGMENT_ROOT', fragments); patcher.start(); self.addCleanup(patcher.stop)
        self.addCleanup(shutil.rmtree, fragments, True)
        self.assertEqual(deploy.install(self.plan, self.archive, deploy.canonical(self.plan))['status'], 'local-tls-verified')
        self.previous_site = self.healthy_site = SITE.read_bytes()
        (self.dist / 'index.html').write_bytes(NEW_INDEX)
        (self.dist / 'site.css').unlink(); (self.dist / 'styles.css').write_bytes(b'h1{color:#8735ff}')
        receipt = pack.package(self.dist, self.work / 'package-v2')
        self.update_archive = self.work / 'package-v2' / receipt['archive']
        self.update_plan = {**self.plan, 'format': deploy.UPDATE_FORMAT, 'previousReleaseId': self.plan['releaseId'],
                            'configurationFiles': {str(SITE): {'sha256': deploy.sha(self.previous_site)}},
                            **{key: receipt[key] for key in ('releaseId', 'archiveBytes', 'archiveSha256', 'manifestSha256')}}
        self.calls.clear()

    def include_line(self, release):
        return ('    include ' + str(deploy.FRAGMENT_ROOT / (release + '.conf')) + ';\n').encode()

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

    def test_known_certbot_options_include_is_already_supported(self):
        certbot = Path('/etc/letsencrypt/options-ssl-nginx.conf')
        certbot.parent.mkdir(parents=True, exist_ok=True)
        certbot.write_text('ssl_session_cache shared:le_nginx_SSL:10m;\nssl_session_timeout 1440m;\n')
        self.extra_nginx_paths.append(str(certbot))
        SITE.write_bytes(ORIGINAL.replace(b'    listen 443 ssl;', b'    listen 443 ssl;\n    include /etc/letsencrypt/options-ssl-nginx.conf;'))
        graph = deploy.current_nginx_scope(self.plan)
        self.assertEqual(graph[str(certbot)]['sha256'], deploy.sha(certbot.read_bytes()))

    def test_actual_candidate_http_template_at_exact_observed_path(self):
        external = Path(deploy.KNOWN_CANDIDATE_HTTP_CONFIG)
        external.parent.mkdir(parents=True, exist_ok=True)
        if external.is_symlink(): external.unlink()
        actual = (Path(__file__).parent / 'fixtures/nginx-candidate.http.conf.example').read_bytes()
        external.write_bytes(actual)
        Path('/etc/nginx/maps.conf').write_text('# maps now loaded from the observed external candidate HTTP config\n')
        Path('/etc/nginx/nginx.conf').write_text('http { include ' + str(external) + '; include /etc/nginx/sites-enabled/*; }')
        self.extra_nginx_paths.append(str(external))
        graph = deploy.current_nginx_scope(self.plan)
        self.assertEqual(graph[str(external)]['sha256'], deploy.sha(actual))
        maps = {node['args'][1]: (node['args'][0], node['children']) for node in deploy.parse_nginx(actual.decode()) if node['name'] == 'map'}
        self.assertEqual(deploy.scope_constant('$ido_candidate_reject', maps), ('exact', '0'))

    def test_empty_quoted_arguments_and_map_keys_are_valid(self):
        directives = deploy.parse_nginx('proxy_set_header Upgrade ""; proxy_set_header Connection \'\';')
        self.assertEqual([item['args'] for item in directives], [['Upgrade', ''], ['Connection', '']])
        mapping = deploy.parse_nginx('map $http_upgrade $connection_upgrade { default upgrade; \'\' close; "websocket" ""; }')[0]
        self.assertEqual(mapping['children'][1]['name'], '')
        self.assertEqual(mapping['children'][1]['args'], ['close'])
        self.assertEqual(mapping['children'][2]['args'], [''])

    def test_malformed_quote_escape_and_braces_still_rejected(self):
        cases = [('proxy_set_header Upgrade ";', 'NGINX_TOKEN_INVALID'), ('set $value trailing' + chr(92), 'NGINX_ESCAPE_INVALID'), ('location / { return 200;', 'NGINX_UNCLOSED_BLOCK'), ('}', 'NGINX_BRACE_INVALID')]
        for source, code in cases:
            with self.subTest(code=code), self.assertRaisesRegex(ValueError, code): deploy.parse_nginx(source)

    def test_all_real_candidate_templates_and_combined_current_scope(self):
        fixture = Path(__file__).parent / 'fixtures'
        for name in ['http', 'server', 'locations']:
            actual = (fixture / ('nginx-candidate.' + name + '.conf.example')).read_text()
            self.assertTrue(deploy.parse_nginx(actual), name)
        external = Path(deploy.KNOWN_CANDIDATE_HTTP_CONFIG)
        external.parent.mkdir(parents=True, exist_ok=True)
        if external.is_symlink(): external.unlink()
        external.write_bytes((fixture / 'nginx-candidate.http.conf.example').read_bytes())
        Path('/etc/nginx/maps.conf').write_text('# maps are in the current external HTTP include\n')
        Path('/etc/nginx/candidate.server.conf').write_bytes((fixture / 'nginx-candidate.server.conf.example').read_bytes() + b'\ninclude /etc/nginx/candidate.locations.conf;\n')
        Path('/etc/nginx/candidate.locations.conf').write_bytes((fixture / 'nginx-candidate.locations.conf.example').read_bytes())
        self.extra_nginx_paths.extend([str(external), '/etc/nginx/candidate.locations.conf'])
        self.assertIn('/etc/nginx/candidate.locations.conf', deploy.current_nginx_scope(self.plan))

    def test_external_candidate_path_rejects_symlink(self):
        external = Path(deploy.KNOWN_CANDIDATE_HTTP_CONFIG)
        external.parent.mkdir(parents=True, exist_ok=True)
        if external.exists() or external.is_symlink(): external.unlink()
        target = self.work / 'untrusted.conf'; target.write_text('# must not be accepted through the known path\n')
        external.symlink_to(target)
        self.extra_nginx_paths.append(str(external))
        with self.assertRaisesRegex(ValueError, 'CANDIDATE_HTTP_CONFIG_LINK_REJECTED'):
            deploy.current_nginx_scope(self.plan)
        external.unlink()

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
        with self.assertRaisesRegex(ValueError, '^SERVER_DIRECTIVE_SCOPE_UNSUPPORTED_REWRITE$'):
            deploy.current_nginx_scope(self.plan)

    def test_conflict_in_included_file_refused(self):
        Path('/etc/nginx/candidate.server.conf').write_text('location = /ido { return 418; }')
        with self.assertRaisesRegex(ValueError, 'IDO_LOCATION_ALREADY_PRESENT'):
            deploy.current_nginx_scope(self.plan)

    def test_v3_false_positive_real_image_route_and_similar_names_are_not_conflicts(self):
        # The exact route the user's server reported after v3, plus names that only share characters with /ido.
        similar = ('location = /mobile-candidate/static/ido-test-cover.png {\n    alias /srv/x/ido-test-cover.png;\n}\n'
                   'location ^~ /ido-assets/ { return 404; }\nlocation /idolatry { return 404; }\nlocation = /idx { return 404; }\n'
                   'location ~* \\.(png|css)$ { expires 1h; }\nlocation ~ ^/ido/ { return 418; }\nlocation @mobile_unavailable { return 503; }\n'
                   'location ^~ /mobile-candidate/ {\n    location = /mobile-candidate/static/ido-test-cover.png { return 404; }\n}\n')
        Path('/etc/nginx/candidate.server.conf').write_text(similar)
        self.assertIn('/etc/nginx/candidate.server.conf', deploy.current_nginx_scope(self.plan))
        site = ORIGINAL.replace(b'    location / {', b'    location = /mobile-candidate/static/ido-test-cover.png { return 404; }\n    location / {')
        self.assertGreater(deploy.server_insert(site, DOMAIN), 0)

    def test_real_ido_routes_still_refused_anywhere_in_the_scope(self):
        for block in ['location /ido { return 418; }', 'location ^~ /ido/ { return 418; }', 'location = /ido/ { return 418; }',
                      'location /ido/legacy/ { return 418; }', 'location = /ido/index.html { return 418; }', 'location @ido_website_not_found { return 404; }',
                      'location ^~ /mobile-candidate/ { location /ido/ { return 418; } }']:
            with self.subTest(block=block):
                Path('/etc/nginx/candidate.server.conf').write_text(block + '\n')
                with self.assertRaisesRegex(ValueError, 'IDO_LOCATION_ALREADY_PRESENT'):
                    deploy.current_nginx_scope(self.plan)
                site = ORIGINAL.replace(b'    location / {', b'    ' + block.encode() + b'\n    location / {')
                with self.assertRaisesRegex(ValueError, 'IDO_LOCATION_ALREADY_PRESENT'):
                    deploy.server_insert(site, DOMAIN)

    def test_location_argument_shapes(self):
        cases = {('=', '/ido'): True, ('^~', '/ido/'): True, ('/ido',): True, ('/ido/a',): True, ('@ido_website_not_found',): True,
                 ('=', '/mobile-candidate/static/ido-test-cover.png'): False, ('/ido-assets/',): False, ('/idolatry',): False,
                 ('~', '^/ido/'): False, ('~*', '\\.png$'): False, ('@other',): False, ('/',): False}
        for args, expected in cases.items():
            with self.subTest(args=args): self.assertIs(deploy.location_overlaps_ido(list(args)), expected)
        for bad in [[], ['=', '/a', '/b'], ['/a', '/b'], ['^~']]:
            with self.subTest(bad=bad), self.assertRaisesRegex(ValueError, 'NGINX_LOCATION_INVALID'):
                deploy.location_overlaps_ido(bad)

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
        wrapper = (folder / 'delivery/install-ido-website-20261017-v4.py').read_bytes()
        tree = ast.parse(wrapper)
        payload = next(ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id == 'PAYLOAD')
        for item in payload.values(): self.assertEqual(deploy.sha(base64.b64decode(item['base64'], validate=True)), item['sha256'])
        # v4 is the already-executed first install; its engine is pinned by the recorded receipt, not the current source.
        self.assertEqual(payload['source']['sha256'], json.loads((folder / 'delivery/delivery-receipt-v4.json').read_text())['installerSourceSha256'])
        self.assertEqual(base64.b64decode(payload['plan']['base64']), (folder / 'ops/plan.json').read_bytes())
        final_plan, _ = deploy.load_plan(folder / 'ops/plan.json')
        final_archive = folder / 'release-v1' / (final_plan['releaseId'] + '.tar.gz')
        self.assertEqual(base64.b64decode(payload['archive']['base64']), final_archive.read_bytes())
        self.assertEqual(len(deploy.package(final_archive, final_plan)[0]['files']), 7)

    def test_v4_reuses_v1_upload_stage_without_rewriting_plan_or_archive(self):
        folder = Path(__file__).parent.parent
        v1_tree = ast.parse((folder / 'delivery/install-ido-website-20261017.py').read_bytes())
        old = next(ast.literal_eval(node.value) for node in v1_tree.body if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id == 'PAYLOAD')
        spec = importlib.util.spec_from_file_location('wrapper_v4', folder / 'delivery/install-ido-website-20261017-v4.py')
        wrapper = importlib.util.module_from_spec(spec); spec.loader.exec_module(wrapper)
        for key in ('plan', 'archive'): self.assertEqual(old[key], wrapper.PAYLOAD[key])
        embedded = json.loads(base64.b64decode(old['plan']['base64']))
        stage = Path('/var/lib/ido-website-deploy/uploads') / embedded['releaseId']
        stage.mkdir(parents=True, mode=0o700, exist_ok=True)
        for key, name in [('plan', 'plan.json'), ('archive', 'package.tar.gz')]: (stage / name).write_bytes(base64.b64decode(old[key]['base64']))
        before = {name: (stage / name).stat() for name in ('plan.json', 'package.tar.gz')}
        called = []
        def execute(source, runtime):
            exec(source, runtime)
            def install(plan, archive, raw):
                self.assertEqual(plan, embedded)
                self.assertEqual(archive.read_bytes(), base64.b64decode(old['archive']['base64']))
                called.append(True)
                return {'status': 'stage-reuse-verified'}
            runtime['install'] = install
        with patch.object(wrapper, 'exec', execute, create=True), patch.object(wrapper.socket, 'gethostname', return_value=embedded['hostname']), patch.object(sys, 'argv', ['installer-v4.py', 'install']), redirect_stdout(io.StringIO()): wrapper.main()
        self.assertEqual(called, [True])
        for name, meta in before.items():
            after = (stage / name).stat()
            self.assertEqual((after.st_ino, after.st_mtime_ns), (meta.st_ino, meta.st_mtime_ns))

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

    def test_update_preflight_zero_writes_and_previous_website_still_served(self):
        self.install_previous_release()
        result = deploy.preflight(self.update_plan, self.update_archive)
        start, end = result[4]
        self.assertEqual(self.previous_site[start:end], self.include_line(self.plan['releaseId']))
        self.assertEqual(SITE.read_bytes(), self.previous_site)
        self.assertFalse((deploy.STATIC_ROOT / self.update_plan['releaseId']).exists())
        self.assertFalse((deploy.STATE_ROOT / self.update_plan['releaseId']).exists())
        self.assertNotIn(['/usr/bin/systemctl', 'reload', 'nginx'], self.calls)

    def test_update_swaps_only_the_include_line_and_rollback_serves_previous(self):
        self.install_previous_release()
        result = deploy.install(self.update_plan, self.update_archive, deploy.canonical(self.update_plan))
        self.assertEqual(result['status'], 'local-tls-verified'); self.assertEqual(result['releaseId'], self.update_plan['releaseId'])
        after = SITE.read_bytes()
        self.assertEqual(after.count(str(deploy.FRAGMENT_ROOT).encode() + b'/'), 1)
        self.assertEqual(after.replace(self.include_line(self.update_plan['releaseId']), self.include_line(self.plan['releaseId'])), self.previous_site)
        self.assertEqual(self.active_release(), self.update_plan['releaseId'])
        self.assertEqual(self.probe(DOMAIN, '/ido/')['bodySha256'], deploy.sha(NEW_INDEX))
        # The previous release stays intact so rollback needs no rebuild.
        self.assertTrue((deploy.STATIC_ROOT / self.plan['releaseId'] / 'site/index.html').is_file())
        self.assertEqual((deploy.FRAGMENT_ROOT / (self.plan['releaseId'] + '.conf')).read_bytes(), deploy.fragment(self.plan['releaseId']))
        result = deploy.rollback(self.update_plan)
        self.assertEqual(result['status'], 'previous-release-restored'); self.assertEqual(result['servedReleaseId'], self.plan['releaseId'])
        self.assertEqual(SITE.read_bytes(), self.previous_site); self.assertEqual(self.active_release(), self.plan['releaseId'])

    def test_update_nginx_failure_restores_previous_release(self):
        self.install_previous_release()
        self.fail_nginx_once = True
        with self.assertRaisesRegex(ValueError, 'INSTALL_FAILED_ORIGINAL_CONFIGURATION_RESTORED'):
            deploy.install(self.update_plan, self.update_archive, deploy.canonical(self.update_plan))
        self.assertEqual(SITE.read_bytes(), self.previous_site); self.assertEqual(self.active_release(), self.plan['releaseId'])
        self.assertEqual(self.calls.count(['/usr/bin/systemctl', 'reload', 'nginx']), 1)
        self.assertTrue((deploy.STATE_ROOT / self.update_plan['releaseId'] / 'failure.json').is_file())

    def test_update_refuses_changed_previous_fragment(self):
        self.install_previous_release()
        path = deploy.FRAGMENT_ROOT / (self.plan['releaseId'] + '.conf')
        path.write_bytes(path.read_bytes() + b'# edited\n')
        with self.assertRaisesRegex(ValueError, 'PREVIOUS_FRAGMENT_CHANGED'):
            deploy.preflight(self.update_plan, self.update_archive)
        self.assertEqual(SITE.read_bytes(), self.previous_site)

    def test_update_still_refuses_another_ido_route(self):
        self.install_previous_release()
        Path('/etc/nginx/candidate.server.conf').write_text('location ^~ /ido/legacy/ { return 418; }\n')
        with self.assertRaisesRegex(ValueError, 'IDO_LOCATION_ALREADY_PRESENT'):
            deploy.preflight(self.update_plan, self.update_archive)

    def test_update_requires_verified_previous_receipt_for_current_site(self):
        self.install_previous_release()
        (deploy.STATE_ROOT / self.plan['releaseId'] / 'receipt.json').unlink()
        with self.assertRaises(FileNotFoundError):
            deploy.preflight(self.update_plan, self.update_archive)

    def test_update_refuses_site_pin_or_duplicate_include(self):
        self.install_previous_release()
        doubled = self.previous_site.replace(self.include_line(self.plan['releaseId']), self.include_line(self.plan['releaseId']) * 2)
        with self.assertRaisesRegex(ValueError, 'PREVIOUS_INCLUDE_NOT_UNIQUE'):
            deploy.server_replace(doubled, DOMAIN, str(deploy.FRAGMENT_ROOT / (self.plan['releaseId'] + '.conf')))
        SITE.write_bytes(self.previous_site + b'# admin edit\n')
        with self.assertRaisesRegex(ValueError, 'CURRENT_CONFIGURATION_CHANGED'):
            deploy.preflight(self.update_plan, self.update_archive)

    def test_first_install_plan_refuses_an_installed_site(self):
        self.install_previous_release()
        repeat = {**self.plan, 'configurationFiles': {str(SITE): {'sha256': deploy.sha(self.previous_site)}}}
        with self.assertRaisesRegex(ValueError, 'IDO_LOCATION_ALREADY_PRESENT'):
            deploy.preflight(repeat, self.archive)

    def test_update_plan_shape(self):
        path = self.work / 'plan.json'
        for plan, code in [({**self.plan, 'format': deploy.UPDATE_FORMAT}, 'PREVIOUS_RELEASE_INVALID'),
                           ({**self.plan, 'format': deploy.UPDATE_FORMAT, 'previousReleaseId': self.plan['releaseId']}, 'PREVIOUS_RELEASE_INVALID'),
                           ({**self.plan, 'previousReleaseId': 'ido-20261017-0000000000000000'}, 'PREVIOUS_RELEASE_INVALID')]:
            with self.subTest(previous=plan.get('previousReleaseId'), format=plan['format']):
                path.write_bytes(deploy.canonical(plan))
                with self.assertRaisesRegex(ValueError, code): deploy.load_plan(path)

    def test_final_update_installer_payload_matches_reviewed_sources_and_archive(self):
        folder = Path(__file__).parent.parent
        tree = ast.parse((folder / 'delivery/install-ido-website-update-v2.py').read_bytes())
        payload = next(ast.literal_eval(node.value) for node in tree.body if isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name) and node.targets[0].id == 'PAYLOAD')
        for item in payload.values(): self.assertEqual(deploy.sha(base64.b64decode(item['base64'], validate=True)), item['sha256'])
        self.assertEqual(base64.b64decode(payload['source']['base64']), (folder / 'ops/deploy-static.py').read_bytes())
        self.assertEqual(base64.b64decode(payload['plan']['base64']), (folder / 'ops/plan-update-v2.json').read_bytes())
        plan, _ = deploy.load_plan(folder / 'ops/plan-update-v2.json')
        live_v1, _ = deploy.load_plan(folder / 'ops/plan.json')
        self.assertEqual((plan['format'], plan['previousReleaseId']), (deploy.UPDATE_FORMAT, live_v1['releaseId']))
        # Pinned to the after-state the user's v4 install reported.
        self.assertEqual(plan['configurationFiles'][plan['sitePath']]['sha256'], '906eddf124d32b65d8d3ecd32f1b48c62063cca466359bbf3cd3035ce226da2f')
        archive = folder / 'ops/release-v2' / (plan['releaseId'] + '.tar.gz')
        self.assertEqual(base64.b64decode(payload['archive']['base64']), archive.read_bytes())
        expected = ['index.html', 'privacy.html', 'styles.css', *('assets/' + name for name in ['design.webp', 'discover.webp', 'icon-180.png', 'ido-logo.webp', 'model.webp', 'p-bag.webp', 'p-lilac.webp', 'p-shell.webp', 'p-trousers.webp'])]
        self.assertEqual(sorted(deploy.package(archive, plan)[0]['files']), sorted(expected))


if __name__ == '__main__':
    if not Path('/.dockerenv').is_file() or not Path('/proof').is_dir(): raise SystemExit('Isolated Docker /proof required')
    unittest.main(verbosity=2)
