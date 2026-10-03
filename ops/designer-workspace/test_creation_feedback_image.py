"""Offline regression of sealed build scope, retention proof and tamper refusal."""
import ast
import copy
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace('.', '_'), HERE / name)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


class CreationImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.prepare = load('prepare-creation-feedback-image.py')
        cls.template = load('creation-feedback-image-template.py')
        cls.raw, cls.parts = cls.prepare.assemble()
        cls.sealed = cls.template.module(cls.raw, 'test_sealed_creation')

    def controller(self):
        return self.template.controller(self.parts)

    def proof(self, source, new):
        return {'status': 'offline-image-verified', 'role': 'api', 'sourceCommit': source,
            'runtimeStarted': False, 'paidCalls': 0, 'files': 523, 'databaseWrites': 0,
            'schemaChecksum': 'cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd',
            'workspaceSchemaChecksum': '1be4164f38413ae82b419176637fecb0f94dc6684f0e5a67452856dccef136c3',
            'workspaceOperatorVerified': True,
            'savedWorkSchemaChecksum': '56cae040c33925a6144e8472c990c21f1c67f799c40a5fa3737aaa487118fe57',
            'savedWorkOperatorVerified': True, **({'creationAdmissionVerified': True} if new else {})}

    def test_sealed_inputs_roundtrip_without_execution(self):
        self.assertEqual(self.sealed.unpack(), self.parts)
        self.assertEqual(self.prepare.assemble()[0], self.raw)

    def test_tamper_stops_before_build(self):
        sealed = self.template.module(self.raw, 'tampered')
        first = next(iter(sealed.SEALED))
        sealed.SEALED[first]['sha256'] = '0' * 64
        with self.assertRaisesRegex(ValueError, 'SEALED_SOURCE_CHANGED'):
            sealed.unpack()

    def test_build_surface_has_no_activation_or_database_controller(self):
        update = self.controller()
        for name in ('run', 'control', 'configure_database', 'configure_switch', 'read_image'):
            self.assertFalse(hasattr(update, name), name)
        self.assertEqual(set(n.name for n in ast.parse(self.parts['build.py']).body
                             if isinstance(n, ast.FunctionDef)),
            {'require', 'sha', 'canonical', 'module', 'builder', 'protected_directory', 'live_parents', 'build'})
        self.assertFalse(any(n.startswith(('control', 'trust', 'rollout')) for n in self.parts))

    def test_bound_to_current_runtime_and_three_source_changes(self):
        update = self.controller()
        self.assertEqual(update.SOURCE, self.prepare.SOURCE)
        self.assertEqual(update.BASE_SOURCE, self.prepare.BASE)
        self.assertEqual(str(update.BUILD_ROOT).replace('\\', '/'), self.prepare.BINDINGS['BUILD_ROOT'])
        self.assertEqual(update.IMAGES, self.prepare.BINDINGS['IMAGES'])
        dockerfile = self.parts['build/api/Dockerfile'].decode()
        self.assertTrue(dockerfile.startswith('FROM ido-workspace-api-base:' + self.prepare.SOURCE[:12] + '\n'))
        self.assertEqual(dockerfile.count('COPY '), 5)
        self.assertNotIn('npm', dockerfile)
        inventory = json.loads(self.parts['build/api/designer-flow-source.json'])
        for name in self.prepare.FILES:
            self.assertEqual(inventory['patches'][name], self.prepare.pin(self.parts['build/api/' + name]))
        verifier = self.parts['build/api/verify-api.mjs'].decode()
        self.assertIn("found.size === 523", verifier)
        self.assertIn("creationAdmissionVerified: true", verifier)
        self.assertIn("savedWorkOperatorVerified: true", verifier)

    def test_both_old_and_new_require_retained_schema_proofs(self):
        update = self.controller()
        builder = update.builder(self.parts)
        for new, source in ((False, update.BASE_SOURCE), (True, update.SOURCE)):
            good = self.proof(source, new)
            calls = []
            builder.docker = lambda args: calls.append(args) or SimpleNamespace(stdout=json.dumps(good))
            self.assertEqual(builder.proof('api', 'sha256:' + '1' * 64, source, new), good)
            self.assertIn('--network=none', calls[0])
            self.assertIn('--read-only', calls[0])
            self.assertIn('--pull=never', calls[0])
            for key in ('savedWorkSchemaChecksum', 'savedWorkOperatorVerified',
                        'workspaceSchemaChecksum', 'workspaceOperatorVerified'):
                with self.subTest(new=new, missing=key):
                    bad = {k: v for k, v in good.items() if k != key}
                    builder.docker = lambda args: SimpleNamespace(stdout=json.dumps(bad))
                    with self.assertRaises(ValueError):
                        builder.proof('api', 'sha256:' + '1' * 64, source, new)

    def test_new_image_needs_actual_admission_verifier(self):
        update = self.controller()
        builder = update.builder(self.parts)
        builder.docker = lambda args: SimpleNamespace(stdout=json.dumps(self.proof(update.SOURCE, False)))
        with self.assertRaisesRegex(ValueError, 'CREATION_ADMISSION_PROOF'):
            builder.proof('api', 'sha256:' + '1' * 64, update.SOURCE, True)

    def test_wrong_source_or_nonzero_side_effects_fail(self):
        update = self.controller()
        builder = update.builder(self.parts)
        for key, value in (('sourceCommit', 'wrong'), ('runtimeStarted', True),
                           ('databaseWrites', 1), ('paidCalls', 1), ('files', 522)):
            with self.subTest(key=key):
                bad = {**self.proof(update.SOURCE, True), key: value}
                builder.docker = lambda args: SimpleNamespace(stdout=json.dumps(bad))
                with self.assertRaises(ValueError):
                    builder.proof('api', 'image', update.SOURCE, True)

    def test_live_parent_change_is_rejected(self):
        update = self.controller()
        builder = update.builder(self.parts)
        builder.docker = lambda args: SimpleNamespace(stdout=json.dumps({
            'image': 'wrong', 'running': True, 'deployment': update.ID, 'role': 'api'}))
        with self.assertRaisesRegex(ValueError, 'LIVE_PARENT_CHANGED'):
            update.live_parents(builder)

    def test_delivery_hash_file_inventory_and_scope(self):
        update = self.controller()
        builder = update.builder(self.parts)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, raw in self.parts.items():
                if name.startswith('build/'):
                    path = root / name.removeprefix('build/')
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(raw)
            delivery = builder.verify_delivery(root, update.DELIVERY_SHA)
            self.assertEqual(set(delivery['roles']), {'api'})
            with self.assertRaisesRegex(ValueError, 'DELIVERY_DIGEST'):
                builder.verify_delivery(root, '0' * 64)
            source = root / 'api' / self.prepare.FILES[0]
            source.write_bytes(source.read_bytes() + b'\n')
            with self.assertRaisesRegex(ValueError, 'DELIVERY_FILE_DIGEST'):
                builder.verify_delivery(root, update.DELIVERY_SHA)

    def test_extra_file_is_refused(self):
        update = self.controller()
        builder = update.builder(self.parts)
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name, raw in self.parts.items():
                if name.startswith('build/'):
                    path = root / name.removeprefix('build/')
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(raw)
            (root / 'unreviewed.txt').write_text('extra')
            with self.assertRaisesRegex(ValueError, 'DELIVERY_FILES'):
                builder.verify_delivery(root, update.DELIVERY_SHA)

    def test_entry_cannot_run_on_wrong_host(self):
        with patch.object(self.template.sys, 'platform', 'win32'), patch('builtins.print') as output:
            self.assertEqual(self.template.main(), 1)
        self.assertEqual(json.loads(output.call_args.args[0])['code'], 'WRONG_HOST')

    def test_run_reports_build_not_deployment(self):
        update = self.controller()
        calls = []
        update.build = lambda parts: calls.append(parts) or 'sha256:' + '1' * 64
        with patch.object(self.template, 'controller', return_value=update):
            result = self.template.run(self.parts)
        self.assertEqual(calls, [self.parts])
        self.assertEqual(result['status'], 'creation-feedback-image-ready-not-deployed')
        for key in ('paidCalls', 'mobileBuilds', 'servicesRestarted', 'databaseWrites'):
            self.assertEqual(result[key], 0)
        self.assertFalse(result['runtimeSwitched'])


if __name__ == '__main__':
    unittest.main()
