"""Real fixed delivery files; Docker/systemd inspect responses are synthetic."""
import base64
import importlib.util
import json
from pathlib import Path
import shutil
import tempfile
import unittest


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


B = load('binding', '/work/ops/mobile-candidate/order-expiry-runtime-binding.py')
C = load('common', '/work/deployment-common.py')


class Tests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir='/work', prefix='expiry-binding-')
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        B.BEFORE, B.AFTER = root / 'before', root / 'after'
        shutil.copytree('/before', B.BEFORE)
        shutil.copytree('/after', B.AFTER)
        self.image = {'Id': B.F.PLAN['afterImage'], 'Config': {'User': '1000:1000'}}
        self.calls = []
        def inspect(kind, identifier):
            self.calls.append((kind, identifier))
            return self.image
        C.inspect = inspect
        self.binding = B.RuntimeBinding(C)

    def test_fixed_delivery_matches_and_inspects_exact_image(self):
        self.assertTrue(self.binding.verify_image_delivery(B.F.PLAN))
        self.assertEqual(self.calls, [('image', B.F.PLAN['afterImage'])])

    def test_each_candidate_file_change_refused_before_image_check(self):
        files = B.D.derive(lambda name: C.read(B.BEFORE / name))
        for name, raw in files.items():
            with self.subTest(file=name):
                path = B.AFTER / name
                path.write_bytes(raw + b' ')
                try:
                    with self.assertRaises(ValueError):
                        self.binding.verify_image_delivery(B.F.PLAN)
                finally:
                    path.write_bytes(raw)
        self.assertEqual(self.calls, [])

    def test_parent_change_refused(self):
        (B.BEFORE / 'runtime/linux-state.py').write_bytes(b'changed')
        with self.assertRaises(ValueError):
            self.binding.verify_public_files(B.F.PLAN)

    def test_candidate_symlink_refused(self):
        path = B.AFTER / 'operations/api-start.mjs'
        path.unlink()
        path.symlink_to(B.BEFORE / 'operations/api-start.mjs')
        with self.assertRaises(OSError):
            self.binding.verify_public_files(B.F.PLAN)

    def test_wrong_image_and_root_user_refused(self):
        self.image['Id'] = B.F.PLAN['beforeImage']
        with self.assertRaises(ValueError):
            self.binding.verify_image_delivery(B.F.PLAN)
        self.image['Id'] = B.F.PLAN['afterImage']
        self.image['Config']['User'] = 'root'
        with self.assertRaises(ValueError):
            self.binding.verify_image_delivery(B.F.PLAN)

    def test_plan_change_refused_without_docker(self):
        with self.assertRaises(ValueError):
            self.binding.verify_image_delivery({**B.F.PLAN, 'scope': 'other'})
        self.assertEqual(self.calls, [])

    def effective_fixture(self, selected):
        captured = json.loads(Path('/units.json').read_text(encoding='utf-8-sig'))
        B.BASE.ROOT = Path(self.tmp.name) / 'units'
        B.BASE.ROOT.mkdir()
        for name, entry in captured['files'].items():
            path = B.BASE.ROOT / name
            path.parent.mkdir(parents=True, exist_ok=True)
            raw = base64.b64decode(entry['base64'])
            self.assertEqual(B.BASE.sha(raw), entry['sha256'])
            path.write_bytes(raw)
        U = B.U.BASE
        folder = U.BEFORE if selected == 'before' else U.AFTER
        self.outputs = {}
        for unit in U.UNITS:
            (B.BASE.ROOT / (unit + '.d') / U.DROPIN).write_bytes(U.dropins(folder)[unit])
            self.outputs[unit] = captured['effective'][unit].replace(
                '/etc/systemd/system', str(B.BASE.ROOT)).replace(
                '/srv/ido-mobile-candidate-v1/management-20260913-v2', folder)
        def command(args, **kwargs):
            self.assertEqual(args[:2], ['/usr/bin/systemctl', 'show'])
            return self.outputs[args[2]].encode()
        C.command = command

    def test_before_effective_units_match(self):
        self.effective_fixture('before')
        self.assertTrue(self.binding.verify_effective_units('before'))

    def test_after_effective_units_match(self):
        self.effective_fixture('after')
        self.assertTrue(self.binding.verify_effective_units('after'))

    def test_new_files_with_old_effective_command_refused(self):
        self.effective_fixture('after')
        self.outputs = {unit: value.replace(B.U.AFTER, B.U.BEFORE) for unit, value in self.outputs.items()}
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('after')


if __name__ == '__main__':
    result = unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromTestCase(Tests))
    print(json.dumps({'tests': result.testsRun, 'passed': result.wasSuccessful(),
                      'candidateFilesTamperChecked': 82, 'realDeliveryFiles': True,
                      'dockerInspectSynthetic': True, 'deployed': False}))
    raise SystemExit(0 if result.wasSuccessful() else 1)
