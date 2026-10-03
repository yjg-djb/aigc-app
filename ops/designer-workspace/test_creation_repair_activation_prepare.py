"""Verify sealing against the actual local successful-parent and new-build envelopes.

These are local package/source checks, not production or live-receipt acceptance.
No container, database, model, service or remote process is invoked.
"""
import ast
import base64
import copy
import importlib.util
import json
import socket
import subprocess
import unittest
import zlib
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location('creation_activation_prepare_test_target',
                                            HERE / 'prepare-creation-repair-activation.py')
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)


class CreationRepairActivationPrepareTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Deliberately real paths with exact envelope hashes. Missing inputs fail;
        # tests must not fabricate an earlier successful deployment package.
        cls.previous = M.unseal(M.PREVIOUS, M.PREVIOUS_SHA)
        cls.build = M.unseal(M.BUILD, M.BUILD_SHA)
        cls.observation = json.loads(M.OBSERVATION.read_bytes())

    def observation_bytes(self, value):
        original = Path.read_bytes
        return patch.object(Path, 'read_bytes', lambda path: json.dumps(value).encode()
                            if path == M.OBSERVATION else original(path))

    def changed_build(self, change):
        original = M.unseal
        def unseal(path, digest):
            parts = original(path, digest)
            if path == M.BUILD:
                config = json.loads(parts['config.json'])
                change(config)
                parts['config.json'] = json.dumps(config).encode()
            return parts
        return patch.object(M, 'unseal', side_effect=unseal)

    def test_actual_parent_and_build_envelopes_match_observed_release(self):
        self.assertEqual(len(self.previous), 19)
        self.assertTrue(M.INHERITED <= self.previous.keys())
        self.assertEqual(M.pin(self.previous['output-review-maintenance.py'])['sha256'],
                         '6f9126b3b7fdda7ef5e33784e0ca5c370fe0d8769e52eab301014c3e849cb8a7')
        config = json.loads(self.build['config.json'])
        self.assertEqual(config['sourceCommit'], '277bd84b02adfa2719cbadf9a448665c9f24b8bd')
        self.assertEqual(config['sourceCommit'], self.observation['sourceCommit'])
        self.assertEqual({role: value['newFiles'] for role, value in config['roles'].items()},
                         {'api': 529, 'agent': 150})
        self.assertEqual(self.observation['images'], {
            'api': 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43',
            'agent': 'sha256:cd8589a5942f666f0bae55b1edc0fd29afa779503986d993126f1bd6456c4ab1'})
        self.assertFalse(self.observation['independentHostVerification'])
        self.assertFalse(self.observation['runtimeSwitched'])

    def test_actual_assemble_has_no_process_network_or_filesystem_mutation(self):
        with patch.object(subprocess, 'run', side_effect=AssertionError('process forbidden')), \
                patch.object(subprocess, 'Popen', side_effect=AssertionError('process forbidden')), \
                patch.object(socket, 'create_connection', side_effect=AssertionError('network forbidden')), \
                patch.object(Path, 'mkdir', side_effect=AssertionError('writes forbidden')), \
                patch.object(Path, 'write_bytes', side_effect=AssertionError('writes forbidden')), \
                patch.object(Path, 'write_text', side_effect=AssertionError('writes forbidden')):
            raw, command, parts = M.assemble()
        self.assertGreater(len(raw), 0)
        self.assertEqual(command, b"sudo -n python3 -I -B - <<'IDO_CREATION_REPAIR_ACTIVATE'\n"
                         + raw + b'IDO_CREATION_REPAIR_ACTIVATE\n')
        self.assertEqual(len(parts), 17)

    def test_only_new_entrypoint_and_empty_schema_payload_are_sealed(self):
        raw, _, parts = M.assemble()
        self.assertEqual(set(parts), M.INHERITED | {
            'runtime/schema.sql', 'trace.py', 'runtime/derive-runtime.py',
            'creation-repair-rollout.py', 'creation-repair-maintenance.py',
            'activation.py', 'expected-proofs.py', 'image-inputs.json'})
        for name in M.INHERITED:
            self.assertEqual(parts[name], self.previous[name])
        self.assertEqual(parts['runtime/schema.sql'], b'')
        self.assertEqual(parts['trace.py'], self.previous['diagnostic-trace.py'])
        forbidden_names = {'resume.py', 'diagnostic.py', 'restriction-rollout.py',
                           'output-review-maintenance.py', 'offline-build.py', 'build.py'}
        self.assertFalse(forbidden_names & parts.keys())
        self.assertFalse(any(name.startswith('build/') for name in parts))
        for old in ('activation.py', 'resume.py', 'runtime/derive-runtime.py'):
            self.assertNotIn(self.previous[old], parts.values())
        for name, local in (('activation.py', 'creation-repair-activation.py'),
                            ('runtime/derive-runtime.py', 'creation-repair-derive.py'),
                            ('creation-repair-rollout.py', 'creation-repair-rollout.py'),
                            ('creation-repair-maintenance.py', 'creation-repair-maintenance.py')):
            self.assertEqual(parts[name], (HERE / local).read_bytes().replace(b'\r\n', b'\n'))
        decoded = M.unseal(SimpleNamespace(read_bytes=lambda: raw), M.pin(raw)['sha256'])
        self.assertEqual(decoded, parts)

    def test_image_inputs_are_exact_real_build_bytes_not_regenerated_business_sources(self):
        _, _, parts = M.assemble()
        expected = {name.removeprefix('build/'): M.pin(raw)
                    for name, raw in self.build.items() if name.startswith('build/')}
        self.assertEqual(json.loads(parts['image-inputs.json']), expected)
        self.assertIn('delivery.json', expected)
        for role in ('api', 'agent'):
            self.assertIn(role + '/designer-flow-source.json', expected)
        tree = ast.parse(parts['expected-proofs.py'])
        self.assertEqual(len(tree.body), 1)
        self.assertEqual(ast.literal_eval(tree.body[0].value), self.observation['expectedOfflineProofs'])

    def test_parent_or_build_envelope_byte_drift_is_rejected(self):
        original = Path.read_bytes
        for target in (M.PREVIOUS, M.BUILD):
            with self.subTest(target=target.name), patch.object(Path, 'read_bytes',
                    lambda path, target=target: original(path) + b'\n' if path == target else original(path)), \
                    self.assertRaisesRegex(ValueError, '^SEALED_PARENT_ENVELOPE_CHANGED$'):
                M.assemble()

    def test_inner_part_hash_is_checked_even_with_outer_hash_recomputed(self):
        # Start with actual old content, corrupt one declaration, and recompute
        # ONLY the envelope hash: per-part integrity must still refuse it.
        raw = M.PREVIOUS.read_bytes()
        table = next(node for node in ast.parse(raw).body if isinstance(node, ast.Assign)
                     and any(isinstance(t, ast.Name) and t.id == 'SEALED' for t in node.targets))
        sealed = ast.literal_eval(table.value)
        sealed['common.py']['sha256'] = '0' * 64
        changed = ('SEALED = ' + repr(sealed) + '\n').encode()
        with self.assertRaisesRegex(ValueError, '^SEALED_PARENT_PART_CHANGED$'):
            M.unseal(SimpleNamespace(read_bytes=lambda: changed), M.pin(changed)['sha256'])

    def test_observed_image_source_and_file_count_drift_refuse(self):
        for field in ('api', 'agent', 'source', 'proof-source', 'proof-count'):
            observation = copy.deepcopy(self.observation)
            if field in ('api', 'agent'):
                observation['images'][field] = 'sha256:' + '0' * 64
            elif field == 'source':
                observation['sourceCommit'] = '0' * 40
            elif field == 'proof-source':
                observation['expectedOfflineProofs']['api']['sourceCommit'] = '0' * 40
            else:
                observation['expectedOfflineProofs']['agent']['files'] -= 1
            with self.subTest(field=field), self.observation_bytes(observation), \
                    self.assertRaisesRegex(ValueError, '^OBSERVED_(IMAGES_CHANGED|PROOF_SCOPE_CHANGED)$'):
                M.assemble()

    def test_build_scope_and_parent_image_drift_refuse(self):
        changes = [lambda v: v.update(sourceCommit='0' * 40),
                   lambda v: v.update(runtimeRoot='/foreign'),
                   lambda v: v.update(runtimeManifest='0' * 64),
                   lambda v: v.update(buildRoot='/foreign'),
                   lambda v: v['roles']['api'].update(parentImage='sha256:' + '0' * 64)]
        for index, change in enumerate(changes):
            with self.subTest(index=index), self.changed_build(change), \
                    self.assertRaisesRegex(ValueError, '^OBSERVED_(BUILD|PROOF)_SCOPE_CHANGED$'):
                M.assemble()

    def test_successful_parent_transport_and_part_count_cannot_be_swapped(self):
        original = M.unseal
        for mode in ('maintenance', 'part-count'):
            def unseal(path, digest, mode=mode):
                parts = original(path, digest)
                if path == M.PREVIOUS:
                    if mode == 'maintenance':
                        parts['output-review-maintenance.py'] += b'\n'
                    else:
                        parts['unknown.py'] = b''
                return parts
            with self.subTest(mode=mode), patch.object(M, 'unseal', side_effect=unseal), \
                    self.assertRaisesRegex(ValueError, '^(SUCCESSFUL_PARENT_REQUIRED|PARENT_PARTS_CHANGED)$'):
                M.assemble()

    def test_only_one_sealed_table_is_accepted(self):
        compressed = base64.b64encode(zlib.compress(b'fixture')).decode()
        item = {'data': compressed, **M.pin(b'fixture')}
        raw = ('SEALED = ' + repr({'fixture': item}) + '\nSEALED = {}\n').encode()
        with self.assertRaisesRegex(ValueError, '^SEALED_PARENT_TABLE_REQUIRED$'):
            M.unseal(SimpleNamespace(read_bytes=lambda: raw), M.pin(raw)['sha256'])

    def test_uncommitted_delivery_does_not_write_or_assemble(self):
        with patch.object(M, 'git', return_value=b'changed.py\n'), patch.object(M, 'assemble') as assemble, \
                patch.object(Path, 'mkdir', side_effect=AssertionError('writes forbidden')), \
                self.assertRaisesRegex(ValueError, '^COMMIT_ACTIVATION_TOOLS_FIRST$'):
            M.main()
        assemble.assert_not_called()


if __name__ == '__main__':
    unittest.main()
