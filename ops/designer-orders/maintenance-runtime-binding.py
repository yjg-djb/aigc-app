"""Fixed 0138 public delivery and effective systemd verification, read only.

Loader supplies verified root common. Does not install files, load images, grant
authorization or dispatch services. Historical review metadata is not consent.
"""
import hashlib
import importlib.util
import json
from pathlib import Path, PurePosixPath
import types

spec = importlib.util.spec_from_file_location('designer_binding_units', Path(__file__).with_name('maintenance-selection.py'))
U = importlib.util.module_from_spec(spec)
spec.loader.exec_module(U)
raw = (Path(__file__).parents[1] / 'mobile-candidate/session-review-runtime-binding.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '44edb95333fa7525dc9aa3b7bc1922a3c88ac11693de8c4050ecf56b5741fc9f':
    raise ValueError('DESIGNER_RUNTIME_BINDING_CHANGED')
BASE = types.ModuleType('private_designer_runtime_binding')
exec(compile(raw, 'verified-designer-runtime-binding', 'exec'), BASE.__dict__)
AFTER = Path(U.AFTER)
TEMPLATE = '05be9a3f7aee42183a4a681edbff2c349f0592cad97e5682f9126ee01eaad263'
SOURCE = '43664e10fa8759d9dc8fa114273475315a868858'


def require(ok):
    if ok is not True:
        raise ValueError('DESIGNER_RUNTIME_BINDING_REFUSED')


class RuntimeBinding(BASE.RuntimeBinding):
    def __init__(self, common):
        super().__init__(common, None, U.BASE)

    def candidate(self):
        manifest_path = AFTER / 'ai-deployment-manifest.json'
        raw = self.C.read(manifest_path)
        require(hashlib.sha256(raw).hexdigest() == U.MANIFEST)
        manifest = json.loads(raw)
        require(manifest['executionId'] == self.C.ID and manifest['destination'] == U.AFTER
                and manifest['newTemplateSha256'] == TEMPLATE and manifest['apiSourceCommit'] == SOURCE
                and manifest['schema'] == '0138_designer_order_intents' and len(manifest['files']) == 84)
        template = None
        for name, pin in manifest['files'].items():
            relative = PurePosixPath(name)
            require(not relative.is_absolute() and relative.as_posix() == name and '..' not in relative.parts
                    and '\\' not in name and ':' not in name)
            content = self.C.read(AFTER / name)
            require(pin == {'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()})
            if name == 'runtime/linux-runtime-template.json':
                require(hashlib.sha256(content).hexdigest() == TEMPLATE)
                template = json.loads(content)
        require(template is not None and template['compose']['services']['api']['image'] == U.IMAGE)
        require(self.C.read(manifest_path) == raw)
        return {'manifest': manifest, 'template': template}

    def verify_public_files(self):
        self.candidate()
        return True

    def verify_image_delivery(self, folder, manifest_sha, image_id):
        require((folder, manifest_sha, image_id) == (U.AFTER, U.MANIFEST, U.IMAGE))
        self.verify_public_files()
        image = self.C.inspect('image', U.IMAGE)
        require(image['Id'] == U.IMAGE and image['Config']['User'] == '1000:1000')
        return True

    def successor_database(self, observer, guard, expected_identity):
        require(observer.C is self.C)
        spec = importlib.util.spec_from_file_location('designer_bound_successor_database',
            Path(__file__).with_name('maintenance-successor-database.py'))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        runtime = self.candidate()
        runtime['state'] = observer.reader.states['after']
        return module.SuccessorDatabase(self.C, runtime, observer.state, guard, expected_identity)

    def successor_health(self, observer):
        """Use the verified host's real loopback HTTPS and six-service checks."""
        require(observer.C is self.C)
        runtime = self.candidate()
        runtime['state'] = observer.reader.states['after']
        health = observer.context['modules']['health'].RuntimeHealth(
            self.C, self, {'after': runtime}, observer.state, observer.admission)
        def ready():
            require(observer.assert_lease() is True)
            require(health.verify_ready('after', False) is True)
            require(observer.assert_lease() is True)
            return True
        return ready
