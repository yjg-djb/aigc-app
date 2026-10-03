"""Sealing/source-boundary tests using synthetic Git blobs; no builds or network."""
import ast
import copy
import hashlib
import importlib.util
import json
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SOURCE = 'f' * 40


def load():
    spec = importlib.util.spec_from_file_location('creation_repair_prepare_under_test',
                                                HERE / 'prepare-creation-repair-images.py')
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


class SourceFixture:
    def __init__(self, prepare):
        self.prepare = prepare
        self.blobs_read = []
        self.parent_changed = False
        self.dependency_changed = False
        self.rows = {
            'server': [(('A' if 'public-content-entity' in name else 'M'), name)
                       for name in prepare.API_FILES],
            'ido-ai-engine/backend/app': [
                (('A' if name.endswith(('image_refinement.py', 'source_composition.py')) else 'M'),
                 'ido-ai-engine/backend/' + name) for name in prepare.AGENT_FILES],
        }
        old_helper = b'# inherited offline helper\n'
        api = f"const source = '{prepare.BASE}'; const valid = found.size === 527;\n".encode()
        agent = ("auxiliary = {'verify-restriction-agent.py': " + repr(prepare.pin(old_helper)) + "}\n"
                 "invalid = count != 148 or patch['sourceCommit'] != '" + prepare.BASE + "'\n"
                 "runpy.run_path(str(root / 'verify-restriction-agent.py'))['verify'](root)\n").encode()
        config = {'roles': {'api': {'newFiles': 527}, 'agent': {'newFiles': 148}},
                  'sourceCommit': prepare.BASE, 'buildRoot': '/synthetic/old-operation',
                  'runtimeRoot': '/synthetic/old-runtime', 'runtimeManifest': '0' * 64}
        self.parts = {
            'config.json': prepare.canonical(config),
            'offline-build.py': b'# inert synthetic offline builder\n',
            'stage-support.py': b'# inert synthetic file reader\n',
            'build/delivery.json': b'{"discard":"old delivery"}',
            'build/api/verify-api.mjs': api, 'build/agent/verify-agent.py': agent,
            'build/agent/verify-restriction-agent.py': old_helper,
        }
        for role in ('api', 'agent'):
            retained = role + '-retained.txt'
            raw = (role + ' parent source').encode()
            self.parts['build/' + role + '/' + retained] = raw
            self.parts['build/' + role + '/designer-flow-source.json'] = prepare.canonical({
                'role': role, 'sourceCommit': prepare.BASE,
                'patches': {retained: prepare.pin(raw)},
            })
        self.original = copy.deepcopy(self.parts)

    def git(self, *args):
        if args[:2] == ('diff', '--name-status'):
            if args[2:6] != ('--no-renames', self.prepare.BASE, SOURCE, '--'):
                raise AssertionError('Unexpected source comparison')
            return ''.join(kind + '\t' + name + '\n' for kind, name in self.rows[args[-1]]).encode()
        if args[:2] == ('diff', '--name-only'):
            if args[2:5] != (self.prepare.BASE, SOURCE, '--'):
                raise AssertionError('Unexpected dependency comparison')
            return b'pnpm-lock.yaml\n' if self.dependency_changed else b''
        raise AssertionError('Unexpected Git operation')

    def blob(self, commit, name):
        self.blobs_read.append((commit, name))
        if commit == self.prepare.PARENT_TOOLS:
            if self.parent_changed:
                return b'changed parent tool'
            return (HERE / Path(name).name).read_bytes().replace(b'\r\n', b'\n')
        if commit != SOURCE:
            raise AssertionError('Source blob must be pinned to the requested commit')
        # Deliberately unlike working-tree bytes: the sealed bytes must be from Git.
        return ('committed synthetic source for ' + name + '\n').encode()

    def load(self, name):
        if name == 'prepare-delivery.py':
            return self
        if name == 'prepare-restriction-images.py':
            return SimpleNamespace(assemble=lambda: (b'old unused envelope', self.parts))
        raise AssertionError('Unexpected inherited tool')


