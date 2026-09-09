"""Pinned derivation and actual loopback transport checks; no sealed files change."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
SCRIPTS = ROOT / 'ops/mobile-login-theme/scripts'
RELEASE = ROOT / '.tmp/login-theme-20260909/candidate-update/package/release/34bcd68236c945dcaa6c181b1d505867'


def load(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    result = importlib.util.module_from_spec(spec); spec.loader.exec_module(result)
    return result


class EdgeResponseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.repair = load(SCRIPTS / 'repair-edge-response.py', 'edge_repair')
        cls.original = (RELEASE / 'remote-edge.mjs').read_bytes()
        cls.derived = cls.repair.derive(cls.original)

    def test_only_pinned_original_bytes_are_accepted(self):
        for raw in (self.original + b'\n', self.original.replace(b'1048576', b'2048576', 1), self.derived, bytearray(self.original)):
            with self.subTest(kind=type(raw).__name__):
                with self.assertRaisesRegex(ValueError, '^EDGE_RESPONSE_SOURCE_MISMATCH$'): self.repair.derive(raw)

    def test_every_fragment_must_match_exactly_once(self):
        with patch.object(self.repair, 'REPLACEMENTS', ((b'not-in-sealed-source', b'x'),)):
            with self.assertRaisesRegex(ValueError, '^EDGE_RESPONSE_FRAGMENT_MISMATCH$'): self.repair.derive(self.original)

    def test_request_limits_and_nonmatching_response_default_are_preserved(self):
        self.assertIn(b'const responseLimit = loginImageResponse ? 1447803 : 1048576;', self.derived)
        for fragment in (b'if (Number(request$1.headers["content-length"] ?? 0) > 1048576)', b'if (bytes > 1048576)'):
            self.assertEqual(self.original.count(fragment), 1)
            self.assertEqual(self.derived.count(fragment), 1)
        self.assertEqual(hashlib.sha256(self.original).hexdigest(), self.repair.SOURCE_SHA256)
        self.assertEqual((RELEASE / 'remote-edge.mjs').read_bytes(), self.original)

    def test_real_https_edge_to_http_upstream(self):
        tls = load(ROOT / 'tests/ops/tls_fixtures.py', 'edge_synthetic_tls').generate()['cases']['good']
        png = (RELEASE / 'ido-login-reference.png').read_bytes()
        self.assertEqual(len(png), self.repair.IMAGE_BYTES)
        self.assertEqual(hashlib.sha256(png).hexdigest(), self.repair.IMAGE_SHA256)
        node = shutil.which('node')
        if node is None:
            node = str(Path(sys.executable).parents[1] / 'node/bin/node.exe')
        payload = json.dumps({'original': self.original.decode(), 'derived': self.derived.decode(),
                              'png': base64.b64encode(png).decode('ascii'), 'tls': tls}).encode()
        result = subprocess.run([node, '--experimental-vm-modules', str(SCRIPTS / 'test-edge-response-http.mjs')],
                                input=payload, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60, check=False)
        self.assertEqual(result.returncode, 0, result.stderr.decode('utf-8', 'replace')[:4096])
        report = json.loads(result.stdout)
        self.assertEqual(report['status'], 'edge-response-http-integration-passed')
        self.assertEqual(len(report['checks']), 15)
        print(json.dumps(report), flush=True)


if __name__ == '__main__': unittest.main(verbosity=2)
