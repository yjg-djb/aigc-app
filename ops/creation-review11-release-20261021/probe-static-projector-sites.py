"""Independent synthetic callsite verification; does not modify projector source."""
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import types

OPS = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/ops/creation-review11-release-20261021')
RAW = (OPS / 'compatibility-composition-paths.py').read_bytes()
assert len(RAW) == 10014 and hashlib.sha256(RAW).hexdigest() == '5f1dd927b13afa290b03988eb51e8332cda3467916fed0927f234e87f0f8ad1a'
original, observed = {}, {}
exec(compile(RAW, 'pinned-original', 'exec'), original)
exec(compile(RAW, 'pinned-observer', 'exec'), observed)
spec = importlib.util.spec_from_file_location('fixture_shapes', OPS / 'test_compatibility_composition_paths.py')
shapes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(shapes)
TABLE = 'ai_designer_generations'


def row():
    return {'snapshot': {'template': {}, 'attributes': {}, 'design': {},
                        'command': {'id': 'g', 'agent': 'creative', 'projectId': 'p',
                                    'expectedPriceVersion': 'v1', 'input': shapes.wrapped(),
                                    'fingerprint': 'a' * 64},
                        'referenceCatalog': None, 'referenceMaterialIds': []}}


sites = []
real_require = observed['require']
known_codes = {value.__code__: name for name,value in observed.items() if type(value) is types.FunctionType}
for constant in observed['bounded'].__code__.co_consts:
    if type(constant) is types.CodeType and constant.co_name == 'visit':
        known_codes[constant] = 'bounded.visit'


def require(ok, code='ROOT_SHAPE'):
    if not ok:
        caller = sys._getframe(1)
        site = (known_codes.get(caller.f_code, 'OTHER'), caller.f_lineno)
        origin = None
        if caller.f_code is observed['obj'].__code__:
            origin = (known_codes.get(caller.f_back.f_code, 'OTHER'), caller.f_back.f_lineno)
        sites.append({'guard': list(site), 'caller': list(origin) if origin else None})
        del caller
    return real_require(ok, code)


observed['require'] = require
cases = []


def case(name, path=(), replacement=None, remove=False, expected='unknown'):
    data = row()
    target = data
    for key in path[:-1]:
        target = target[key]
    if path:
        if remove:
            del target[path[-1]]
        else:
            target[path[-1]] = replacement
    before = copy.deepcopy(data)
    sites.clear()
    plain = original['project_compositions'](TABLE, data)
    instrumented = observed['project_compositions'](TABLE, data)
    assert plain == instrumented and data == before and plain['status'] == expected, name
    cases.append({'fixture': name, 'reason': plain['reason'], 'status': plain['status'], 'sites': list(sites)})


case('accepted', expected='present')
case('row_extra', ('UNPRINTED_PRIVATE_KEY',), True)
case('snapshot_type', ('snapshot',), None)
case('snapshot_missing_command', ('snapshot', 'command'), remove=True)
case('snapshot_extra', ('snapshot', 'UNPRINTED_PRIVATE_KEY'), True)
case('snapshot_section_type', ('snapshot', 'template'), [])
case('catalog_type', ('snapshot', 'referenceCatalog'), [])
case('reference_ids_type', ('snapshot', 'referenceMaterialIds'), None)
case('command_type', ('snapshot', 'command'), None)
case('command_required', ('snapshot', 'command'), {})
case('command_extra', ('snapshot', 'command', 'UNPRINTED_PRIVATE_KEY'), True)
case('command_agent', ('snapshot', 'command', 'agent'), 'display')
INPUT = ('snapshot', 'command', 'input')
ROOT = (*INPUT, 'creative_agent')
case('wrapper_type', INPUT, [])
case('wrapper_required', INPUT, {})
case('wrapper_extra', (*INPUT, 'UNPRINTED_PRIVATE_KEY'), True)
case('origin_type', (*INPUT, 'designer_origin'), [])
case('production_type', ROOT, [])
case('production_required', (*ROOT, 'creative'), remove=True)
case('production_extra', (*ROOT, 'UNPRINTED_PRIVATE_KEY'), True)
case('creative_type', (*ROOT, 'creative'), [])
case('creative_empty', (*ROOT, 'creative'), {})
case('project_id_type', (*ROOT, 'project_id'), None)
case('skip_type', (*ROOT, 'skip_presentation'), 'false')
case('presentation_type', (*ROOT, 'presentation'), [])
case('image_type', (*ROOT, 'image'), [])
case('image_extra', (*ROOT, 'image', 'UNPRINTED_PRIVATE_KEY'), True)
case('composition_type', (*ROOT, 'image', 'composition'), [])
case('known_absent_image', (*ROOT, 'image'), remove=True, expected='absent')
case('known_absent_composition', (*ROOT, 'image', 'composition'), None, expected='absent')
case('nonstring_key', (*ROOT, 'creative'), {1: True})
case('non_json_value', (*ROOT, 'creative'), {'value': {1}})
deep = {}
for _ in range(49):
    deep = {'value': deep}
case('bounded_depth', (*ROOT, 'creative'), deep)

report = {'status': 'passed', 'testsRun': len(cases), 'projector': {'bytes':len(RAW), 'sha256':hashlib.sha256(RAW).hexdigest()},
          'cases':cases, 'originalResultsAndInputsUnchanged': True,
          'serverAccessed':False, 'databaseAccessed':False, 'networkAccessed':False,
          'productionDataInspected':False}
text = json.dumps(report, indent=2)
assert 'UNPRINTED_PRIVATE_KEY' not in text
(Path(__file__).parent / 'static-projector-site-validation.json').write_text(text + '\n', encoding='utf-8')
print(json.dumps(report))
