"""Local flatten tests against a disposable stand-in image (Docker Desktop; never the deployment host).
FLATTEN_TEST_BASE names a local image with node (default ido-mlf-local-parent:latest)."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
BASE = os.environ.get('FLATTEN_TEST_BASE', 'ido-mlf-local-parent:latest')
spec = importlib.util.spec_from_file_location('build_flat', HERE/'build-flat.py'); F = importlib.util.module_from_spec(spec); spec.loader.exec_module(F)


def local_docker(*args, timeout=60):
    result = subprocess.run(['docker', *args], capture_output=True, timeout=timeout)
    if result.returncode: raise ValueError('FLATTEN_COMMAND_FAILED')
    return result.stdout


def build(text, tag):
    with tempfile.TemporaryDirectory() as temp:
        (Path(temp)/'Dockerfile').write_text(text, encoding='utf-8')
        subprocess.run(['docker', 'build', '-q', '-t', tag, temp], check=True, capture_output=True, timeout=600)
    return json.loads(local_docker('image', 'inspect', tag))[0]['Id']


STAND_IN = f"""FROM {BASE}
USER 0:0
RUN mkdir -p /app/flat-test && echo secret > /app/flat-test/key && chown -R 1000:1000 /app/flat-test && chmod 0600 /app/flat-test/key \\
 && chmod 4755 /usr/bin/passwd && ln -sf /app/flat-test/key /app/flat-test/link
RUN echo second > /app/flat-test/two
ENV ODD="a \\$b \\"c\\" \\\\d" PLAIN=1
LABEL "io.ido.test.odd"="x \\"y\\" \\$z"
USER 1000:1000
WORKDIR /app
"""


class FlattenTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        F.docker = local_docker
        cls.source = build(STAND_IN, 'ido-flatten-test-source:local')
        F.ALIAS = 'ido-flatten-test-alias:local'
        subprocess.run(['docker', 'image', 'rm', F.ALIAS], capture_output=True)

    def test_flat_image_is_one_layer_with_identical_files_and_config(self):
        with tempfile.TemporaryDirectory() as temp:
            (Path(temp)/'empty-context').mkdir()
            evidence = F.flatten(self.source, temp)
        source, flat = F.image(self.source), F.image(evidence['flatImage'])
        self.assertGreater(len(source['RootFS']['Layers']), 1); self.assertEqual(len(flat['RootFS']['Layers']), 2)  # The file layer plus WORKDIR's directory layer.
        for key in F.CONFIG_KEYS: self.assertEqual(flat['Config'].get(key), source['Config'].get(key), key)
        self.assertIn('ODD=a $b "c" \\d', flat['Config']['Env'])
        self.assertEqual(flat['Config']['Labels']['io.ido.test.odd'], 'x "y" $z')
        self.assertEqual(flat['Config']['Labels'][F.LABEL], self.source)
        self.assertGreater(evidence['tree']['nonRoot'], 0); self.assertGreater(evidence['tree']['special'], 0)
        print(json.dumps(dict(sourceLayers=evidence['sourceLayers'], tree=evidence['tree'])))

    def test_the_tree_digest_sees_a_changed_mode_owner_or_byte(self):
        with tempfile.TemporaryDirectory() as temp:
            script = Path(temp)/'ido-tree-digest.mjs'; script.write_text(F.TREE_DIGEST, encoding='utf-8')
            base = F.tree(self.source, script)
            for change in ('chmod 0644 /app/flat-test/key', 'chown 1000:1000 /app/flat-test/two', 'echo x >> /app/flat-test/two', 'ln -sfn /etc /app/flat-test/link'):
                with self.subTest(change=change):
                    changed = build(f'FROM ido-flatten-test-source:local\nUSER 0:0\nRUN {change}\nUSER 1000:1000\n', 'ido-flatten-test-changed:local')
                    self.assertNotEqual(F.tree(changed, script)['sha256'], base['sha256'])

    def test_unsupported_configuration_is_refused(self):
        config = dict(F.image(self.source)['Config'], Healthcheck={'Test': ['CMD', 'true']})
        with self.assertRaisesRegex(ValueError, 'FLATTEN_CONFIG_UNSUPPORTED'): F.dockerfile('x', config, self.source)
        config = dict(F.image(self.source)['Config'], Env=['BAD=café'])
        with self.assertRaisesRegex(ValueError, 'FLATTEN_CONFIG_VALUE'): F.dockerfile('x', config, self.source)

    def test_an_occupied_alias_is_refused(self):
        subprocess.run(['docker', 'image', 'tag', BASE, 'ido-flatten-test-occupied:local'], check=True)
        with self.assertRaisesRegex(ValueError, 'FLATTEN_ALIAS_OCCUPIED'): F.alias('ido-flatten-test-occupied:local', self.source)


if __name__ == '__main__':
    unittest.main(verbosity=2)
