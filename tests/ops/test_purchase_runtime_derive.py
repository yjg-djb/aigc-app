"""Real frozen public files/web; synthetic image receipt, no Docker or service.

Outputs stay in memory or disposable test directories. Tests never supply an
invented image as a deployable artifact. Docker cp is simulated.
"""
import ast
import copy
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import types
import unittest

ROOT = Path(__file__).parents[2]


def load(name):
    path = ROOT / 'ops/designer-workspace' / (name + '.py')
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


D = load('purchase-runtime-derive')


class DerivationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = ROOT / '.tmp/saved-work-live-20261002/host-runtime'
        first = load('restriction-derive').derive(lambda n: (source / n).read_bytes())
        cls.current = load('creation-repair-derive').derive(first.__getitem__)
        web = ROOT / '.tmp/phase61-purchase-delivery-v3/management-web'
        cls.web = {p.relative_to(web).as_posix(): p.read_bytes() for p in web.rglob('*') if p.is_file()}

    def setUp(self):
        self.receipt = dict(status='purchase-image-built-not-deployed', image='sha256:'+'f'*64,
            parentImage=D.PARENT_IMAGE, inputSha256=D.INPUTS, imagesBuilt=1, mobileBuilds=0, deploymentReady=False,
            proof=dict(status='purchase-image-source-verified', roles=['api', 'purchase-maintenance'],
                serverFiles=536, maintenanceFiles=12, manifestSha256=D.IMAGE_MANIFEST,
                sourceManifestSha256=D.SOURCE, databaseWrites=0, servicesStarted=0, imagesBuilt=0, mobileBuilds=0))

    def derive(self, current=None, web=None, receipt=None):
        raw = D.canonical(self.receipt if receipt is None else receipt)
        return D.derive((self.current if current is None else current).__getitem__,
                        (self.web if web is None else web).__getitem__, raw, D.sha(raw))

    def test_exact_runtime_change_and_unchanged_resources(self):
        output = self.derive()
        original = json.loads(self.current['runtime/linux-runtime-template.json'])
        template = json.loads(output['runtime/linux-runtime-template.json'])
        expected = json.loads(D.canonical(original).replace(D.BEFORE.encode(), D.AFTER.encode()))
        expected['compose']['services']['api']['image'] = self.receipt['image']
        for launcher in expected['launchers']:
            if launcher['name'] == 'remote-edge.mjs':
                launcher.update(D.pin(output['release/' + D.ID + '/remote-edge.mjs']))
        self.assertEqual(template, expected)
        for key in ('volumes', 'networks', 'credentials', 'realm', 'lifecycle'):
            self.assertEqual(template[key], original[key])
        manifest = json.loads(output['ai-deployment-manifest.json'])
        self.assertEqual(len(output), 90)
        self.assertEqual(manifest['files'], {n:D.pin(b) for n,b in output.items() if n != 'ai-deployment-manifest.json'})
        self.assertFalse(manifest['deploymentReady'])
        binding = manifest['purchaseDelivery']
        for key in ('deploymentReady','schemaInstalled','admissionOpened','serviceSwitchPerformed','businessFlowsTested'):
            self.assertIs(binding[key], False)
        self.assertEqual(binding['buildReceiptSha256'], D.sha(D.canonical(self.receipt)))
        self.assertEqual(binding['images']['api'], self.receipt['image'])
        self.assertIn(manifest['newTemplateSha256'].encode(), output['runtime/linux-runtime.py'])
        release = ast.parse(output['runtime/linux-release.py'])
        root = next(n.value for n in release.body if isinstance(n, ast.Assign)
                    and any(isinstance(t,ast.Name) and t.id=='ROOT_PARTS' for t in n.targets))
        self.assertEqual(ast.literal_eval(root)[2], 'purchase-20261006-v1')
        self.assertEqual(output, self.derive())

    def test_web_replaced_completely_and_launchers_preserved(self):
        output = self.derive()
        served = json.loads(output['management-web/management-web-manifest.json'])
        original = json.loads(self.web['management-web-manifest.json'])
        self.assertEqual(served, {**original, 'format':'ido-management-web-v1',
                                 'origin':'https://staging.fcztcx.com'})
        self.assertEqual({n.removeprefix('management-web/'):b for n,b in output.items()
                          if n.startswith('management-web/') and not n.endswith('/management-web-manifest.json')},
                         {n:b for n,b in self.web.items() if n != 'management-web-manifest.json'})
        for name, raw in self.current.items():
            if name.startswith('release/'):
                if name.endswith('/remote-edge.mjs'):
                    old_sha = D.sha(self.current['management-web/management-web-manifest.json'])
                    new_sha = D.sha(output['management-web/management-web-manifest.json'])
                    self.assertEqual(output[name], raw.replace(old_sha.encode(), new_sha.encode()))
                else:
                    self.assertEqual(output[name], raw)

    def test_each_current_file_corruption_is_rejected(self):
        for name in self.current:
            with self.subTest(name=name):
                broken = dict(self.current); broken[name] += b'\n'
                with self.assertRaises(ValueError): self.derive(current=broken)

    def test_each_web_file_corruption_is_rejected(self):
        for name in self.web:
            with self.subTest(name=name):
                broken = dict(self.web); broken[name] += b'\n'
                with self.assertRaises(ValueError): self.derive(web=broken)

    def test_receipt_scope_types_parent_and_image(self):
        for key,value in [('parentImage','sha256:'+'a'*64),('image',D.PARENT_IMAGE),
                          ('image','latest'),('inputSha256','0'*64),('mobileBuilds',False),
                          ('imagesBuilt',True),('deploymentReady',0),('extra',False)]:
            with self.subTest(key=key,value=value):
                broken = copy.deepcopy(self.receipt); broken[key]=value
                with self.assertRaises(ValueError): self.derive(receipt=broken)
        for key in self.receipt['proof']:
            with self.subTest(proof=key):
                broken = copy.deepcopy(self.receipt); broken['proof'][key]=None
                with self.assertRaises(ValueError): self.derive(receipt=broken)

    def test_receipt_pin_checked_before_reading_runtime(self):
        def unread(_): self.fail('runtime read before receipt validation')
        raw = D.canonical(self.receipt)
        with self.assertRaisesRegex(ValueError, 'BUILD_RECEIPT_PIN'):
            D.derive(unread, unread, raw, '0'*64)

    def test_generated_runtime_loads_renders_and_rejects_template_change(self):
        output = self.derive()
        with tempfile.TemporaryDirectory(prefix='purchase-runtime-test-') as directory:
            root = Path(directory)
            for name in ('linux-runtime.py', 'linux-runtime-template.json'):
                (root/name).write_bytes(output['runtime/'+name])
            spec = importlib.util.spec_from_file_location('generated_runtime',root/'linux-runtime.py')
            runtime = importlib.util.module_from_spec(spec); spec.loader.exec_module(runtime)
            authority = 'a'*64  # Explicit TLS authority fixture, no real credentials.
            plan = runtime.build_runtime_plan(D.ID,'172.23.0.4',authority)
            self.assertEqual(plan['compose']['services']['api']['image'],self.receipt['image'])
            self.assertEqual(plan['credentials']['tlsAuthoritySha256'],authority)
            raw = runtime.encode_runtime_plan(plan)
            self.assertEqual(runtime.validate_runtime_plan(raw,D.ID,'172.23.0.4',authority,D.sha(raw)),plan)
            altered=json.loads((root/'linux-runtime-template.json').read_bytes())
            altered['compose']['services']['api']['image']=D.PARENT_IMAGE
            (root/'linux-runtime-template.json').write_bytes(D.canonical(altered))
            with self.assertRaisesRegex(runtime.RuntimePlanError,'RUNTIME_TEMPLATE_MISMATCH'):
                runtime.build_runtime_plan(D.ID,'172.23.0.4',authority)

    def mounted_fixture(self):
        output = self.derive()
        # Execute original generated validators without their filesystem import;
        # resource identity is a narrow fake, all mount/TAR/digest checks are real.
        source = output['runtime/linux-start.py'].decode()
        begin = source.index('SPEC = importlib.util.spec_from_file_location(')
        end = source.index('FRAME_LIMIT =', begin)
        scope = {'__file__':'/not-installed/linux-start.py',
                 'DOCKER':types.SimpleNamespace(resource_id=lambda value:value)}
        exec(compile(source[:begin]+source[end:], '<generated-start>', 'exec'),scope)
        service = copy.deepcopy(json.loads(output['runtime/linux-runtime-template.json'])['compose']['services']['edge'])
        service['volumes'] = [m for m in service['volumes'] if m['target']=='/candidate-management-web']
        container = dict(Id='1'*64,Mounts=[dict(Destination='/candidate-management-web',
            Type='bind',RW=False,Source=D.AFTER+'/management-web')])
        content = {n.removeprefix('management-web/'):b for n,b in output.items()
                   if n.startswith('management-web/')}
        calls = []
        def cp(args):
            self.assertEqual(args[:2], ['container','cp'])
            name = args[2].split('/candidate-management-web/',1)[1]
            calls.append(name)
            stream = io.BytesIO()
            with tarfile.open(fileobj=stream,mode='w') as archive:
                member = tarfile.TarInfo(Path(name).name); member.size=len(content[name])
                archive.addfile(member,io.BytesIO(content[name]))
            return stream.getvalue()
        return scope, service, container, content, calls, cp

    def test_generated_mount_validator_accepts_new_web_rejects_tampering(self):
        scope,service,container,content,calls,cp = self.mounted_fixture()
        checked = scope['inspect_public_mounts'](cp,container,service,[])
        self.assertEqual(len(checked),41)
        self.assertEqual(set(calls),set(self.web))
        content['index.html'] = b'x' * len(content['index.html'])
        with self.assertRaisesRegex(scope['StartError'],'START_MOUNT_FILE_DIGEST'):
            scope['inspect_public_mounts'](cp,container,service,[])

    def test_generated_mount_validator_rejects_wrong_mount(self):
        scope,service,container,content,calls,cp = self.mounted_fixture()
        for key,value in [('RW',True),('Source',D.BEFORE+'/management-web'),('Type','volume')]:
            with self.subTest(key=key):
                broken=copy.deepcopy(container); broken['Mounts'][0][key]=value
                with self.assertRaisesRegex(scope['StartError'],'START_MANAGEMENT_WEB_INSPECT_MISMATCH'):
                    scope['inspect_public_mounts'](cp,broken,service,[])
        self.assertEqual(calls,[])


if __name__ == '__main__':
    unittest.main()
