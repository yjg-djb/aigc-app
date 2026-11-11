import importlib.util
import unittest
from pathlib import Path
spec=importlib.util.spec_from_file_location("entry_render",Path(__file__).with_name("render.py"))
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class RenderTests(unittest.TestCase):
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
