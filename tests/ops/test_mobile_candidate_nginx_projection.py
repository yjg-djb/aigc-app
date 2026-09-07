"""Known-file routing projection, disclosure limits and actual isolated Linux reads."""
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("nginx_projection", ROOT / "ops/mobile-candidate/inspect-nginx.py")
N = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(N)


def projection(text):
    return N.project(N.parse(text.encode()))


class ProjectionTests(unittest.TestCase):
    def test_nested_http_server_location_and_include_positions(self):
        result = projection('http {\n include /etc/nginx/sites-enabled/*;\n server { listen 443 ssl; server_name staging.fcztcx.com; location ^~ /mobile-candidate/ { proxy_pass https://127.0.0.1:18443; } } }')
        http = result[0]; self.assertEqual(http["directive"], "http")
        self.assertEqual(http["children"][0]["line"], 2)
        server = http["children"][1]; location = server["children"][2]
        self.assertEqual(location["values"], ["^~", "/mobile-candidate/"])
        self.assertEqual(location["children"][0]["upstream"], {"scheme": "https", "host": "127.0.0.1", "port": 18443, "uri": None})

    def test_comments_and_quoted_delimiters_do_not_create_directives(self):
        text = '# server_name bad.example;\nserver { set $hidden "PRIVATE; { # }"; server_name "staging.fcztcx.com"; }'
        rows = projection(text)[0]["children"]
        self.assertEqual(len(rows), 2); self.assertEqual(rows[1]["values"], ["staging.fcztcx.com"])
        self.assertNotIn("PRIVATE", json.dumps(rows)); self.assertNotIn("bad.example", json.dumps(rows))

    def test_secrets_in_headers_urls_inline_keys_and_returns_are_omitted(self):
        text = '''server {
            proxy_set_header Authorization "Bearer PRIVATE_A";
            proxy_set_header X-Api-Key PRIVATE_B;
            proxy_set_header Host PRIVATE_C;
            proxy_pass https://user:PRIVATE_D@internal.example/;
            proxy_pass https://internal.example/?key=PRIVATE_E;
            ssl_certificate_key data:PRIVATE_F;
            return 302 https://internal.example/?token=PRIVATE_G;
            set $key PRIVATE_H;
        }'''
        result = json.dumps(projection(text))
        for value in "ABCDEFGH": self.assertNotIn("PRIVATE_" + value, result)
        self.assertNotIn("Authorization", result); self.assertNotIn("X-Api-Key", result)

    def test_unknown_blocks_never_project_nested_secret_directives(self):
        text = 'http { map $cookie $hidden { default PRIVATE_A; server_name PRIVATE_B; } server { if ($cookie) { return 200 PRIVATE_C; } } }'
        result = json.dumps(projection(text))
        self.assertNotIn("PRIVATE", result); self.assertIn('"childrenOmitted": true', result)

    def test_certificate_include_and_ca_paths_are_references_only(self):
        rows = projection('ssl_certificate /etc/letsencrypt/live/staging.fcztcx.com/fullchain.pem; ssl_certificate_key /etc/letsencrypt/live/staging.fcztcx.com/privkey.pem; include snippets/ssl.conf; proxy_ssl_trusted_certificate /etc/ido/ca.pem;')
        self.assertTrue(all(row["referencedFileRead"] is False for row in rows))
        for value in ('../outside.conf', '/etc/../private', '$dynamic', 'data:PRIVATE'):
            self.assertTrue(projection('ssl_certificate_key ' + value + ';')[0]["valuesOmitted"])

    def test_regex_escaped_values_and_dynamic_upstreams_require_review(self):
        rows = projection(r'server { location ~ \.php$ { proxy_pass http://$dynamic; } server_name staging\.fcztcx\.com; }')[0]["children"]
        self.assertTrue(rows[0]["requiresPatternReview"]); self.assertTrue(rows[0]["children"][0]["valuesOmitted"])
        self.assertTrue(rows[1]["valuesOmitted"])

    def test_proxy_uri_trailing_slash_and_upstream_group_are_preserved(self):
        rows = projection('upstream backend { server 127.0.0.1:3000 weight=2; } server { proxy_pass http://backend/api/; proxy_pass http://backend; }')
        self.assertEqual(rows[0]["values"], ["backend"])
        self.assertEqual(rows[0]["children"][0]["upstreamServer"]["port"], 3000)
        self.assertEqual(rows[1]["children"][0]["upstream"]["uri"], "/api/")
        self.assertIsNone(rows[1]["children"][1]["upstream"]["uri"])

    def test_only_allowlisted_forwarding_values_are_visible(self):
        rows = projection('proxy_set_header Host staging.fcztcx.com; proxy_set_header X-Forwarded-Proto https; proxy_ssl_verify on; proxy_ssl_name staging.fcztcx.com;')
        self.assertTrue(all("values" in row for row in rows))
        self.assertTrue(projection('proxy_ssl_name $host;')[0]["valuesOmitted"])

    def test_malformed_and_excessive_input_is_rejected(self):
        for text in ('server {', '}', 'listen 443', 'listen "443;', 'listen 443\\', '\0', 'http {' * 18 + '}' * 18,
                     'set ' + 'x' * 4097 + ';', 'set ' + '\\a' * 4097 + ';', 'listen 80;' * 1025):
            with self.subTest(size=len(text)), self.assertRaises(N.ConfigError): projection(text)
        with self.assertRaises(N.ConfigError): N.parse(b'x' * (N.FILE_LIMIT + 1))


