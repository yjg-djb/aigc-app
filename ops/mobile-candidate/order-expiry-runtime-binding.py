"""Read-only verification of fixed expiry runtime delivery and effective units.

Requires the root-owned common module from the verified installation loader.
Does not upload, load an image, switch services or acquire maintenance consent.
"""
import hashlib
import importlib.util
from pathlib import Path
import types

ROOT = Path(__file__).parent


def load(name):
    spec = importlib.util.spec_from_file_location('expiry_binding_' + name, ROOT / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


F = load('order-expiry-switch')
D = load('derive-order-expiry-runtime')
U = load('order-expiry-unit-switch')
raw = (ROOT / 'session-review-runtime-binding.py').read_bytes().replace(b'\r\n', b'\n')
if hashlib.sha256(raw).hexdigest() != '44edb95333fa7525dc9aa3b7bc1922a3c88ac11693de8c4050ecf56b5741fc9f':
    raise ValueError('ORDER_EXPIRY_RUNTIME_BINDING_CHANGED')
BASE = types.ModuleType('private_expiry_runtime_binding')
exec(compile(raw, 'verified-expiry-runtime-binding', 'exec'), BASE.__dict__)
BEFORE, AFTER = Path(D.BEFORE), Path(D.AFTER)


class RuntimeBinding(BASE.RuntimeBinding):
    def __init__(self, common):
        super().__init__(common, D, U.BASE)

    def verify_public_files(self, plan):
        BASE.require(plan == F.PLAN and plan['beforeManifest'] == D.PARENT)
        expected = D.derive(lambda name: self.C.read(BEFORE / name))
        BASE.require(len(expected) == 82
                     and BASE.sha(expected[D.MANIFEST]) == plan['afterManifest']
                     and BASE.sha(expected[D.TEMPLATE]) == plan['afterTemplate'])
        for name, content in expected.items():
            BASE.require(self.C.read(AFTER / name) == content)
        return True

    def verify_image_delivery(self, plan):
        self.verify_public_files(plan)
        image = self.C.inspect('image', plan['afterImage'])
        BASE.require(image['Id'] == plan['afterImage'] and image['Config']['User'] == '1000:1000')
        BASE.require(plan['afterImage'] == D.IMAGE['image']
                     and plan['imageArchiveSha256'] == D.IMAGE['sha256'])
        # Docker's immutable image ID authenticates loaded content. This does
        # not claim that the original transport archive has been inspected.
        return True
