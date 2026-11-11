"""Publisher binding regressions. All host history here is an explicit synthetic fixture.

The historical publisher bytes are the actual exported package. Its receipt
fixture uses the real local build output but substitutes that publisher's expected
server lineage. It is never a server receipt or exported deployment evidence.
"""
import ast, copy, gzip, importlib.util, json, subprocess, types
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/creation-display-release-20261111'
WORK = ROOT / '.tmp/creation-display-release-20261111-v1'


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def encoded(value): return json.dumps(value, sort_keys=True).encode() + b'\n'


def rejected(fn, code):
    try:
        fn()
    except ValueError as error:
        assert str(error) == code, (str(error), code)
    else:
        raise AssertionError('negative case accepted: ' + code)


E = load('creation_entry_test', HERE / 'release-entry.py')
Exporter = load('creation_export_test', HERE / 'export.py')
D = load('creation_historical_derivation', ROOT / 'ops/crowdfunding-cover-20261110/derive-switch.py')
X, R, U, files, D1, *rest = D.derive_local()
read32 = lambda name: (ROOT / '.tmp/live-runtime/live-review32' / name).read_bytes()
prepare = lambda value, content: (D1, None, value)
prior_raw = gzip.decompress((ROOT / 'deliverables/ai-quota-release-20261110-v1/ai-quota-release-20261110-v1.py.gz').read_bytes())
assert E.sha(prior_raw) == E.PRIOR_ENTRY_SHA
prior = E.module('real_prior_publisher', prior_raw, E.PRIVATE / E.PRIOR_JOB / 'run.py')
prior_assets = E.unpack(prior.BUNDLE, prior.BUNDLE_SHA)
old_builder = E.module('prior_builder_for_fixture', prior_assets['build.py'], WORK / 'fixture-old-build.py')
local_before_raw = (ROOT / '.tmp/ai-quota-release-20261110-v1/local-image-receipt.json').read_bytes()
local_before = json.loads(local_before_raw)
# Reproduce the actual publisher call site: build() returns its insertion-ordered
# result, while write_receipt() serializes sort_keys=True. Nested dictionaries
# deliberately keep a different order too, as Docker/model JSON can supply it.
build_ast = next(node for node in ast.parse(prior_assets['build.py']).body if isinstance(node, ast.FunctionDef) and node.name == 'build')
result_ast = next(node.value for node in build_ast.body if isinstance(node, ast.Assign)
                  and any(isinstance(target, ast.Name) and target.id == 'result' for target in node.targets))
assert isinstance(result_ast, ast.Call) and isinstance(result_ast.func, ast.Name) and result_ast.func.id == 'dict'
result_keys = [keyword.arg for keyword in result_ast.keywords]
assert all(type(key) is str for key in result_keys) and len(set(result_keys)) == len(result_keys)


def nested_insertion_order(value):
    if type(value) is dict: return {key: nested_insertion_order(value[key]) for key in reversed(list(value))}
    if type(value) is list: return [nested_insertion_order(item) for item in value]
    return value


fixture_values = {**local_before, 'parentImage': old_builder.PARENT, 'failedApiImage': old_builder.FAILED}
assert set(result_keys) == set(fixture_values)
fixture_receipt = {key: nested_insertion_order(fixture_values[key]) for key in result_keys}
fixture_receipt_raw = encoded(fixture_receipt)
disk_receipt = json.loads(fixture_receipt_raw)
assert fixture_receipt == disk_receipt and list(fixture_receipt) != list(disk_receipt)
assert list(fixture_receipt['apiProof']) != list(disk_receipt['apiProof'])
maintenance, pins = prior.seal_switch(prior_assets['switch-quota.py'], fixture_receipt, fixture_receipt_raw, read32=read32, prepare=prepare)
wrong_maintenance, wrong_pins = prior.seal_switch(prior_assets['switch-quota.py'], disk_receipt, fixture_receipt_raw, read32=read32, prepare=prepare)
assert wrong_pins == pins and wrong_maintenance != maintenance
assert repr(E.original_receipt_order(maintenance, disk_receipt)) == repr(fixture_receipt)

binding = dict(apiImage=fixture_receipt['apiImage'], sourceCommit=fixture_receipt['sourceCommit'], receiptSha256=E.sha(fixture_receipt_raw),
               switchSha256=E.sha(maintenance), pins=pins, controllerSource=prior.CONTROLLER_SOURCE)
