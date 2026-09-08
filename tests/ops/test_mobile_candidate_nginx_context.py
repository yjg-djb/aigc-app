"""Public projection, bounded inventory and fixed five-file read contracts."""
import importlib.util
import io
import json
import os
from pathlib import Path
import sys
import time
import types
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("nginx_context", ROOT / "ops/mobile-candidate/inspect-nginx-context.py")
N = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(N)
BASE = N.load_base()


def projection(text):
    return N.project(N.parse(text.encode(), BASE), BASE)


class ProjectionTests(unittest.TestCase):
    def test_types_map_keys_and_unknown_blocks_are_structural_only(self):
        rows = projection('http { types { text/html html htm; application/json json; } map $secret $hidden { default PRIVATE_A; "" PRIVATE_B; ~^example.com PRIVATE_C; } server { listen 443 ssl; } }')
        self.assertEqual(rows[0]["children"][2]["children"][0]["values"], ["443", "ssl"])
        text = json.dumps(rows)
        for value in ("PRIVATE", "text/html", "application/json", "example.com", "$secret"):
            self.assertNotIn(value, text)
        self.assertEqual(text.count('"childrenOmitted": true'), 2)

    def test_inheritance_positions_if_children_and_error_targets_remain_visible(self):
        rows = projection('http { proxy_request_buffering on; server { error_page 502 504 =503 @candidate_error; if ($cookie_PRIVATE) { rewrite ^ /PRIVATE?secret=PRIVATE last; return 301 https://x/?token=PRIVATE; } location ^~ /mobile-candidate/ { proxy_request_buffering off; proxy_pass https://127.0.0.1:18443; } } }')
        server = rows[0]["children"][1]
        self.assertEqual(server["children"][0]["statusCodes"], [502, 504])
        self.assertEqual(server["children"][0]["target"], "@candidate_error")
        self.assertEqual(server["children"][0]["responseCode"], 503)
        self.assertEqual(server["children"][1]["directive"], "if")
        self.assertEqual(server["children"][1]["children"][1]["statusCode"], 301)
        self.assertEqual(server["children"][2]["children"][0]["values"], ["off"])
        self.assertNotIn("PRIVATE", json.dumps(rows))

    def test_authentication_body_cookie_dynamic_query_and_unknown_values_are_omitted(self):
        text = '''server {
            proxy_set_header Authorization "Bearer PRIVATE_A";
            proxy_set_header X-Api-Key PRIVATE_B;
            proxy_set_body "password=PRIVATE_C";
            proxy_pass https://user:PRIVATE_D@internal/;
            proxy_pass https://internal/?token=PRIVATE_E;
            proxy_cookie_path / /PRIVATE_F;
            proxy_cookie_domain PRIVATE_G PRIVATE_H;
            proxy_cache PRIVATE_I;
            proxy_store /PRIVATE_J;
            error_page 404 /error?token=PRIVATE_K;
            error_page 500 $PRIVATE_L;
            proxy_method $PRIVATE_M;
            auth_basic PRIVATE_N;
            set $value PRIVATE_O;
        }'''
        rows = projection(text)
        self.assertNotIn("PRIVATE", json.dumps(rows))
        self.assertNotIn("Bearer", json.dumps(rows))
        self.assertTrue(rows[0]["children"][10]["targetOmitted"])

    def test_log_output_is_flags_only_not_destinations_format_names_or_literals(self):
        rows = projection('log_format PRIVATE_NAME "$request $request_uri $args $arg_secret $http_authorization $http_cookie $request_body PRIVATE_LITERAL"; access_log /PRIVATE_PATH PRIVATE_NAME; error_log /PRIVATE_ERROR debug; access_log off;')
        self.assertTrue(all(rows[0]["sensitiveVariableFlags"].values()))
        self.assertEqual(rows[0]["variableFlagsScope"], "this-directive-only-not-referenced-formats")
        self.assertFalse(rows[1]["disabled"])
        self.assertEqual(rows[0]["formatNameSha256"], rows[1]["formatNameSha256"])
        self.assertFalse(rows[1]["implicitCombinedFormat"])
        self.assertEqual(rows[2]["level"], "debug")
        self.assertTrue(rows[2]["implicitRequestContextNotAssessed"])
        self.assertTrue(rows[3]["disabled"])
        self.assertNotIn("PRIVATE", json.dumps(rows))
        self.assertNotIn("$request", json.dumps(rows))

    def test_log_format_reference_is_linkable_without_exposing_names(self):
        rows = projection('log_format combined "$request"; access_log /path; access_log /path combined buffer=32k; log_format PRIVATE "$uri"; access_log /path PRIVATE;')
        self.assertEqual(rows[0]["formatNameSha256"], rows[1]["formatNameSha256"])
        self.assertEqual(rows[0]["formatNameSha256"], rows[2]["formatNameSha256"])
        self.assertEqual(rows[3]["formatNameSha256"], rows[4]["formatNameSha256"])
        self.assertTrue(rows[1]["implicitCombinedFormat"])
        self.assertNotIn("PRIVATE", json.dumps(rows))

    def test_proxy_limits_switches_response_headers_and_reference_only_paths(self):
        rows = projection('proxy_pass_request_body on; proxy_pass_request_headers on; proxy_buffering off; proxy_buffer_size 32k; proxy_buffers 8 32k; proxy_read_timeout 10s; proxy_next_upstream off; proxy_intercept_errors off; proxy_ignore_headers X-Accel-Redirect X-Accel-Buffering; client_body_in_file_only clean; proxy_cookie_path off; proxy_http_version 1.1; proxy_ssl_protocols TLSv1.2 TLSv1.3; include /etc/letsencrypt/options-ssl-nginx.conf; ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem;')
        self.assertTrue(all("values" in row for row in rows))
        self.assertEqual(rows[8]["values"], ["x-accel-redirect", "x-accel-buffering"])
        self.assertTrue(all(row["referencedFileRead"] is False for row in rows[-2:]))
        self.assertEqual(projection('recursive_error_pages off;')[0]["values"], ["off"])

    def test_opaque_directive_names_cannot_become_projected_values(self):
        self.assertNotIn("PRIVATE", json.dumps(projection(r'server { pro\xy_method PRIVATE; }')))

    def test_malformed_and_excessive_input_is_rejected(self):
        for text in ('server {', '}', 'listen 80', 'map x y { "key value; }', 'http {' * 18 + '}' * 18, 'set x;' * 1025):
            with self.subTest(size=len(text)), self.assertRaises(Exception):
                projection(text)