class InvocationAndCollection(unittest.TestCase):
    def test_preview_and_target_refusal_precede_file_access(self):
        with mock.patch.object(N, "collect", side_effect=AssertionError("configuration read")), mock.patch("builtins.print") as output:
            self.assertEqual(N.main([]), 0); self.assertFalse(json.loads(output.call_args.args[0])["configurationRead"])
            with mock.patch.object(N, "target_matches", return_value=False):
                with self.assertRaisesRegex(N.ConfigError, "TARGET_MISMATCH"): N.main(["--collect"])

    def test_fixed_files_only_errors_never_expose_child_text(self):
        with mock.patch.object(N, "read_config", side_effect=OSError("PRIVATE_ERROR")) as read, mock.patch.object(N, "enabled_link", side_effect=OSError("PRIVATE_LINK")):
            result = N.collect()
        self.assertEqual([call.args[0] for call in read.call_args_list], list(N.CONFIG_FILES))
        self.assertEqual(len(result["errors"]), 5); self.assertNotIn("PRIVATE", json.dumps(result))

    def test_successful_projection_is_never_loaded_route_or_renewal_proof(self):
        with mock.patch.object(N, "read_config", return_value=b'include /etc/private.conf; server_name staging.fcztcx.com;'), \
             mock.patch.object(N, "enabled_link", side_effect=lambda path, expected: {"path": path, "matchesObservedTarget": True, "targetFollowed": False}):
            result = N.collect()
        self.assertEqual(result["status"], "known-files-projected-review-required")
        for flag in ("includedFilesRead", "certificateOrKeyFilesRead", "nginxExecuted", "mutationsExecuted", "loadedConfigurationVerified", "routingConflictsResolved", "renewalOwnershipVerified", "deploymentReady"):
            self.assertIs(result[flag], False)

    def test_unexpected_link_target_and_output_limit_are_explicit(self):
        with mock.patch.object(N, "read_config", return_value=b'server_name staging.fcztcx.com;'), \
             mock.patch.object(N, "enabled_link", return_value={"matchesObservedTarget": False}):
            result = N.collect(); self.assertEqual(len(result["errors"]), 2)
            with mock.patch.object(N, "OUTPUT_LIMIT", 1):
                result = N.collect(); self.assertEqual(result["files"], []); self.assertEqual(result["status"], "projection-output-rejected")

    def test_invalid_path_and_expired_deadline_do_not_open_files(self):
        with mock.patch.object(N.os, "open", side_effect=AssertionError("file open")):
            with self.assertRaises(N.ConfigError): N.read_config('/etc/shadow', time.monotonic() + 1)
            with mock.patch.object(N.sys, "platform", "linux"):
                with self.assertRaisesRegex(N.ConfigError, "DEADLINE"): N.read_config(N.CONFIG_FILES[0], 0)


