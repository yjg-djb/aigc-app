"""Actual local Docker projection check; inspect only, no host or container creation."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest

SPEC = importlib.util.spec_from_file_location('host_image_audit_docker_subject', Path(__file__).with_name('host-image-audit.py'))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
DOCKER = 'C:/Program Files/Docker/Docker/resources/bin/docker.exe'
CONTEXT = 'desktop-linux'
IMAGES = {
    'apiImage': 'sha256:81da1e016fa023680dc196d2244b721b4c73668e6d90ae5c90ac914498b9018b',
    'apiParentImage': 'sha256:b69861eda1f690e05f19cdcfaa86c15ac6d957cc1524e49301b435f5a22cd6be',
    'agentImage': 'sha256:d941a9381beb577a2af1aeb70ecf5240ab8d6f0015bdd7397ea187fe7dc3aed4',
    'agentParentImage': 'sha256:6150054cdfc79f69e02bf16c6eda63987e918abed734f350ed1f896820d133af',
}


@unittest.skipUnless(sys.platform == 'win32', 'Local Docker Desktop Windows fixture only; no host fallback.')
class ActualDockerProjectionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.env = os.environ.copy()
        for key in ('DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH', 'BUILDX_BUILDER', 'BUILDKIT_HOST'):
            cls.env.pop(key, None)
        result = subprocess.run([DOCKER, 'context', 'inspect', CONTEXT], env=cls.env, capture_output=True, timeout=30)
        if result.returncode:
            raise RuntimeError('LOCAL_DOCKER_CONTEXT_UNAVAILABLE')
        rows = json.loads(result.stdout)
        if type(rows) is not list or len(rows) != 1:
            raise RuntimeError('LOCAL_DOCKER_CONTEXT_SHAPE')
        value = M.decode(json.dumps(rows[0]).encode())
        if value['Endpoints']['docker']['Host'] != 'npipe:////./pipe/dockerDesktopLinuxEngine':
            raise RuntimeError('LOCAL_DOCKER_CONTEXT_REQUIRED')
        cls.calls = []

    def local_read(self, kind, target=None):
        command = M.command_args(kind, target)
        self.assertEqual(command[:3], list(M.DOCKER))
        args = [DOCKER, '--context', CONTEXT, *command[3:]]
        result = subprocess.run(args, env=self.env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                stderr=subprocess.DEVNULL, timeout=30)
        self.assertEqual(result.returncode, 0, 'LOCAL_PROJECTED_INSPECT_FAILED')
        self.assertLessEqual(len(result.stdout), M.MAX_OUTPUT)
        self.calls.append((kind, target, result.returncode))
        return result.stdout

    def test_actual_version_info_projection(self):
        value = M.project_engine(self.local_read('version'), self.local_read('info'))
        self.assertTrue(value['storageMetadataSupported'])
        self.assertEqual(value['imageStore'], 'containerd-snapshotter')
        self.assertFalse(value['archiveFormatVerified'])
        print(json.dumps(dict(testEvidence='local-docker-metadata-not-host', engine=value), sort_keys=True))

    def test_actual_images_config_optional_fields_and_parent_layers(self):
        public, layers = {}, {}
        for key, identifier in IMAGES.items():
            public[key], layers[key] = M.project_image(self.local_read('image', identifier), identifier)
        api = M.parent_relation(layers['apiImage'], layers['apiParentImage'], 2)
        agent = M.parent_relation(layers['agentImage'], layers['agentParentImage'])
        self.assertEqual((api['currentLayers'], api['parentLayers']), (41, 39))
        self.assertEqual((agent['currentLayers'], agent['parentLayers']), (3, 1))
        self.assertTrue(all(value['config']['supportedForBoundedArchive'] for value in public.values()))
        print(json.dumps(dict(testEvidence='local-cached-image-projection-not-host', images=public,
                              relationships={'api': api, 'agent': agent}, containersCreated=0, archivesSaved=0), sort_keys=True))


if __name__ == '__main__':
    unittest.main()