# Derivation changes neither source commit nor API image compared with the actual
# local quota runtime. Only synthetic receipt lineage/digest differ.
base_runtime = ROOT / '.tmp/ai-quota-release-20261110-v1/runtime'
assert E.sha((base_runtime / 'ai-deployment-manifest.json').read_bytes()) == pins['manifest']
assert E.sha((base_runtime / 'runtime/linux-runtime-template.json').read_bytes()) == pins['template']
complete = dict(aiQuotaAccountsLive=True, servicesHealthy=True, admissionOpen=True, apiImage=fixture_receipt['apiImage'],
                manifestSha256=pins['manifest'], imageReceiptSha256=E.sha(fixture_receipt_raw), retentionOwner=E.PRIOR_OPERATION)
records = {
    E.PRIVATE / E.PRIOR_JOB / 'run.py': prior_raw,
    E.PRIOR_RECEIPT: fixture_receipt_raw,
    E.PRIVATE / E.PRIOR_JOB / 'binding.json': encoded(binding),
    E.PRIVATE / E.PRIOR_JOB / 'switch.py': maintenance,
    E.PRIVATE / E.PRIOR_OPERATION / 'maintenance.py': maintenance,
    E.PRIVATE / E.PRIOR_OPERATION / 'complete.json': encoded(complete),
    E.BEFORE / 'ai-deployment-manifest.json': (base_runtime / 'ai-deployment-manifest.json').read_bytes(),
    E.BEFORE / 'runtime/linux-runtime-template.json': (base_runtime / 'runtime/linux-runtime-template.json').read_bytes(),
}
read_calls = []


def reader(path, **options):
    expected_mode = 0o600 if path == E.PRIOR_RECEIPT else 0o444 if path.is_relative_to(E.BEFORE) else 0o400
    assert options.get('mode', 0o400) == expected_mode, (str(path), options, expected_mode)
    read_calls.append(str(path))
    return records[path]


def previous(): return E.trusted_previous(reader=reader, read32=read32, prepare=prepare)


verified = previous()
assert verified['receipt'] == fixture_receipt and verified['receiptRawSha256'] == E.sha(fixture_receipt_raw)
assert verified['maintenanceSha256'] == E.sha(maintenance) and verified['pins'] == pins
assert verified['source']['sourceCommit'] == E.PRIOR_SOURCE
checks = ['original delivered publisher SHA verified before evaluation', 'prior maintenance and binding reproduced byte-for-byte from explicit synthetic history']
checks.append('actual old builder result key order and unsorted nested dictionaries reproduce the old byte-hash bug; AST recovery reconstructs every original maintenance byte')
literal_invalid = [
    b'HOST_RECEIPT={"x": 1}\nHOST_RECEIPT={"x": 1}',
    b'HOST_RECEIPT=other={"x": 1}',
    b'HOST_RECEIPT: dict={"x": 1}',
    b'if True:\n HOST_RECEIPT={"x": 1}',
    b'HOST_RECEIPT={"x": 1}\ndef f():\n HOST_RECEIPT={"x": 1}',
    b'HOST_RECEIPT={"x": 1, "x": 1}',
    b'HOST_RECEIPT={"x": {"a": 1, "a": 2}}',
    b'HOST_RECEIPT={"x": (1,)}',
    b'HOST_RECEIPT={"x": {1}}',
    b'HOST_RECEIPT={1: 1}',
    b'HOST_RECEIPT={"x": 1e999}',
    b'HOST_RECEIPT={"x": -1e999}',
    b'HOST_RECEIPT={"x": __import__("os").abort()}',
    b'HOST_RECEIPT={"x": [x for x in [1]]}',
    b'HOST_RECEIPT={"x": b"bytes"}',
    b'HOST_RECEIPT={**{"x": 1}}',
    b'HOST_RECEIPT={"x": 1 + 0}',
]
for raw in literal_invalid:
    rejected(lambda raw=raw: E.original_receipt_order(raw, {'x': 1}), 'CREATION_PRIOR_RECEIPT_LITERAL')
