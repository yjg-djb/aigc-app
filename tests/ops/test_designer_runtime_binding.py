"""Pinned delivery bytes, real root common/files; controlled systemd/image inspect.
Unit baseline hashes are explicit synthetic fixtures; production pins unchanged.
"""
import hashlib
import json
from pathlib import Path
import unittest
import types
import test_designer_unit_selection as F

B = F.load(F.ROOT / 'ops/designer-orders/maintenance-runtime-binding.py')


class RuntimeBindingTests(unittest.TestCase):
    create = F.UnitSelectionTests.create
    tearDown = F.UnitSelectionTests.tearDown

    def setUp(self):
        F.UnitSelectionTests.setUp(self)
        self.addCleanup(setattr, B.BASE, 'ROOT', B.BASE.ROOT)
        self.addCleanup(setattr, B.BASE, 'BASELINE', B.BASE.BASELINE)
        self.addCleanup(setattr, B, 'AFTER', B.AFTER)
        B.BASE.ROOT = F.U.BASE.ROOT
        B.BASE.BASELINE = {unit: {key: hashlib.sha256(raw).hexdigest() for key, raw in values.items()}
                           for unit, values in self.baseline_units.items()}
        B.AFTER = self.root / 'candidate'
        B.AFTER.mkdir(mode=0o755)
        source = Path('/fixture/candidate')
        raw = (source / 'ai-deployment-manifest.json').read_bytes()
        files = json.loads(raw)['files']
        for name in ['ai-deployment-manifest.json', *files]:
            destination = B.AFTER / name
            destination.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
            self.common.write_new(destination, (source / name).read_bytes(), 0o444)
        for unit in F.U.BASE.UNITS:
            (B.BASE.ROOT / (unit + '.d') / F.U.BASE.DROPIN).write_bytes(F.U.BASE.dropins(F.U.AFTER)[unit])
        self.field_overrides = {}
        self.image_id, self.image_user = F.U.IMAGE, '1000:1000'
        self.inspections = []
        def inspect(kind, identifier):
            self.assertEqual((kind, identifier), ('image', F.U.IMAGE))
            self.inspections.append(identifier)
            return {'Id': self.image_id, 'Config': {'User': self.image_user}}
        self.common.inspect = inspect
        def command(args, **kwargs):
            self.assertEqual(args[:2], ['/usr/bin/systemctl', 'show'])
            unit = args[2]
            self.assertIn(unit, F.U.BASE.UNITS)
            self.assertEqual(args[3:], ['--property=FragmentPath,DropInPaths,NeedDaemonReload,ExecStart,ExecStopPost', '--all'])
            folder = B.BASE.ROOT / (unit + '.d')
            runner = '/usr/bin/python3 -I -B ' + F.U.AFTER + '/runtime/linux-runner.py'
            suffix = ' ' + F.U.BASE.ID + ' ' + F.U.BASE.AUTHORITY
            def execution(operation):
                return '{ path=/usr/bin/python3; argv[]=' + runner + operation + suffix + '; ignore_errors=no; }'
            fields = dict(FragmentPath=str(B.BASE.ROOT / unit), DropInPaths=str(folder / F.U.BASE.THEME) + ' ' + str(folder / F.U.BASE.DROPIN),
                NeedDaemonReload='no', ExecStart=execution(' --run' if unit == F.U.BASE.MAIN else ' --recover'),
                ExecStopPost=execution(' --recover') if unit == F.U.BASE.MAIN else '')
            fields.update(self.field_overrides)
            return '\n'.join(key + '=' + value for key, value in fields.items()).encode()
        self.common.command = command
        self.binding = B.RuntimeBinding(self.common)

    def test_actual_pinned_delivery_and_effective_commands_pass(self):
        self.assertTrue(self.binding.verify_image_delivery(F.U.AFTER, F.U.MANIFEST, F.U.IMAGE))
        candidate = self.binding.candidate()
        self.assertEqual(len(candidate['manifest']['files']), 84)
        self.assertEqual(candidate['manifest']['schema'], '0138_designer_order_intents')
        self.assertTrue(self.binding.verify_effective_units('after'))
        self.assertEqual(self.binding.baseline_units(), self.baseline_units)

    def test_actual_release_reader_uses_candidate_root_and_checks_all_launchers(self):
        release = F.load(B.AFTER / 'runtime/linux-release.py')
        self.assertEqual(release.ROOT_PARTS, (*Path(F.U.AFTER).parts[1:], 'release'))
        # Only the filesystem root is relocated to this protected test folder.
        # The real reader, planner, hashes and every launcher byte are retained.
        release.ROOT_PARTS = (*B.AFTER.parts[1:], 'release')
        handle = release.verify_release_inputs(F.U.BASE.ID, F.U.BASE.AUTHORITY)
        try:
            self.assertEqual(len(handle.recheck()['files']), len(self.binding.candidate()['template']['launchers']) + 1)
        finally:
            handle.close()
        path = B.AFTER / 'release' / F.U.BASE.ID / 'api-start.mjs'
        path.chmod(0o644)
        path.write_bytes(b'wrong-version')
        with self.assertRaises(release.ReleaseError):
            release.verify_release_inputs(F.U.BASE.ID, F.U.BASE.AUTHORITY)

    def test_delivery_byte_drift_is_refused_before_image_inspection(self):
        path = B.AFTER / 'runtime/linux-runner.py'
        path.chmod(0o644)
        path.write_bytes(path.read_bytes() + b'\n')
        with self.assertRaises(ValueError):
            self.binding.verify_image_delivery(F.U.AFTER, F.U.MANIFEST, F.U.IMAGE)
        self.assertEqual(self.inspections, [])

    def test_symlinked_public_file_is_refused(self):
        path = B.AFTER / 'runtime/linux-runner.py'
        alias = path.with_name('alias.py')
        path.rename(alias)
        path.symlink_to(alias.name)
        with self.assertRaises((ValueError, OSError)):
            self.binding.verify_public_files()

    def test_wrong_image_or_root_image_user_refused(self):
        for attribute, value in [('image_id', 'sha256:' + '0' * 64), ('image_user', '0:0')]:
            original = getattr(self, attribute)
            setattr(self, attribute, value)
            with self.subTest(attribute=attribute), self.assertRaises(ValueError):
                self.binding.verify_image_delivery(F.U.AFTER, F.U.MANIFEST, F.U.IMAGE)
            setattr(self, attribute, original)

    def test_stale_systemd_reload_or_old_effective_command_refused(self):
        for fields in [dict(NeedDaemonReload='yes'), dict(ExecStart='{ path=/usr/bin/python3; argv[]=old-runtime; ignore_errors=no; }'),
                       dict(ExecStopPost=''), dict(FragmentPath='/unexpected.service')]:
            self.field_overrides = fields
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.binding.verify_effective_units('after')

    def test_extra_dropin_or_changed_baseline_refused(self):
        extra = B.BASE.ROOT / (F.U.BASE.MAIN + '.d') / '99-unexpected.conf'
        self.common.write_new(extra, b'[Service]\n', 0o644)
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('after')
        extra.unlink()
        (B.BASE.ROOT / F.U.BASE.MAIN).write_bytes(b'changed-baseline')
        with self.assertRaises(ValueError):
            self.binding.verify_effective_units('after')

    def health_fixture(self):
        # Real RuntimeHealth algorithm and pinned delivery; transport, state
        # validator and Docker observations are explicitly synthetic here.
        H = F.load(F.ROOT / 'ops/mobile-candidate/session-review-health.py')
        candidate = self.binding.candidate()
        services = candidate['template']['compose']['services']
        ids = {role: ('%064x' % (n + 1)) for n, role in enumerate(services)}
        self.health_state = dict(runtimeTemplateSha256=B.TEMPLATE, status='ready', pending=None,
                                 resources={'container': ids})
        self.health_open, self.lease_held = False, True
        self.http_overrides, self.http_calls = {}, []
        def request(path):
            self.http_calls.append(path)
            if path in self.http_overrides:
                return self.http_overrides[path]
            if path == H.API:
                value = dict(ok=True, schemaCompatible=True, databaseSchemaVersion=candidate['manifest']['schema'],
                             releaseSha=candidate['manifest']['apiSourceCommit'])
            elif path == H.AGENT:
                value = {'status': 'ok', 'dependencies': [{'name': 'postgres', 'status': 'ok', 'detail': None}]}
            elif path == H.ACCOUNT:
                return 503, b''
            elif path == '/manage/':
                return 200, b'<html></html>'
            else:
                self.assertIn(path, H.PATHS)
                value = {'issuer': 'https://' + H.HOST + path.removesuffix('/.well-known/openid-configuration')}
            return 200, json.dumps(value).encode()
        original_health = H.RuntimeHealth
        class TransportFixture(original_health):
            def __init__(instance, *args):
                super().__init__(*args, request=request)
        H.RuntimeHealth = TransportFixture
        command = self.common.command
        self.common.command = lambda args, **kw: (b'active' if args == ['/usr/bin/systemctl', 'is-active', H.MAIN]
                                                   else command(args, **kw))
        def inspect(kind, cid):
            self.assertEqual(kind, 'container')
            role = next(role for role, identifier in ids.items() if identifier == cid)
            return dict(Id=cid, Image=services[role]['image'], State=dict(Running=True, OOMKilled=False),
                        Config={'Labels': {'io.ido.mobile-candidate-deployment': H.ID, 'io.ido.mobile-candidate-role': role}})
        self.common.inspect = inspect
        observer = types.SimpleNamespace(C=self.common, context={'modules': {'health': H}},
            reader=types.SimpleNamespace(states={'after': types.SimpleNamespace(validate=lambda *args: True)}),
            state=lambda: self.health_state, admission=lambda: self.health_open,
            assert_lease=lambda: self.lease_held)
        return self.binding.successor_health(observer), H

    def test_bound_successor_health_checks_all_six_services_and_http_contracts(self):
        ready, H = self.health_fixture()
        self.assertTrue(ready())
        self.assertEqual(set(self.http_calls), H.PATHS)
        self.http_overrides[H.API] = 200, b'{"ok":true,"schemaCompatible":true,"databaseSchemaVersion":"0123_management_account_domains"}'
        with self.assertRaises(ValueError):
            ready()

    def test_bound_successor_health_rejects_dependency_identity_and_gate_drift(self):
        ready, H = self.health_fixture()
        for path, reply in [(H.AGENT, (503, b'')), (H.ACCOUNT, (401, b'')),
                            ('/manage/', (200, b'not html')),
                            ('/mobile-candidate/auth/realms/ido-store/.well-known/openid-configuration',
                             (200, b'{"issuer":"https://wrong.example"}'))]:
            self.http_overrides = {path: reply}
            with self.subTest(path=path), self.assertRaises(ValueError):
                ready()
        self.http_overrides = {}
        self.health_open = True
        with self.assertRaises(ValueError):
            ready()
        self.health_open, self.lease_held = False, False
        before = len(self.http_calls)
        with self.assertRaises(ValueError):
            ready()
        self.assertEqual(len(self.http_calls), before)


if __name__ == '__main__':
    unittest.main()
