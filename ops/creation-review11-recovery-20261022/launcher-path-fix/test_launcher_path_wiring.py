"""Real published template/toolkit-manifest wiring, with no host operations."""
import copy
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import unittest
from types import SimpleNamespace

from launcher_wiring_fixture import public_files, KEY, BEFORE, canonical, pin
from test_release_controller import Fixture, M

HERE = Path(__file__).resolve().parent
REPO = Path(os.environ['REVIEW11_TEST_REPO'])
boundary_path = REPO / 'ops/creation-review11-release-20261021/review11-database-containment.py'
spec = importlib.util.spec_from_file_location('real_wiring_boundary', boundary_path)
B = importlib.util.module_from_spec(spec); sys.modules[spec.name] = B; spec.loader.exec_module(B)


class LauncherWiringTests(unittest.TestCase):
    def test_real_public_template_and_toolkit_manifest_accept_deployed_release_path(self):
        files, pins = public_files()
        runtime = M.maintenance_runtime(B, files, pins, 'a' * 64, 'b' * 32)
        self.assertEqual(runtime.launcher_path, BEFORE + '/' + KEY)
        self.assertEqual(runtime.launcher_sha256, '14cad8a0ea5ba50f78375c30b69d7537b226c49a40a0995438231a6ff3ed76f2')
        self.assertTrue(runtime.verify())
        self.assertNotIn('runtime-public/service-start.sh', files)

    def test_original_wrong_argument_is_rejected_by_real_boundary(self):
        files, pins = public_files()
        with self.assertRaises(B.BoundaryRefused):
            B.FixedRuntime.from_bytes(files['runtime/linux-runtime-template.json'], pins['templateSha256'],
                files[KEY], pin(files[KEY])['sha256'], BEFORE + '/runtime-public/service-start.sh', 'a'*64, 'b'*32)

    def test_construct_calls_real_boundary_with_exact_authenticated_launcher(self):
        f = Fixture(); self.addCleanup(f.close)
        files, pins = public_files(); f.host.prepared.parent_files = files
        seen = []
        class Boundary:
            def __init__(self, runtime, *args):
                seen.append(runtime)
                self.runtime = runtime
            def verify_released(self): return True
        f.controller.m['boundary'] = SimpleNamespace(FixedRuntime=B.FixedRuntime, DatabaseBoundary=Boundary,
                                                    DockerReadOnly=lambda: None)
        f.controller.plan = {'parentManifestSha256': pins['manifestSha256'], 'parentTemplateSha256': pins['templateSha256'],
                             'scopeSha256':'a'*64, 'executionId':'b'*32}
        f.controller._construct_databases()
        self.assertEqual(len(seen), 1)
        self.assertEqual(seen[0].launcher_path, BEFORE + '/' + KEY)
        self.assertTrue(seen[0].verify())
        self.assertNotIn('takeover', f.calls)

    def test_path_failure_is_caught_before_folder_or_business_stop(self):
        for mutation in ('missing-deployed', 'wrong-manifest-row', 'wrong-launcher-row', 'wrong-db-mount'):
            with self.subTest(mutation=mutation):
                f = Fixture(); self.addCleanup(f.close)
                files, pins = public_files()
                if mutation == 'missing-deployed':
                    files['runtime-public/service-start.sh'] = files.pop(KEY)
                elif mutation == 'wrong-manifest-row':
                    manifest=json.loads(files['ai-deployment-manifest.json'])
                    manifest['files'][KEY]['sha256']='f'*64
                    files['ai-deployment-manifest.json']=canonical(manifest)
                    pins['manifestSha256']=pin(files['ai-deployment-manifest.json'])['sha256']
                else:
                    template=json.loads(files['runtime/linux-runtime-template.json'])
                    if mutation == 'wrong-launcher-row':
                        next(v for v in template['launchers'] if v['name']=='service-start.sh')['sha256']='f'*64
                    else:
                        row=next(v for v in template['compose']['services']['identity-db']['volumes'] if v['target']=='/candidate-start.sh')
                        row['source']=BEFORE+'/runtime-public/service-start.sh'
                    files['runtime/linux-runtime-template.json']=canonical(template)
                    pins['templateSha256']=pin(files['runtime/linux-runtime-template.json'])['sha256']
                    manifest=json.loads(files['ai-deployment-manifest.json'])
                    manifest['newTemplateSha256']=pins['templateSha256']
                    manifest['files']['runtime/linux-runtime-template.json']=pin(files['runtime/linux-runtime-template.json'])
                    files['ai-deployment-manifest.json']=canonical(manifest)
                    pins['manifestSha256']=pin(files['ai-deployment-manifest.json'])['sha256']
                f.host.prepared.parent_files=files
                f.modules['runtime'].PINS['before']=pins
                # Real pure parser; constructors that touch the host must not run.
                f.controller.m['boundary']=SimpleNamespace(FixedRuntime=B.FixedRuntime)
                out=f.controller.run()
                self.assertEqual(out['status'], 'refused-before-business-stop')
                self.assertEqual(out['failedPhase'], 'public-runtime')
                self.assertFalse(f.root.exists())
                self.assertNotIn('intent',f.calls)
                self.assertNotIn('close-entry',f.calls)
                self.assertNotIn('takeover',f.calls)

    def test_manifest_or_template_pin_change_cannot_be_followed(self):
        for key in ('ai-deployment-manifest.json', 'runtime/linux-runtime-template.json', KEY):
            files, pins=public_files(); files[key]+=b'\n'
            with self.assertRaises(M.ControllerRefused):
                M.maintenance_runtime(B, files, pins, 'a'*64, 'b'*32)


if __name__ == '__main__':
    unittest.main()