for value in ({'x': True}, {'x': 1.0}, {'x': '1'}):
    rejected(lambda value=value: E.original_receipt_order(b'HOST_RECEIPT={"x": 1}', value), 'CREATION_PRIOR_RECEIPT_LITERAL_CHANGED')
for value in ({'x': float('nan')}, {'x': float('inf')}, {'x': (1,)}, {1: 1}):
    rejected(lambda value=value: E.original_receipt_order(b'HOST_RECEIPT={"x": 1}', value), 'CREATION_PRIOR_RECEIPT_LITERAL')
allowed = {'nested': [{'text': 'text', 'bool': True, 'none': None, 'integer': -7, 'float': -1.25}], 'other': False}
assert E.original_receipt_order(('raise AssertionError("must never execute")\nHOST_RECEIPT=' + repr(allowed)).encode(), allowed) == allowed
checks.append('safe AST literal decoding rejects calls, duplicate assignments/keys, non-JSON types, nonfinite numbers and int/bool/float changes; no host controller code executes')



def altered(path, data, code):
    original = records[path]
    records[path] = data
    try: rejected(previous, code)
    finally: records[path] = original


altered(E.PRIVATE / E.PRIOR_JOB / 'run.py', prior_raw + b'\n', 'CREATION_PRIOR_PUBLISHER_CHANGED')
for key in ('sourceCommit', 'sourceManifestSha256', 'parentImage', 'failedApiImage', 'labels'):
    altered(E.PRIOR_RECEIPT, encoded({**fixture_receipt, key: 'wrong'}), 'CREATION_PRIOR_RECEIPT_PROVENANCE')
altered(E.PRIOR_RECEIPT, fixture_receipt_raw + b' ', 'CREATION_PRIOR_BINDING_CHANGED')
altered(E.PRIVATE / E.PRIOR_JOB / 'binding.json', encoded({**binding, 'receiptSha256': '0' * 64}), 'CREATION_PRIOR_BINDING_CHANGED')
for path in (E.PRIVATE / E.PRIOR_JOB / 'switch.py', E.PRIVATE / E.PRIOR_OPERATION / 'maintenance.py'):
    altered(path, maintenance + b'\n', 'CREATION_PRIOR_CONTROLLER_CHANGED')
for path in (E.BEFORE / 'ai-deployment-manifest.json', E.BEFORE / 'runtime/linux-runtime-template.json'):
    altered(path, records[path] + b' ', 'CREATION_PRIOR_RUNTIME_CHANGED')
for key in complete:
    altered(E.PRIVATE / E.PRIOR_OPERATION / 'complete.json', encoded({**complete, key: 'wrong'}), 'CREATION_PRIOR_NOT_COMPLETE')
checks.append('publisher, lineage, raw receipt whitespace, binding, both controllers, runtime hashes and every required completion field reject tampering')
altered(E.PRIVATE / E.PRIOR_JOB / 'switch.py', b'raise AssertionError("must never execute host controller")\n' + maintenance, 'CREATION_PRIOR_CONTROLLER_CHANGED')
changed_literal = maintenance.replace(('HOST_RECEIPT=' + repr(fixture_receipt)).encode(), ('HOST_RECEIPT=' + repr({**fixture_receipt, 'imagesBuilt': 2})).encode(), 1)
assert changed_literal != maintenance
altered(E.PRIVATE / E.PRIOR_JOB / 'switch.py', changed_literal, 'CREATION_PRIOR_RECEIPT_LITERAL_CHANGED')

