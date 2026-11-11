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
    def test_rejects_nginx_injection_and_path_ambiguity(self):
        for path in ["/tmp/key.pem","/etc/nginx/a/../key.pem","/etc/nginx/./key.pem","/etc/nginx//key.pem",
                     "/etc/nginx/$key.pem","/etc/nginx/key.pem; return 200;", "/etc/nginx/key.pem\n}", "key.pem", "/etc/nginx/a.key", None]:
            with self.subTest(path=path),self.assertRaisesRegex(ValueError,"ENTRY_CERTIFICATE_PATH_INVALID"):
                mod.certificate_path(path)
    def test_does_not_alias_key_to_certificate_or_upstream_trust(self):
        with self.assertRaisesRegex(ValueError,"COLLISION"):
            mod.render("/etc/nginx/a.pem","/etc/nginx/a.pem","/etc/nginx/ca.pem")

if __name__=="__main__":unittest.main()
