"""Execute the hook with isolated stubs on POSIX; no real nginx/systemctl calls."""
import os
from pathlib import Path
import shlex
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
LINEAGE = "/etc/letsencrypt/live/ido-production-api"
DOMAIN = "api.fcztcx.com"


class RenewalHookTests(unittest.TestCase):
    def setUp(self):
        if os.name != "posix":
            raise RuntimeError("Run in the isolated Linux test container; tests must not be skipped")
        self.temporary = tempfile.TemporaryDirectory(prefix="ido-renewal-hook-")
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.log = self.root / "calls.log"
        self.template = (HERE / "api-renewal-deploy-hook.sh.in").read_text(encoding="utf-8")
        self.env = {
            "PATH": "/usr/bin:/bin",
            "RENEWED_LINEAGE": LINEAGE,
            "RENEWED_DOMAINS": DOMAIN,
            "HOOK_TEST_LOG": str(self.log),
            "HOOK_TEST_HOST": "fixture-host",
            "HOOK_TEST_HOST_EXIT": "0",
            "HOOK_TEST_NGINX_EXIT": "0",
            "HOOK_TEST_RELOAD_EXIT": "0",
        }
        for command, absolute, reply in (
            ("hostname", "/usr/bin/hostname", 'printf "%s\\n" "$HOOK_TEST_HOST"\nexit "$HOOK_TEST_HOST_EXIT"'),
            ("nginx", "/usr/sbin/nginx", 'exit "$HOOK_TEST_NGINX_EXIT"'),
            ("systemctl", "/usr/bin/systemctl", 'exit "$HOOK_TEST_RELOAD_EXIT"'),
        ):
            stub = self.root / command
            stub.write_text('#!/bin/sh\nprintf "' + command + ':%s\\n" "$*" >> "$HOOK_TEST_LOG"\n' + reply + '\n', encoding="utf-8")
            stub.chmod(0o700)
            self.assertEqual(self.template.count(absolute), 1)
            self.template = self.template.replace(absolute, shlex.quote(str(stub)))

    def invoke(self, *, bound=True, **changes):
        env = dict(self.env, **changes)
        # Only the executable assignment is rendered; comments retain the placeholder warning.
        script = self.template.replace("EXPECTED_HOST='@@EXPECTED_HOST@@'", "EXPECTED_HOST='fixture-host'") if bound else self.template
        path = self.root / "hook.sh"
        path.write_text(script, encoding="utf-8")
        result = subprocess.run(["/bin/sh", str(path)], capture_output=True, text=True, env=env, timeout=5)
        calls = self.log.read_text(encoding="utf-8").splitlines() if self.log.exists() else []
        return result, calls

    def test_unbound_target_is_refused_before_any_command(self):
        result, calls = self.invoke(bound=False)
        self.assertEqual(result.returncode, 78)
        self.assertIn("IDO_API_CERT_HOOK_UNBOUND_HOST", result.stderr)
        self.assertEqual(calls, [])

    def test_other_lineage_skips_without_commands_even_unbound(self):
        result, calls = self.invoke(bound=False, RENEWED_LINEAGE="/etc/letsencrypt/live/fcztcx-official")
        self.assertEqual(result.returncode, 0)
        self.assertIn("IDO_API_CERT_HOOK_SKIPPED_OTHER_LINEAGE", result.stderr)
        self.assertEqual(calls, [])

    def test_target_lineage_rejects_missing_or_extra_domains(self):
        for domains in ("", "staging.fcztcx.com", DOMAIN + " staging.fcztcx.com", DOMAIN + "\n"):
            with self.subTest(domains=domains):
                result, calls = self.invoke(RENEWED_DOMAINS=domains)
                self.assertEqual(result.returncode, 64)
                self.assertIn("IDO_API_CERT_HOOK_REFUSED_DOMAINS", result.stderr)
                self.assertEqual(calls, [])

    def test_wrong_host_stops_before_nginx(self):
        result, calls = self.invoke(HOOK_TEST_HOST="different-host")
        self.assertEqual(result.returncode, 78)
        self.assertIn("IDO_API_CERT_HOOK_REFUSED_HOST", result.stderr)
        self.assertEqual(calls, ["hostname:-s"])

    def test_failed_host_read_stops_before_nginx(self):
        result, calls = self.invoke(HOOK_TEST_HOST_EXIT="1")
        self.assertEqual(result.returncode, 1)
        self.assertIn("IDO_API_CERT_HOOK_HOST_READ_FAILED", result.stderr)
        self.assertEqual(calls, ["hostname:-s"])

    def test_nginx_test_failure_never_reloads(self):
        result, calls = self.invoke(HOOK_TEST_NGINX_EXIT="1")
        self.assertEqual(result.returncode, 1)
        self.assertIn("IDO_API_CERT_HOOK_NGINX_TEST_FAILED_NO_RELOAD", result.stderr)
        self.assertEqual(calls, ["hostname:-s", "nginx:-t"])

    def test_reload_failure_is_nonzero_after_valid_configuration(self):
        result, calls = self.invoke(HOOK_TEST_RELOAD_EXIT="1")
        self.assertEqual(result.returncode, 1)
        self.assertIn("IDO_API_CERT_HOOK_RELOAD_FAILED", result.stderr)
        self.assertNotIn("IDO_API_CERT_HOOK_RELOADED", result.stdout)
        self.assertEqual(calls, ["hostname:-s", "nginx:-t", "systemctl:reload nginx"])

    def test_correct_lineage_host_and_domains_test_before_reload(self):
        result, calls = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.strip(), "IDO_API_CERT_HOOK_RELOADED")
        self.assertEqual(calls, ["hostname:-s", "nginx:-t", "systemctl:reload nginx"])


if __name__ == "__main__":
    unittest.main()
