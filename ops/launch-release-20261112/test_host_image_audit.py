"""Synthetic safety regressions; none are host release evidence."""
import base64
import copy
import gzip
import importlib.util
import io
import json
from pathlib import Path
import types
import unittest
from unittest.mock import Mock, patch

SPEC = importlib.util.spec_from_file_location('host_image_audit_test_subject', Path(__file__).with_name('host-image-audit.py'))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
SECRET = 'SECRET_MUST_NEVER_APPEAR_IN_AUDIT_OUTPUT'


def encoded(value):
    return json.dumps(value).encode()


def image(number):
    return 'sha256:' + format(number, '064x')


class Fixture:
    def __init__(self):
        self.calls = []
        self.auth_calls = 0
        self.after_change = None
        self.baseline = {key: 'a' * 64 for key in M.BINDINGS}
        self.baseline.update(format='ido-launch0149-host-baseline-v1', status='host-baseline-authenticated',
            baselineAuthenticated=True, fullRuntimeTreeVerified=True, runtimeFiles=110,
            apiImage=image(1), apiParentImage=image(2), agentImage=image(3), agentParentImage=image(4),
            apiRecordedLayers=4, apiSourceCommit='a' * 40)
        self.version = dict(clientVersion='27.5.1', clientApi='1.47', serverVersion='27.5.1', serverApi='1.47', minimumApi='1.24')
        self.info = dict(driver='overlay2', driverStatus=[['Backing Filesystem', 'extfs'], ['Supports d_type', 'true']],
            serverVersion='27.5.1', os='linux', architecture='x86_64', securityOptions=['name=seccomp,profile=builtin'])
        config = dict(User='1000:1000', WorkingDir='/app', Env=['PRIVATE_KEY=' + SECRET], Entrypoint=['python'],
            Cmd=['-c', SECRET], Labels={'private': SECRET}, ExposedPorts={'8000/tcp': {}})
        self.images = {identifier: dict(id=identifier, os='linux', architecture='amd64', variant='', size=100_000,
            rootfs={'Type': 'layers', 'Layers': layers}, config=copy.deepcopy(config))
            for identifier, layers in [(image(1), [image(10), image(11), image(12), image(13)]),
                (image(2), [image(10), image(11)]), (image(3), [image(20), image(21), image(22)]), (image(4), [image(20)])]}
        self.containers = {role: dict(id=format(i, '064x'), name='/' + M.PREFIX + role, image=self.baseline[role+'Image'],
            running=True, paused=False, restarting=False, dead=False, status='running',
            startedAt='2026-11-14T09:05:45.123456789Z', restarts=0, health=None) for i, role in enumerate(('api', 'agent'), 100)}
        self.counts = {'api': 0, 'agent': 0}

    def authenticate(self):
        self.auth_calls += 1
        result = copy.deepcopy(self.baseline)
        result['observedAt'] = str(self.auth_calls)
        if self.auth_calls == 2 and self.after_change:
            result.update(self.after_change)
        return result

    def command(self, kind, target=None):
        M.command_args(kind, target)
        self.calls.append((kind, target))
        if kind == 'container':
            self.counts[target] += 1
            return encoded(self.containers[target])
        if kind == 'version':
            return encoded(self.version)
        if kind == 'info':
            return encoded(self.info)
        return encoded(self.images[target])

    def resources(self):
        return dict(memory={'totalBytes': 8 * 1024**3, 'availableBytes': 4 * 1024**3},
            archiveFilesystem={'path': '/var/lib', 'totalBytes': 100 * 1024**3, 'availableBytes': 80 * 1024**3},
            archivePeakCapacityVerified=False, imageSizeIsNotPeakWorkspaceEstimate=True)

    def run(self):
        return M.audit(self.authenticate, self.command, self.resources)


