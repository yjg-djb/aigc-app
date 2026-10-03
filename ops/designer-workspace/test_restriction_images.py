"""Build-only delivery checks using local bytes and isolated temporary folders."""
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


class RestrictionImageTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.prepare = load('prepare-restriction-images.py')
        cls.template = load('restriction-images-template.py')
        cls.raw, cls.parts = cls.prepare.assemble()
        cls.config = json.loads(cls.parts['config.json'])

    def proof(self, role, new):
        cfg = self.config
        entry = cfg['roles'][role]
        result = {'status': 'offline-image-verified', 'role': role,
            'sourceCommit': cfg['sourceCommit'] if new else entry['baselineCommit'],
            'runtimeStarted': False, 'paidCalls': 0,
            'files': entry['newFiles' if new else 'parentFiles']}
        if role == 'api':
            result.update(databaseWrites=0, schemaChecksum=cfg['generationChecksum'],
                workspaceSchemaChecksum=cfg['workspaceChecksum'], workspaceOperatorVerified=True,
                savedWorkSchemaChecksum=cfg['savedWorkChecksum'], savedWorkOperatorVerified=True)
        if new:
            result['restrictionSimplificationVerified'] = True
            if role == 'api':
                result.update(inputPolicyVersion='2026-10-03-v7',
                    outputReviewSchemaChecksum=cfg['outputReviewChecksum'], outputReviewOperatorVerified=True)
            else:
                result.update(qualityAdvisoryVerified=True, legacyDtoCompatible=True)
        return result

    def test_sealed_roundtrip_and_repeatable_source(self):
        sealed = self.template.module(self.raw, 'sealed_restrictions')
        self.assertEqual(sealed.unpack(), self.parts)
        self.assertEqual(self.prepare.assemble()[0], self.raw)

    def test_tampered_payload_refused_before_execution(self):
        sealed = self.template.module(self.raw, 'tampered_restrictions')
        sealed.SEALED['offline-build.py']['sha256'] = '0' * 64
        with self.assertRaisesRegex(ValueError, 'SEALED_SOURCE_CHANGED'):
            sealed.unpack()

    def test_exact_business_and_auxiliary_inventory(self):
        api = json.loads(self.parts['build/api/designer-flow-source.json'])
        agent = json.loads(self.parts['build/agent/designer-flow-source.json'])
        for role, paths, manifest in (('api', self.prepare.API_FILES, api),
            ('agent', self.prepare.AGENT_FILES, agent)):
            self.assertEqual(manifest['sourceCommit'], self.prepare.SOURCE)
            for name in paths:
                self.assertEqual(manifest['patches'][name], self.prepare.pin(self.parts['build/' + role + '/' + name]))
            dockerfile = self.parts['build/' + role + '/Dockerfile'].decode()
            self.assertTrue(dockerfile.startswith('FROM ido-workspace-' + role + '-base:' + self.prepare.SOURCE[:12]))
            self.assertNotIn('pip install', dockerfile)
            self.assertNotIn('npm', dockerfile)
        self.assertEqual(len(self.prepare.API_FILES), 17)
        self.assertEqual(len(self.prepare.AGENT_FILES), 25)
        self.assertIn('build/api/ops/designer-workspace/output-review-operation.mjs', self.parts)
        for name in ('image_generation.py.txt', 'presentation.py.txt'):
            self.assertIn('build/agent/quality-dto-baseline/' + name, self.parts)

    def test_no_schema_or_switch_controller_bundled(self):
        self.assertEqual({name for name in self.parts if not name.startswith('build/')},
                         {'config.json', 'stage-support.py', 'offline-build.py'})
        for name in ('apply', 'install', 'recover', 'switch', 'control'):
            self.assertFalse(hasattr(self.template, name))

    def test_parent_and_successor_proofs_all_required(self):
        builder = self.template.builder(self.parts, self.config)
        for role in ('api', 'agent'):
            for new in (False, True):
                proof = self.proof(role, new)
                calls = []
                builder.docker = lambda args, calls=calls, proof=proof: calls.append(args) or SimpleNamespace(stdout=json.dumps(proof))
                self.assertEqual(builder.proof(role, 'image', proof['sourceCommit'], new), proof)
                for option in ('--pull=never', '--network=none', '--read-only', '--cap-drop=ALL'):
                    self.assertIn(option, calls[0])
                bad_values = [('sourceCommit', '0' * 40), ('runtimeStarted', True), ('paidCalls', 1), ('files', 0)]
                if role == 'api':
                    bad_values += [(key, None) for key in ('workspaceOperatorVerified',
                        'savedWorkOperatorVerified', 'savedWorkSchemaChecksum', 'schemaChecksum')]
                    if new:
                        bad_values += [('inputPolicyVersion', '2026-10-03-v6'),
                            ('outputReviewSchemaChecksum', None), ('outputReviewOperatorVerified', False)]
                elif new:
                    bad_values += [('qualityAdvisoryVerified', False), ('legacyDtoCompatible', False)]
                if new:
                    bad_values += [('restrictionSimplificationVerified', False)]
                for key, value in bad_values:
                    with self.subTest(role=role, new=new, key=key):
                        bad = {**proof, key: value}
                        builder.docker = lambda args, bad=bad: SimpleNamespace(stdout=json.dumps(bad))
                        with self.assertRaises(ValueError):
                            builder.proof(role, 'image', proof['sourceCommit'], new)

    def test_live_image_change_rejected(self):
        builder = self.template.builder(self.parts, self.config)
        builder.docker = lambda args: SimpleNamespace(stdout=json.dumps({
            'image': 'wrong', 'running': True, 'deployment': self.config['deployment'], 'role': 'api'}))
        with self.assertRaisesRegex(ValueError, 'LIVE_PARENT_CHANGED'):
            self.template.live_parents(builder, self.config, None)

    def live_builder(self):
        builder = self.template.builder(self.parts, self.config)
        def docker(args):
            role = args[-1].rsplit('-', 1)[-1]
            return SimpleNamespace(stdout=json.dumps({'image': self.config['roles'][role]['parentImage'],
                'running': True, 'deployment': self.config['deployment'], 'role': role}))
        builder.docker = docker
        return builder

    def test_live_manifest_change_rejected(self):
        with self.assertRaisesRegex(ValueError, 'LIVE_RUNTIME_MANIFEST_CHANGED'):
            self.template.live_parents(self.live_builder(), self.config,
                                       SimpleNamespace(safe_read=lambda *args, **kwargs: b'changed'))

    def test_stage_inventory_and_second_attempt_preserves_evidence(self):
        value = self.template.builder(self.parts, self.config)
        with tempfile.TemporaryDirectory() as directory:
            cfg = {**self.config, 'buildRoot': str(Path(directory) / 'build')}
            with patch.object(self.template, 'protected_directory'):
                root, delivery = self.template.stage(self.parts, cfg, value)
                self.assertEqual(set(delivery['roles']), {'api', 'agent'})
                with self.assertRaisesRegex(ValueError, 'BUILD_ALREADY_ATTEMPTED'):
                    self.template.stage(self.parts, cfg, value)
                self.assertTrue((root / 'delivery.json').is_file())

    def test_changed_source_or_added_file_refused(self):
        value = self.template.builder(self.parts, self.config)
        with tempfile.TemporaryDirectory() as directory:
            cfg = {**self.config, 'buildRoot': str(Path(directory) / 'build')}
            with patch.object(self.template, 'protected_directory'):
                root, _ = self.template.stage(self.parts, cfg, value)
            target = root / 'api' / self.prepare.API_FILES[0]
            original = target.read_bytes()
            target.chmod(0o600)
            target.write_bytes(original + b'\n')
            with self.assertRaisesRegex(ValueError, 'DELIVERY_FILE_DIGEST'):
                value.verify_delivery(root, cfg['deliverySha256'])
            target.write_bytes(original)
            (root / 'extra.txt').write_bytes(b'extra')
            with self.assertRaisesRegex(ValueError, 'DELIVERY_FILES'):
                value.verify_delivery(root, cfg['deliverySha256'])

    def test_wrong_host_refused_before_unpack(self):
        with patch.object(self.template.sys, 'platform', 'win32'), patch.object(self.template, 'unpack') as unpack, patch('builtins.print') as output:
            self.assertEqual(self.template.main(), 1)
            unpack.assert_not_called()
        self.assertEqual(json.loads(output.call_args.args[0])['code'], 'WRONG_HOST')

    def run_double(self, directory, fail_agent=False):
        calls = []
        def build(root, delivery, role):
            calls.append(('build', role))
            if role == 'agent' and fail_agent:
                raise ValueError('IMAGE_BUILD_FAILED_PRESERVE_LOG')
            return {'image': 'sha256:' + ('1' if role == 'api' else '2') * 64}
        value = SimpleNamespace(inspect=lambda image: {'Id': image},
            proof=lambda role, *args: calls.append(('parent-proof', role)), build=build)
        contexts = [
            patch.object(self.template, 'builder', return_value=value),
            patch.object(self.template, 'live_parents', side_effect=lambda *args: calls.append(('live-check',))),
            patch.object(self.template, 'stage', return_value=(Path(directory) / 'source', {})),
        ]
        from contextlib import ExitStack
        with ExitStack() as stack:
            for context in contexts:
                stack.enter_context(context)
            if fail_agent:
                with self.assertRaisesRegex(ValueError, 'IMAGE_BUILD_FAILED'):
                    self.template.run(self.parts)
                self.assertFalse((Path(directory) / 'images-ready.json').exists())
            else:
                result = self.template.run(self.parts)
                self.assertEqual(result['status'], 'restriction-images-ready-not-deployed')
                self.assertEqual(set(result['images']), {'api', 'agent'})
                self.assertFalse(result['runtimeSwitched'])
                self.assertFalse(result['schemaInstalled'])
                for key in ('databaseWrites', 'servicesRestarted', 'paidCalls', 'mobileBuilds'):
                    self.assertEqual(result[key], 0)
                self.assertEqual(json.loads((Path(directory) / 'images-ready.json').read_bytes()), result)
        self.assertEqual(calls[:5], [('live-check',), ('parent-proof', 'agent'),
            ('parent-proof', 'api'), ('build', 'api'), ('build', 'agent')])

    def test_both_images_required_for_success_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            self.run_double(directory)

    def test_partial_failure_never_claims_ready_or_retries(self):
        with tempfile.TemporaryDirectory() as directory:
            self.run_double(directory, fail_agent=True)

    def test_missing_agent_role_stops_before_docker(self):
        parts = copy.deepcopy(self.parts)
        config = json.loads(parts['config.json'])
        del config['roles']['agent']
        parts['config.json'] = json.dumps(config).encode()
        with patch.object(self.template, 'builder') as build:
            with self.assertRaisesRegex(ValueError, 'BOTH_ROLES_REQUIRED'):
                self.template.run(parts)
            build.assert_not_called()


if __name__ == '__main__':
    unittest.main()