class CreationRepairPrepareTests(unittest.TestCase):
    def setUp(self):
        self.prepare = load()
        self.source = SourceFixture(self.prepare)

    def assemble(self):
        with patch.object(self.prepare, 'SOURCE', SOURCE), patch.object(self.prepare, 'load', self.source.load):
            return self.prepare.assemble()

    def test_pending_commit_refuses_before_ancestor_or_git_access(self):
        with patch.object(self.prepare, 'SOURCE', 'PENDING_BUSINESS_COMMIT'), \
                patch.object(self.prepare, 'load', side_effect=AssertionError('Ancestor accessed')), \
                self.assertRaisesRegex(ValueError, '^BUSINESS_COMMIT_REQUIRED$'):
            self.prepare.assemble()

    def test_exact_committed_bytes_and_complete_manifests_are_sealed(self):
        raw, parts = self.assemble()
        config = json.loads(parts['config.json'])
        delivery = json.loads(parts['build/delivery.json'])
        self.assertEqual(config['deliverySha256'], hashlib.sha256(parts['build/delivery.json']).hexdigest())
        expected_files = {name.removeprefix('build/'): self.prepare.pin(data)
                          for name, data in parts.items()
                          if name.startswith('build/') and name != 'build/delivery.json'}
        self.assertEqual(delivery['files'], expected_files)
        for role, names in (('api', self.prepare.API_FILES), ('agent', self.prepare.AGENT_FILES)):
            manifest = json.loads(parts['build/' + role + '/designer-flow-source.json'])
            self.assertEqual(manifest['sourceCommit'], SOURCE)
            self.assertIn(role + '-retained.txt', manifest['patches'])
            for name in names:
                git_path = ('' if role == 'api' else 'ido-ai-engine/backend/') + name
                expected = ('committed synthetic source for ' + git_path + '\n').encode()
                self.assertEqual(parts['build/' + role + '/' + name], expected)
                self.assertEqual(manifest['patches'][name], self.prepare.pin(expected))
                self.assertIn((SOURCE, git_path), self.source.blobs_read)
        sealed = next(node.value for node in ast.parse(raw).body
                      if isinstance(node, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'SEALED'
                                                             for t in node.targets))
        self.assertEqual(set(ast.literal_eval(sealed)), set(parts))
        self.assertEqual(self.source.parts, self.source.original)

    def test_parents_roles_counts_and_build_only_closure(self):
        _, parts = self.assemble()
        config = json.loads(parts['config.json'])
        self.assertEqual(config['sourceCommit'], SOURCE)
        self.assertEqual(config['runtimeRoot'], '/srv/ido-mobile-candidate-v1/restriction-20261003-v1')
        self.assertEqual(config['buildRoot'], '/srv/ido-mobile-candidate-v1/creation-repair-images-20261004-v1')
        self.assertEqual(config['runtimeManifest'], 'aebfffd38ce2cfc9aa8605f7d8691b99657fbabab1a2b3a855d3807ae591c8b9')
        self.assertEqual(config['roles'], {
            'api': {'parentImage': 'sha256:bedddee8eaeebc29679637c8c10bba99d122f7976b1d94105531f336291b7085',
                    'baselineCommit': self.prepare.BASE, 'parentFiles': 527, 'newFiles': 529},
            'agent': {'parentImage': 'sha256:5cfda3f9908f6cae1206e21b7af1fa556091fab51be692ef8957588cb09d5304',
                      'baselineCommit': self.prepare.BASE, 'parentFiles': 148, 'newFiles': 150},
        })
        self.assertEqual({name for name in parts if not name.startswith('build/')},
                         {'config.json', 'offline-build.py', 'stage-support.py'})
        delivery = json.loads(parts['build/delivery.json'])
        for role in ('api', 'agent'):
            self.assertEqual(delivery['roles'][role]['parentImage'], config['roles'][role]['parentImage'])
            self.assertEqual(delivery['roles'][role]['sourceCommit'], SOURCE)
            dockerfile = parts['build/' + role + '/Dockerfile'].decode()
            self.assertTrue(dockerfile.startswith('FROM ido-workspace-' + role + '-base:' + SOURCE[:12] + '\n'))
            self.assertIn('USER 1000:1000\nRUN ', dockerfile)
            for name in parts:
                prefix = 'build/' + role + '/'
                if name.startswith(prefix) and not name.endswith('/Dockerfile'):
                    path = name.removeprefix(prefix)
                    self.assertIn('COPY --chown=1000:1000 ' + path + ' /app/' + path + '\n', dockerfile)
        self.assertEqual(delivery['databaseWrites'], 0)
        self.assertEqual(delivery['paidCalls'], 0)
        self.assertIs(delivery['runtimeSwitched'], False)

    def test_replaced_helper_is_exactly_pinned_and_old_helper_removed(self):
        _, parts = self.assemble()
        self.assertNotIn('build/agent/verify-restriction-agent.py', parts)
        raw = parts['build/agent/verify-creation-repair-agent.py']
        verifier = parts['build/agent/verify-agent.py'].decode()
        self.assertIn("'verify-creation-repair-agent.py': " + repr(self.prepare.pin(raw)), verifier)
        self.assertNotIn('verify-restriction-agent.py', verifier)
        self.assertIn("source_commit='" + SOURCE + "'", verifier)
        self.assertIn("count != 150 or patch['sourceCommit'] != '" + SOURCE + "'", verifier)

    def test_parent_tool_change_refuses(self):
        self.source.parent_changed = True
        with self.assertRaisesRegex(ValueError, '^PARENT_TOOL_CHANGED$'):
            self.assemble()

    def test_dependency_or_schema_change_refuses(self):
        self.source.dependency_changed = True
        with self.assertRaisesRegex(ValueError, '^DEPENDENCY_OR_SCHEMA_CHANGED$'):
            self.assemble()

    def test_parent_source_change_refuses(self):
        manifest = json.loads(self.source.parts['build/agent/designer-flow-source.json'])
        manifest['sourceCommit'] = '1' * 40
        self.source.parts['build/agent/designer-flow-source.json'] = self.prepare.canonical(manifest)
        with self.assertRaisesRegex(ValueError, '^PARENT_SOURCE_CHANGED$'):
            self.assemble()

    def test_extra_missing_or_deleted_business_file_refuses(self):
        for change in ('extra', 'missing', 'deleted'):
            with self.subTest(change=change):
                self.source = SourceFixture(self.prepare)
                rows = self.source.rows['server']
                if change == 'extra':
                    rows.append(('M', 'server/storage/postgres/unapproved.ts'))
                elif change == 'missing':
                    rows.pop()
                else:
                    rows[0] = ('D', rows[0][1])
                with self.assertRaisesRegex(ValueError, '^SOURCE_CHANGE_(SCOPE|KIND)$'):
                    self.assemble()

    def test_verifier_insertion_drift_refuses_instead_of_silently_unbound_build(self):
        for duplicate in (False, True):
            with self.subTest(duplicate=duplicate):
                self.source = SourceFixture(self.prepare)
                key = 'build/api/verify-api.mjs'
                self.source.parts[key] = (self.source.parts[key] * 2 if duplicate else b'changed verifier')
                with self.assertRaisesRegex(ValueError, '^VERIFIER_INSERTION_CHANGED$'):
                    self.assemble()


if __name__ == '__main__':
    unittest.main()