assets = Exporter.assets()
bound = E.bind_builder(assets['build-template.py'], verified)
builder = E.module('test_bound_builder', bound, WORK / 'fixture-bound-build.py')
assert builder.PARENT == fixture_receipt['parentImage'] and builder.FAILED == fixture_receipt['apiImage'] and builder.FAILED_UNIFIED_LABELS == fixture_receipt['labels']
assert builder.HOTFIX_COMMIT == '3b34e5c7dfa5665bcf90ba42358bad9dc510f546'
rejected(lambda: E.bind_builder(bound, verified), 'CREATION_PIN_PARENT')
new_receipt_raw = (WORK / 'local-image-receipt.json').read_bytes()
new_receipt = json.loads(new_receipt_raw)
sealed, next_pins = E.seal_switch(assets['switch-creation.py'], new_receipt, new_receipt_raw, verified, read32=read32, prepare=prepare)
controller = E.module('test_sealed_new_controller', sealed, WORK / 'fixture-sealed-switch.py')
assert controller.BEFORE_RECEIPT == fixture_receipt and controller.BEFORE_RECEIPT_SHA == E.sha(fixture_receipt_raw)
assert controller.HOST_RECEIPT == new_receipt and controller.HOST_RECEIPT_SHA == E.sha(new_receipt_raw)
assert controller.PREVIOUS_SCRIPT_SHA == E.sha(maintenance) and controller.PINS == next_pins
# Compare the sealed derivation to the independently exercised pure runtime delta.
old_manifest = json.loads((base_runtime / 'ai-deployment-manifest.json').read_bytes())
before = {name: (base_runtime / name).read_bytes() for name in old_manifest['files']}
before['ai-deployment-manifest.json'] = (base_runtime / 'ai-deployment-manifest.json').read_bytes()
after = controller.derive_runtime(before, pins, fixture_receipt, new_receipt)
assert controller.runtime_pins(after) == next_pins
assert controller.sha(after[controller.EDGE]) == controller.EDGE_AFTER_SHA
checks.append('three unbound builder pins bind once; actual local successor receipt seals the exact new runtime and edge hashes')
# Verify descriptor metadata on a real Linux filesystem, not Windows chmod.
linux_program = r'''import importlib.util,json,os
from pathlib import Path
s=importlib.util.spec_from_file_location('entry','/input-entry.py');E=importlib.util.module_from_spec(s);s.loader.exec_module(E)
p=Path('/case'); f=p/'good';f.write_bytes(b'original');f.chmod(0o400)
assert E.read(f)==b'original'
f.chmod(0o600);assert E.read(f,mode=0o600)==b'original'
def rejected(fn):
 try:fn()
 except (ValueError,OSError):return
 raise AssertionError('invalid metadata accepted')
rejected(lambda:E.read(f))
f.chmod(0o444);rejected(lambda:E.read(f,mode=0o400))
f.chmod(0o400);os.symlink(f,p/'link');rejected(lambda:E.read(p/'link'))
os.link(f,p/'hard');rejected(lambda:E.read(f));(p/'hard').unlink()
empty=p/'empty';empty.write_bytes(b'');empty.chmod(0o400);rejected(lambda:E.read(empty))
rejected(lambda:E.read(f,limit=2))
print(json.dumps(dict(status='linux-entry-read-metadata-passed',mode0400=True,mode0600=True,invalidCases=6)))
'''
image_id = subprocess.check_output(['docker', 'image', 'inspect', 'ido-quota-fullstart-20261110-agent:local', '--format', '{{.Id}}'], text=True).strip()
result = subprocess.run(['docker', 'run', '--rm', '-i', '--pull=never', '--network=none', '--read-only', '--user=0:0', '--cap-drop=ALL',
                         '--security-opt=no-new-privileges', '--tmpfs', '/case:rw,mode=700',
                         '--volume', str(HERE / 'release-entry.py') + ':/input-entry.py:ro', '--entrypoint=python', image_id, '-I', '-B', '-'],
                        input=linux_program.encode(), capture_output=True, timeout=60)
assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')[-2000:]
linux = json.loads(result.stdout)
checks.append('Linux descriptor reads accept actual 0400/0600 inputs and reject wrong permissions, links, empty or oversized files')
report = dict(status='creation-entry-binding-passed', fixture='explicit synthetic prior receipt/history; real exported publisher and real local new image receipt',
              entrySourceSha256=E.sha((HERE / 'release-entry.py').read_bytes().replace(b'\r\n', b'\n')), priorPublisherSha256=E.sha(prior_raw), checks=checks, receiptOrderCompatibility=dict(originalBuilderKeyOrder=True, nestedOrderPreserved=True, oldHashMismatchReproduced=True, fullBytesRecovered=True, literalNegativeCases=len(literal_invalid) + 7), localSuccessorImage=new_receipt['apiImage'], localRuntimePins=next_pins,
              linuxMetadata=linux, serverChanged=False, serverReceipt=False, mobileBuilds=0, paidCalls=0)
(WORK / 'entry-proof.json').write_bytes(json.dumps(report, indent=2).encode() + b'\n')
print(json.dumps(report))