class InvocationAndCollectionTests(unittest.TestCase):
    def test_preview_target_and_invalid_invocation_precede_source_and_config_access(self):
        with mock.patch.object(N, "load_base", side_effect=AssertionError("source access")), mock.patch("builtins.print") as output:
            self.assertEqual(N.main([]), 0)
            self.assertFalse(json.loads(output.call_args.args[0])["configurationRead"])
            with mock.patch.object(N, "target_matches", return_value=False):
                with self.assertRaisesRegex(N.ContextError, "TARGET_MISMATCH"):
                    N.main(["--collect"])
            with self.assertRaisesRegex(N.ContextError, "INVOCATION_INVALID"):
                N.main(["--anything"])

    def test_verified_base_injection_never_reads_local_source(self):
        injected = types.ModuleType("verified_test_base")
        injected.__ido_source_sha256__ = N.BASE_SHA256
        with mock.patch.object(N, "_IDO_NGINX_BASE", injected, create=True), mock.patch.object(N.Path, "read_bytes", side_effect=AssertionError("source read")):
            self.assertIs(N.load_base(), injected)
            self.assertEqual(injected.CONFIG_FILES, N.CONFIG_FILES)
        with mock.patch.object(N, "_IDO_NGINX_BASE", types.ModuleType("unverified"), create=True):
            with self.assertRaisesRegex(N.ContextError, "BINDING_INVALID"):
                N.load_base()
        with mock.patch.object(N.Path, "open", return_value=io.BytesIO(b'raise Exception("PRIVATE")')):
            with self.assertRaisesRegex(N.ContextError, "DIGEST_MISMATCH"):
                N.load_base()
        with mock.patch.object(N.Path, "open", return_value=io.BytesIO(b'x' * 65537)):
            with self.assertRaisesRegex(N.ContextError, "SIZE_LIMIT"):
                N.load_base()

    def test_collection_reads_exactly_five_files_and_three_shallow_directories(self):
        with mock.patch.object(BASE, "read_config", return_value=b'include /etc/private.conf;') as read, mock.patch.object(N, "enumerate_directory", return_value={"entries": []}) as inventory:
            result = N.collect(BASE)
        self.assertEqual([call.args[0] for call in read.call_args_list], list(N.CONFIG_FILES))
        self.assertEqual([call.args[0] for call in inventory.call_args_list], list(N.DIRECTORIES))
        self.assertEqual(len(result["files"]), 5)
        self.assertEqual(result["errors"], [])
        for flag in ("recursiveIncludesRead", "directoryEntryFilesRead", "certificateOrKeyFilesRead", "nginxExecuted", "mutationsExecuted", "loadedConfigurationVerified", "routingConflictsResolved", "renewalOwnershipVerified", "deploymentReady"):
            self.assertIs(result[flag], False)

    def test_errors_and_output_limit_never_expose_exception_text(self):
        with mock.patch.object(BASE, "read_config", side_effect=OSError("PRIVATE_FILE")), mock.patch.object(N, "enumerate_directory", side_effect=OSError("PRIVATE_DIRECTORY")):
            result = N.collect(BASE)
            self.assertEqual(len(result["errors"]), 8)
            self.assertNotIn("PRIVATE", json.dumps(result))
            with mock.patch.object(N, "OUTPUT_LIMIT", 1):
                result = N.collect(BASE)
                self.assertEqual(result["files"], [])
                self.assertEqual(result["directories"], [])
                self.assertEqual(result["status"], "context-output-rejected")