class AuditTests(unittest.TestCase):
    def test_success_is_metadata_only_and_redacts_all_config_values(self):
        f = Fixture()
        result = f.run()
        self.assertEqual(result['status'], 'host-image-metadata-observed')
        self.assertTrue(result['metadataSupported'])
        self.assertTrue(result['liveImageBindingsVerified'])
        self.assertTrue(result['imageMetadataVerified'])
        self.assertEqual(result['parentRelationships']['api']['addedLayers'], 2)
        self.assertEqual(result['images']['agentImage']['layers'], 3)  # Not hard-coded to 167.
        self.assertNotIn(SECRET, json.dumps(result))
        self.assertNotIn('PRIVATE_KEY', json.dumps(result))
        self.assertEqual(f.auth_calls, 2)
        self.assertEqual(f.counts, {'api': 2, 'agent': 2})
        self.assertEqual(len(f.calls), 10)
        for key in ('liveImagesVerified', 'imageContentsVerified', 'archiveTreeVerified', 'dependencyFilesVerified', 'archiveFormatVerified', 'buildReady', 'deploymentReady',
                    'continuouslyProtected', 'appendToCurrentAgentImageAllowed', 'servicesChanged'):
            self.assertIs(result[key], False)
        for key in ('containersCreated', 'archivesSaved', 'imagesBuilt', 'databaseWrites'):
            self.assertEqual(result[key], 0)

    def test_baseline_refusal_precedes_docker(self):
        f = Fixture()
        f.baseline['baselineAuthenticated'] = False
        with self.assertRaisesRegex(M.Refused, '^AUDIT_BASELINE_REQUIRED$'):
            f.run()
        self.assertEqual(f.calls, [])

    def test_authentication_error_does_not_leak_original_exception(self):
        with self.assertRaisesRegex(M.Refused, '^AUDIT_BASELINE_AUTHENTICATION_FAILED$'):
            M.authenticated(lambda: (_ for _ in ()).throw(ValueError(SECRET)))

    def test_baseline_changed_after_snapshot_is_refused(self):
        f = Fixture(); f.after_change = {'manifestSha256': 'b' * 64}
        with self.assertRaisesRegex(M.Refused, '^AUDIT_BASELINE_CHANGED$'):
            f.run()

    def test_live_image_change_is_refused(self):
        f = Fixture(); f.containers['agent']['image'] = image(999)
        with self.assertRaisesRegex(M.Refused, '^AUDIT_LIVE_IMAGE_BINDING$'):
            f.run()

    def test_each_relevant_container_state_change_is_refused(self):
        for field, changed in [('id', 'b' * 64), ('startedAt', '2026-11-14T09:06:45.123456789Z'), ('restarts', 1),
                               ('health', 'healthy'), ('running', False), ('paused', True)]:
            with self.subTest(field=field):
                f = Fixture(); original = f.command
                def command(kind, target=None):
                    if kind == 'container' and target == 'api' and f.counts['api'] == 1:
                        f.containers['api'][field] = changed
                    return original(kind, target)
                with self.assertRaises(M.Refused):
                    M.audit(f.authenticate, command, f.resources)

    def test_authenticated_api_recorded_layer_count_is_required(self):
        f = Fixture(); f.baseline['apiRecordedLayers'] = 5
        with self.assertRaisesRegex(M.Refused, '^AUDIT_RECORDED_API_LAYERS$'):
            f.run()

    def test_parent_prefix_is_required_for_both_roles(self):
        for role in ('api', 'agent'):
            f = Fixture(); f.images[f.baseline[role+'ParentImage']]['rootfs']['Layers'][0] = image(998)
            with self.assertRaisesRegex(M.Refused, '^AUDIT_PARENT_LAYERS$'):
                f.run()

    def test_authenticated_api_one_added_layer_is_observed(self):
        f = Fixture()
        f.images[image(2)]['rootfs']['Layers'] = f.images[image(1)]['rootfs']['Layers'][:3]
        result = f.run()
        self.assertEqual(result['parentRelationships']['api'], dict(parentLayers=3, currentLayers=4, addedLayers=1, prefixVerified=True))
        self.assertEqual(result['apiSiblingTargetLayers'], 4)
        self.assertFalse(result['buildReady'])
        self.assertFalse(result['liveImagesVerified'])

    def test_authenticated_api_three_added_layers_are_observed(self):
        f = Fixture()
        f.images[image(2)]['rootfs']['Layers'] = f.images[image(1)]['rootfs']['Layers'][:1]
        result = f.run()
        self.assertEqual(result['parentRelationships']['api'], dict(parentLayers=1, currentLayers=4, addedLayers=3, prefixVerified=True))
        self.assertEqual(result['apiSiblingTargetLayers'], 4)
        self.assertFalse(result['deploymentReady'])
        self.assertFalse(result['imageContentsVerified'])

    def test_equal_or_longer_parent_is_refused_for_both_roles(self):
        for role in ('api', 'agent'):
            for extra in ([], [image(999)]):
                with self.subTest(role=role, longer=bool(extra)):
                    f = Fixture()
                    f.images[f.baseline[role+'ParentImage']]['rootfs']['Layers'] = list(f.images[f.baseline[role+'Image']]['rootfs']['Layers']) + extra
                    with self.assertRaisesRegex(M.Refused, '^AUDIT_PARENT_LAYERS$'):
                        f.run()

    def test_extra_current_api_layer_cannot_override_authenticated_count(self):
        f = Fixture()
        f.images[image(1)]['rootfs']['Layers'].append(image(999))
        with self.assertRaisesRegex(M.Refused, '^AUDIT_RECORDED_API_LAYERS$'):
            f.run()

    def test_repeated_empty_layer_digests_are_not_false_corruption(self):
        f = Fixture(); f.images[image(1)]['rootfs']['Layers'][-1] = image(12)
        self.assertTrue(f.run()['metadataSupported'])

    def test_nonempty_unhandled_config_is_refused_without_secret(self):
        for key, value in [('Volumes', {'/' + SECRET: {}}), ('OnBuild', [SECRET]),
                           ('Shell', [SECRET]), ('Healthcheck', {'Test': ['CMD', SECRET]}), (SECRET, SECRET)]:
            with self.subTest(field=key):
                f = Fixture(); f.images[image(3)]['config'][key] = value
                result = f.run()
                self.assertFalse(result['metadataSupported'])
                self.assertEqual(result['status'], 'host-image-metadata-refused')
                self.assertNotIn(SECRET, json.dumps(result))
                self.assertEqual(f.auth_calls, 2)

    def test_optional_config_null_and_empty_shapes_are_preserved_in_hash(self):
        c = copy.deepcopy(Fixture().images[image(3)]['config'])
        original = M.config_projection(c)['sha256']
        c.update(Volumes=None, OnBuild=[], Shell=[], Healthcheck=None, ArgsEscaped=False, AttachStdin=False)
        p = M.config_projection(c)
        self.assertTrue(p['supportedForBoundedArchive'])
        self.assertNotEqual(p['sha256'], original)
        self.assertTrue(p['argsEscapedPresent'])
        self.assertFalse(p['argsEscaped'])

    def test_config_and_image_types_fail_closed(self):
        for key, value in [('Env', SECRET), ('Cmd', [1]), ('Labels', {'x': 1}), ('ArgsEscaped', 1), ('StopTimeout', True),
                           ('Env', ['A=1', 'A=' + SECRET])]:
            f = Fixture(); f.images[image(3)]['config'][key] = value
            with self.subTest(field=key), self.assertRaises(M.Refused):
                f.run()
        f = Fixture(); f.images[image(1)]['size'] = True
        with self.assertRaisesRegex(M.Refused, '^AUDIT_IMAGE_SIZE$'):
            f.run()

    def test_containerd_and_unsupported_storage_projection(self):
        f = Fixture(); f.info.update(driver='overlayfs', driverStatus=[['driver-type', 'io.containerd.snapshotter.v1']])
        self.assertEqual(f.run()['engine']['imageStore'], 'containerd-snapshotter')
        for value in ('btrfs', 'overlayfs'):
            f = Fixture(); f.info['driver'] = value
            self.assertFalse(f.run()['metadataSupported'])
        for option in ('name=rootless', 'name=userns'):
            f = Fixture(); f.info['securityOptions'].append(option)
            self.assertFalse(f.run()['metadataSupported'])

    def test_version_engine_mismatch_is_refused(self):
        f = Fixture(); f.info['serverVersion'] = '99.0.0'
        with self.assertRaisesRegex(M.Refused, '^AUDIT_ENGINE_PLATFORM$'):
            f.run()

    def test_json_duplicate_nonfinite_and_shape_limits(self):
        for raw in (b'{"a":1,"a":2}', b'{"x":NaN}', b'[]', b'{', b' ' * (M.MAX_OUTPUT + 1)):
            with self.subTest(raw=raw[:30]), self.assertRaises(M.Refused):
                M.decode(raw)

    def test_command_surface_cannot_create_or_redirect(self):
        for kind, target in [('run', image(1)), ('save', image(1)), ('build', None), ('image', '--help'),
                             ('container', 'app-db'), ('version', SECRET)]:
            with self.subTest(kind=kind), self.assertRaisesRegex(M.Refused, '^AUDIT_COMMAND_SCOPE$'):
                M.command_args(kind, target)
        for kind, target in [('version', None), ('info', None), ('image', image(1)), ('container', 'api')]:
            args = M.command_args(kind, target)
            self.assertEqual(args[:3], ['/usr/bin/docker', '--host', 'unix:///var/run/docker.sock'])
        self.assertEqual(set(M.ENV), {'PATH', 'LANG', 'LC_ALL'})

    def test_embedded_authenticator_is_exact_current_source(self):
        raw = gzip.decompress(base64.b85decode(M.BASELINE_B85))
        self.assertEqual(raw, Path(__file__).with_name('host-baseline.py').read_bytes())
        self.assertEqual(M.digest(raw), M.BASELINE_SHA)
        self.assertTrue(callable(M.embedded_authenticator()))
        forged = base64.b85encode(gzip.compress(b'raise RuntimeError("' + SECRET.encode() + b'")')).decode()
        with patch.object(M, 'BASELINE_B85', forged), self.assertRaisesRegex(M.Refused, '^AUDIT_BASELINE_EMBEDDED_HASH$'):
            M.embedded_authenticator()

    def test_memory_is_bounded_and_only_two_values_are_returned(self):
        raw = b'MemTotal:       8192 kB\nMemAvailable:   4096 kB\nPrivate: ' + SECRET.encode() + b'\n'
        self.assertEqual(M.parse_memory(raw), {'totalBytes': 8388608, 'availableBytes': 4194304})
        for bad in (b'MemTotal: 1 kB\n', b'MemTotal: 1 kB\nMemAvailable: 2 kB\n',
                    b'MemTotal: 2 kB\nMemTotal: 2 kB\nMemAvailable: 1 kB\n', b'x' * 65537):
            with self.subTest(raw=bad[:30]), self.assertRaises(M.Refused):
                M.parse_memory(bad)

    def test_readonly_runner_bounds_stream_and_discards_stderr(self):
        process = Mock()
        process.stdout.fileno.return_value = 42
        process.wait.return_value = 0
        process.poll.return_value = 0
        selector = Mock()
        selector.__enter__ = Mock(return_value=selector)
        selector.__exit__ = Mock(return_value=False)
        selector.select.return_value = [(None, None)]
        with patch.object(M.subprocess, 'Popen', return_value=process) as spawn, \
             patch.object(M.selectors, 'DefaultSelector', return_value=selector), patch.object(M.os, 'read', side_effect=[b'{}', b'']):
            self.assertEqual(M.run_readonly('version'), b'{}')
        args, kwargs = spawn.call_args
        self.assertEqual(args[0], M.command_args('version'))
        self.assertEqual(kwargs['env'], M.ENV)
        self.assertEqual(kwargs['stderr'], M.subprocess.DEVNULL)
        process.kill.assert_not_called()

    def test_readonly_runner_kills_only_its_child_on_size_or_timeout(self):
        for case in ('size', 'timeout'):
            with self.subTest(case=case):
                process = Mock()
                process.stdout.fileno.return_value = 42
                process.poll.return_value = None
                selector = Mock()
                selector.__enter__ = Mock(return_value=selector)
                selector.__exit__ = Mock(return_value=False)
                selector.select.return_value = [] if case == 'timeout' else [(None, None)]
                with patch.object(M.subprocess, 'Popen', return_value=process), \
                     patch.object(M.selectors, 'DefaultSelector', return_value=selector), patch.object(M, 'MAX_OUTPUT', 8), \
                     patch.object(M.os, 'read', return_value=b'123456789'), \
                     self.assertRaisesRegex(M.Refused, '^AUDIT_COMMAND_' + ('TIMEOUT' if case == 'timeout' else 'SIZE') + '$'):
                    M.run_readonly('version')
                process.kill.assert_called_once_with()
                process.wait.assert_called_once_with()

    def test_cli_wrong_host_and_unexpected_errors_are_sanitized(self):
        output = io.StringIO()
        with patch.object(M.sys, 'platform', 'win32'), patch.object(M, 'embedded_authenticator') as auth, patch('sys.stdout', output):
            self.assertEqual(M.main(['inspect']), 1)
        auth.assert_not_called()
        self.assertEqual(json.loads(output.getvalue())['code'], 'AUDIT_WRONG_HOST')
        output = io.StringIO()
        with patch.object(M.sys, 'platform', 'linux'), patch.object(M.os, 'geteuid', lambda: 0, create=True), \
             patch.object(M.socket, 'gethostname', lambda: M.HOST), patch.object(M, 'embedded_authenticator', lambda: lambda: None), \
             patch.object(M, 'audit', side_effect=RuntimeError(SECRET)), patch('sys.stdout', output):
            self.assertEqual(M.main(['inspect']), 1)
        self.assertNotIn(SECRET, output.getvalue())
        self.assertEqual(json.loads(output.getvalue())['code'], 'AUDIT_UNEXPECTED')


if __name__ == '__main__':
    unittest.main()