@unittest.skipUnless(sys.platform == "linux" and os.geteuid() == 0, "isolated Linux root file checks")
class LinuxFiles(unittest.TestCase):
    def setUp(self):
        if os.environ.get("IDO_NGINX_TMPFS_TEST") != "1": self.skipTest("explicit private /etc tmpfs required")
        self.assertTrue(any(row.split()[4] == '/etc' and ' - tmpfs ' in row for row in Path('/proc/self/mountinfo').read_text().splitlines()))
        self.base = Path('/etc/nginx'); self.assertFalse(self.base.exists()); self.base.mkdir(mode=0o755)
        (self.base/'sites-available').mkdir(); (self.base/'sites-enabled').mkdir()
        for path in N.CONFIG_FILES:
            Path(path).write_bytes(b'server { listen 443 ssl; server_name staging.fcztcx.com; }\n'); Path(path).chmod(0o644)
        for path, target in N.ENABLED_LINKS.items(): Path(path).symlink_to(target)

    def tearDown(self):
        if not hasattr(self, 'base'): return
        # All names are inside the explicitly verified private tmpfs fixture.
        for directory in (self.base/'sites-enabled', self.base/'sites-available'):
            for path in directory.iterdir(): path.unlink()
            directory.rmdir()
        for path in self.base.iterdir(): path.unlink()
        self.base.rmdir()

    def test_actual_three_file_read_and_exact_symlink_metadata(self):
        result = N.collect(); self.assertEqual(result['errors'], []); self.assertEqual(len(result['files']), 3)
        self.assertTrue(all(row['matchesObservedTarget'] for row in result['enabledLinks']))

    def test_actual_link_fifo_hardlink_and_unsafe_modes_rejected(self):
        path = Path(N.CONFIG_FILES[0]); original = path.read_bytes()
        for kind in ('symlink', 'fifo', 'hardlink', 'writable', 'owner', 'large'):
            if path.exists() or path.is_symlink(): path.unlink()
            if kind == 'symlink': path.symlink_to('/etc/shadow')
            elif kind == 'fifo': os.mkfifo(path)
            else:
                path.write_bytes(original); path.chmod(0o644)
                if kind == 'hardlink': os.link(path, self.base/'alias')
                if kind == 'writable': path.chmod(0o666)
                if kind == 'owner': os.chown(path, 65534, 65534)
                if kind == 'large': path.write_bytes(b'x' * (N.FILE_LIMIT + 1))
            with self.subTest(kind=kind), self.assertRaises(Exception): N.read_config(str(path), time.monotonic() + 2)
            if (self.base/'alias').exists(): (self.base/'alias').unlink()

    def test_actual_permission_change_during_read_is_rejected(self):
        path = Path(N.CONFIG_FILES[0]); original = N.os.read; changed = False
        def mutate(handle, amount):
            nonlocal changed
            raw = original(handle, amount)
            if raw and not changed: changed = True; path.chmod(0o600)
            return raw
        with mock.patch.object(N.os, 'read', side_effect=mutate):
            with self.assertRaisesRegex(N.ConfigError, 'CHANGED_DURING_READ'): N.read_config(str(path), time.monotonic() + 2)

    def test_changed_enabled_link_is_not_followed(self):
        path = Path(next(iter(N.ENABLED_LINKS))); path.unlink(); path.symlink_to('/etc/private.key')
        result = N.enabled_link(str(path), N.ENABLED_LINKS[str(path)])
        self.assertFalse(result['matchesObservedTarget']); self.assertIsNone(result['target']); self.assertFalse(result['targetFollowed'])

    def test_directory_permission_and_symlink_replacement_rejected(self):
        path = N.CONFIG_FILES[0]; self.base.chmod(0o777)
        try:
            with self.assertRaisesRegex(N.ConfigError, 'DIRECTORY_UNSAFE'): N.read_config(path, time.monotonic() + 2)
        finally: self.base.chmod(0o755)
        moved = self.base.with_name('nginx-moved'); self.base.rename(moved); self.base.symlink_to(moved, target_is_directory=True)
        try:
            with self.assertRaises(OSError): N.read_config(path, time.monotonic() + 2)
        finally: self.base.unlink(); moved.rename(self.base)


if __name__ == '__main__': unittest.main()