class DirectoryTests(unittest.TestCase):
    def test_invalid_directory_and_expired_deadline_precede_open(self):
        with mock.patch.object(BASE, "open_parent", side_effect=AssertionError("directory opened")), mock.patch.object(N.sys, "platform", "linux"):
            with self.assertRaisesRegex(N.ContextError, "DIRECTORY_NOT_ALLOWED"):
                N.enumerate_directory('/etc/private', time.monotonic() + 2, BASE)
            with self.assertRaisesRegex(N.ContextError, "DEADLINE"):
                N.enumerate_directory(N.DIRECTORIES[0], 0, BASE)

    def test_link_metadata_is_lexically_scoped_never_resolved_on_disk(self):
        self.assertEqual(N.safe_link_target('/etc/nginx/sites-enabled', '../sites-available/default', BASE), '/etc/nginx/sites-available/default')
        self.assertEqual(N.safe_link_target('/etc/nginx/modules-enabled', '/usr/share/nginx/modules-available/mod-http.conf', BASE), '/usr/share/nginx/modules-available/mod-http.conf')
        for target in ('/etc/shadow', '/etc/nginx/../../private.key', '/etc/nginx/private?token=PRIVATE', '$PRIVATE', '/etc/nginx/x\nPRIVATE'):
            self.assertIsNone(N.safe_link_target(N.DIRECTORIES[0], target, BASE))

    def test_sixty_four_entries_are_accepted_and_sixty_fifth_rejects_inventory(self):
        fake_stat = types.SimpleNamespace(st_mode=0o100644, st_uid=0)
        def listing(count):
            return mock.MagicMock(__enter__=mock.Mock(return_value=iter(types.SimpleNamespace(name=f"site-{i}.conf") for i in range(count))), __exit__=mock.Mock(return_value=False))
        with mock.patch.object(N.sys, "platform", "linux"), mock.patch.object(BASE, "open_parent", return_value=[(None, "fixed", 123, ())]), mock.patch.object(BASE, "identity", return_value=()), mock.patch.object(BASE, "recheck_parents"), mock.patch.object(N.os, "fstat", return_value=fake_stat), mock.patch.object(N.os, "stat", return_value=fake_stat), mock.patch.object(N.os, "close"), mock.patch.object(N.os, "scandir", side_effect=lambda _fd: listing(64)):
            result = N.enumerate_directory(N.DIRECTORIES[0], time.monotonic() + 2, BASE)
            self.assertEqual(len(result["entries"]), 64)
            self.assertTrue(all(row["entryRead"] is False for row in result["entries"]))
            with mock.patch.object(N.os, "scandir", side_effect=lambda _fd: listing(65)):
                with self.assertRaisesRegex(N.ContextError, "ENTRY_LIMIT"):
                    N.enumerate_directory(N.DIRECTORIES[0], time.monotonic() + 2, BASE)


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "isolated Linux root file checks")
class LinuxFiles(unittest.TestCase):
    def setUp(self):
        if os.environ.get("IDO_NGINX_TMPFS_TEST") != "1":
            self.skipTest("explicit private /etc tmpfs required")
        self.assertTrue(any(row.split()[4] == '/etc' and ' - tmpfs ' in row for row in Path('/proc/self/mountinfo').read_text().splitlines()))
        self.nginx = Path('/etc/nginx')
        self.cert_options = Path('/etc/letsencrypt')
        self.assertFalse(self.nginx.exists())
        self.assertFalse(self.cert_options.exists())
        self.nginx.mkdir(mode=0o755)
        self.cert_options.mkdir(mode=0o755)
        self.fixture_created = True
        for path in (*N.DIRECTORIES, '/etc/nginx/sites-available'):
            Path(path).mkdir(mode=0o755)
        for path in N.CONFIG_FILES:
            Path(path).write_bytes(b'proxy_buffering off;\n')
            Path(path).chmod(0o644)
        Path('/etc/nginx/sites-enabled/default').symlink_to('../sites-available/default')

    def tearDown(self):
        if not getattr(self, 'fixture_created', False):
            return
        # Exact fixture directories in the explicitly verified private /etc tmpfs.
        for path in (*N.DIRECTORIES, '/etc/nginx/sites-available'):
            for item in Path(path).iterdir():
                item.unlink()
            Path(path).rmdir()
        for directory in (self.nginx, self.cert_options):
            for item in directory.iterdir():
                item.unlink()
            directory.rmdir()

    def test_actual_five_reads_and_shallow_metadata(self):
        result = N.collect(BASE)
        self.assertEqual(result['errors'], [])
        self.assertEqual(len(result['files']), 5)
        links = result['directories'][2]['entries']
        self.assertEqual(links[0]['target'], '/etc/nginx/sites-available/default')
        self.assertFalse(links[0]['targetFollowed'])

    def test_additional_fixed_file_uses_original_unsafe_file_rejection(self):
        path = Path(N.CONFIG_FILES[3])
        path.chmod(0o666)
        with self.assertRaisesRegex(BASE.ConfigError, 'FILE_UNSAFE'):
            BASE.read_config(str(path), time.monotonic() + 2)
        path.unlink()
        path.symlink_to('/etc/shadow')
        with self.assertRaises(OSError):
            BASE.read_config(str(path), time.monotonic() + 2)

    def test_real_sixty_fifth_entry_and_unsafe_directory_are_rejected(self):
        path = Path(N.DIRECTORIES[0])
        for index in range(65):
            (path / f'{index}.conf').write_bytes(b'PRIVATE_NOT_READ')
        with self.assertRaisesRegex(N.ContextError, 'ENTRY_LIMIT'):
            N.enumerate_directory(str(path), time.monotonic() + 2, BASE)
        path.chmod(0o777)
        try:
            with self.assertRaisesRegex(BASE.ConfigError, 'DIRECTORY_UNSAFE'):
                N.enumerate_directory(str(path), time.monotonic() + 2, BASE)
        finally:
            path.chmod(0o755)


if __name__ == '__main__':
    unittest.main()
