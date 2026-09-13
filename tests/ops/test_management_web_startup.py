import copy
import importlib.util
import io
import os
from pathlib import Path
import tarfile
import unittest

ROOT = Path(__file__).resolve().parents[2] / '.tmp/management-check/runtime-management-a510a52-v2'


@unittest.skipUnless(os.environ.get('MANAGEMENT_RUNTIME_DERIVATION_TEST') == 'local-verified-v3', 'explicit candidate required')
class WebStartupTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location('management_startup', ROOT / 'runtime/linux-start.py')
        self.start = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.start)
        self.mount = {'type': 'bind', 'source': '/srv/ido-mobile-candidate-v1/management-20260913-v2/management-web',
            'target': '/candidate-management-web', 'read_only': True, 'bind': {'create_host_path': False}}
        self.service = {'labels': {'io.ido.mobile-candidate-role': 'edge'}, 'volumes': [self.mount]}
        self.container = {'Id': 'a' * 64, 'Mounts': [{'Destination': self.mount['target'],
            'Source': self.mount['source'], 'Type': 'bind', 'RW': False}]}
        self.tamper = False
        self.calls = []

    def command(self, args):
        self.assertEqual(args[:2], ['container', 'cp'])
        self.assertEqual(args[-1], '-')
        prefix = 'a' * 64 + ':/candidate-management-web/'
        self.assertTrue(args[2].startswith(prefix))
        name = args[2][len(prefix):]
        self.calls.append(name)
        raw = (ROOT / 'management-web' / name).read_bytes()
        if self.tamper:
            raw = b'x' + raw[1:]
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode='w') as archive:
            info = tarfile.TarInfo(Path(name).name)
            info.size = len(raw)
            archive.addfile(info, io.BytesIO(raw))
        return out.getvalue()

    def test_real_candidate_files_all_verified_through_supervisor_tar_reader(self):
        result = self.start.inspect_public_mounts(self.command, self.container, self.service, [])
        expected = {p.relative_to(ROOT / 'management-web').as_posix() for p in (ROOT / 'management-web').rglob('*') if p.is_file()}
        self.assertEqual(set(self.calls), expected)
        self.assertEqual(len(result), len(expected))

    def test_tampered_page_rejected_before_start(self):
        self.tamper = True
        with self.assertRaisesRegex(Exception, 'START_MOUNT_FILE_DIGEST'):
            self.start.inspect_public_mounts(self.command, self.container, self.service, [])

    def test_writable_or_wrong_service_mount_rejected(self):
        for service, container in [(dict(self.service, labels={'io.ido.mobile-candidate-role': 'api'}), self.container),
                                    (self.service, dict(self.container, Mounts=[dict(self.container['Mounts'][0], RW=True)]))]:
            with self.assertRaises(Exception):
                self.start.inspect_public_mounts(self.command, container, service, [])
        self.assertEqual(self.calls, [])


if __name__ == '__main__':
    unittest.main()
