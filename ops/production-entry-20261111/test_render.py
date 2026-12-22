import importlib.util
import os
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path
spec=importlib.util.spec_from_file_location("entry_render",Path(__file__).with_name("render.py"))
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

PATHS = ("/etc/nginx/api/fullchain.pem", "/etc/nginx/api/key.pem", "/etc/nginx/ca.pem")
FIXTURE_UPSTREAM = "10.254.254.99:18080"


class RenderTests(unittest.TestCase):
    def setUp(self):
        binding = patch.dict(os.environ, {mod.REVOKE_UPSTREAM_ENV: FIXTURE_UPSTREAM})
        binding.start()
        self.addCleanup(binding.stop)

    def test_upstream_binding_changes_only_revocation_destination(self):
        initial = mod.render(*PATHS)
        self.assertEqual(initial.count(FIXTURE_UPSTREAM), 1)
        for value in ("10.1.2.3:1", "172.16.0.1:80", "172.31.255.254:65535", "192.168.5.2:8080"):
            with self.subTest(value=value):
                os.environ[mod.REVOKE_UPSTREAM_ENV] = value
                self.assertEqual(mod.render(*PATHS), initial.replace(FIXTURE_UPSTREAM, value))

    def test_full_rejects_missing_upstream_before_creating_output(self):
        del os.environ[mod.REVOKE_UPSTREAM_ENV]
        self.assertNotIn("proxy_pass", mod.render_bootstrap())
        with self.assertRaisesRegex(ValueError, "^ENTRY_REVOKE_UPSTREAM_REQUIRED$"):
            mod.render(*PATHS)
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "full.conf"
            command = [sys.executable, "-I", "-B", mod.__file__, "--mode", "full",
                       "--certificate", PATHS[0], "--private-key", PATHS[1],
                       "--authority", PATHS[2], "--output", str(target)]
            for value, code in ((None, "REQUIRED"), ("", "REQUIRED"), ("untrusted;return 200", "INVALID")):
                with self.subTest(value=value):
                    if value is not None:
                        os.environ[mod.REVOKE_UPSTREAM_ENV] = value
                    result = subprocess.run(command, capture_output=True, text=True, timeout=10)
                    self.assertEqual(result.returncode, 2)
                    self.assertIn("ENTRY_REVOKE_UPSTREAM_" + code, result.stderr)
                    self.assertNotIn("untrusted", result.stdout + result.stderr)
                    self.assertFalse(target.exists())

    def test_upstream_rejects_non_private_or_ambiguous_destinations(self):
        for value in (" ", "localhost:8080", "127.0.0.1:8080", "0.0.0.0:80", "8.8.8.8:80",
                      "172.15.0.1:80", "172.32.0.1:80", "169.254.169.254:80", "100.64.0.1:80",
                      "[::1]:80", "10.0.0.256:80", "10.0.0.01:80", "10.0.0.1", "10.0.0.1:0",
                      "10.0.0.1:080", "10.0.0.1:65536", "10.0.0.1:９", "http://10.0.0.1:80",
                      "user@10.0.0.1:80", "10.0.0.1:80/", "10.0.0.1:80?x", "10.0.0.1:80#fragment",
                      "10.0.0.1:80\n", "10.0.0.1:80; return 200;", "10.0.0.1:$port"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "^ENTRY_REVOKE_UPSTREAM_INVALID$"):
                os.environ[mod.REVOKE_UPSTREAM_ENV] = value
                mod.render(*PATHS)

    def test_revoke_placeholder_is_required_exactly_once(self):
        statement = "proxy_pass http://@@REVOKE_UPSTREAM@@;"
        for template in ("", statement * 2, statement.replace("http://", "https://")):
            with self.subTest(template=template), self.assertRaisesRegex(ValueError, "ENTRY_REVOKE_TEMPLATE_INVALID"):
                mod.render_https(template, *PATHS)

    def test_consumer_revocation_is_exact_and_post_only(self):
        config = mod.render("/etc/nginx/api/fullchain.pem", "/etc/nginx/api/key.pem", "/etc/nginx/ca.pem")
        path = "/auth/realms/ido-production/protocol/openid-connect/revoke"
        gate = config.split("map $request_uri $ido_production_api_canonical {", 1)[1].split("\n}", 1)[0]
        self.assertIn(f'    "~^{path}$" 1;\n', gate + "\n")
        self.assertEqual(config.count("revoke"), 2)
        self.assertNotIn("revoke", mod.render_bootstrap())
        location = config.split(f"location = {path} {{", 1)[1].split("\n    }", 1)[0]
        self.assertIn("if ($request_method != POST) { return 405; }", location)
        self.assertIn(f"proxy_pass http://{FIXTURE_UPSTREAM};", location)
        self.assertIn("proxy_set_header Host api.fcztcx.com;", location)
        self.assertIn("proxy_set_header X-Forwarded-Proto https;", location)
        self.assertIn("proxy_redirect off;", location)
        for forbidden in ("proxy_pass_request_body off", "proxy_method ", "return 200", "staging."):
            self.assertNotIn(forbidden, location)


    def test_paths_are_references_and_do_not_need_existing_secrets(self):
        result=mod.render("/etc/nginx/api/fullchain.pem","/etc/nginx/api/key.pem","/etc/nginx/ido-mobile-candidate/authority.pem")
        self.assertNotIn("@@",result)
        self.assertIn("proxy_ssl_verify on;",result)
    def test_bootstrap_needs_no_certificates_and_is_shared_once(self):
        bootstrap=mod.render_bootstrap()
        complete=mod.render(mod.LINEAGE_PATHS["CERTIFICATE"],mod.LINEAGE_PATHS["PRIVATE_KEY"],"/etc/nginx/ca.pem")
        self.assertTrue(complete.startswith(bootstrap+"\n"))
        self.assertEqual(complete.count("listen 80;"),1)
        self.assertEqual(complete.count("log_format ido_production_api_safe"),1)
        self.assertEqual(complete.count("listen 443 ssl;"),1)
        for directive in ("ssl_certificate", "listen 443", "proxy_pass", "@@"):
            self.assertNotIn(directive,bootstrap)
    def test_certbot_lineage_paths_are_exact_and_role_specific(self):
        self.assertIn("ssl_certificate "+mod.LINEAGE_PATHS["CERTIFICATE"]+";",
            mod.render(mod.LINEAGE_PATHS["CERTIFICATE"],mod.LINEAGE_PATHS["PRIVATE_KEY"],"/etc/nginx/ca.pem"))
        for role,path in (("CERTIFICATE",mod.LINEAGE_PATHS["PRIVATE_KEY"]),
                          ("PRIVATE_KEY",mod.LINEAGE_PATHS["CERTIFICATE"]),
                          ("AUTHORITY",mod.LINEAGE_PATHS["CERTIFICATE"]),
                          ("CERTIFICATE","/etc/letsencrypt/live/staging.fcztcx.com/fullchain.pem"),
                          ("PRIVATE_KEY","/etc/letsencrypt/live/ido-production-api-0001/privkey.pem"),
                          ("CERTIFICATE","/etc/letsencrypt/archive/ido-production-api/fullchain1.pem")):
            with self.subTest(role=role,path=path),self.assertRaisesRegex(ValueError,"PATH_INVALID"):
                mod.certificate_path(path,role)
        with self.assertRaisesRegex(ValueError,"LINEAGE_PAIR_REQUIRED"):
            mod.render(mod.LINEAGE_PATHS["CERTIFICATE"],"/etc/nginx/key.pem","/etc/nginx/ca.pem")
    def test_challenge_is_fixed_webroot_without_issuance_or_http_api_redirect(self):
        result=mod.render("/etc/nginx/api/fullchain.pem","/etc/nginx/api/key.pem","/etc/nginx/ido-mobile-candidate/authority.pem")
        self.assertIn("root "+mod.ACME_WEBROOT+";",result)
        self.assertIn("disable_symlinks on;",result)
        self.assertIn("open_file_cache off;",result)
        self.assertIn('if ($ido_production_api_acme_path = 0) { return 404; }',result)
        self.assertIn('if ($request_method !~ "^(GET|HEAD)$") { return 405; }',result)
        self.assertIn('location / { return 426',result)
        self.assertNotIn("return 301",result)
        self.assertNotIn("return 302",result)
    def test_rejects_nginx_injection_and_path_ambiguity(self):
        for path in ["/tmp/key.pem","/etc/nginx/a/../key.pem","/etc/nginx/./key.pem","/etc/nginx//key.pem",
                     "/etc/nginx/$key.pem","/etc/nginx/key.pem; return 200;", "/etc/nginx/key.pem\n}", "key.pem", "/etc/nginx/a.key", None]:
            with self.subTest(path=path),self.assertRaisesRegex(ValueError,"ENTRY_CERTIFICATE_PATH_INVALID"):
                mod.certificate_path(path)
    def test_does_not_alias_key_to_certificate_or_upstream_trust(self):
        with self.assertRaisesRegex(ValueError,"COLLISION"):
            mod.render("/etc/nginx/a.pem","/etc/nginx/a.pem","/etc/nginx/ca.pem")

if __name__=="__main__":unittest.main()
