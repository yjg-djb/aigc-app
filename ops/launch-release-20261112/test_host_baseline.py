"""Real Linux regression for read-only host baseline authentication.

All new quota/creation receipts and runtime IDs are SYNTHETIC. The historical
unified receipt must match its original published SHA. No host deployment occurs.
Run with the local Docker desktop-linux context; no remote context or pulls.
"""
import ast
import base64
import copy
import gzip
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1] if len(HERE.parents) > 1 else Path('/')


def load(path):
    spec = importlib.util.spec_from_file_location('baseline_test_subject', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def encoded(value):
    return (json.dumps(value, sort_keys=True) + '\n').encode()


def reverse_nested(value):
    if type(value) is dict:
        return {key: reverse_nested(value[key]) for key in reversed(list(value))}
    if type(value) is list:
        return [reverse_nested(item) for item in value]
    return value


def linux_fixture():
    B = load('/input/host-baseline.py')
    inputs = json.load(sys.stdin)
    assert inputs['fixture'] == 'synthetic-authentication-regression-not-server-evidence'
    entry_raw = gzip.decompress(base64.b64decode(inputs['entryGzip']))
    assert len(entry_raw) == B.ENTRY_BYTES and B.sha(entry_raw) == B.ENTRY_SHA
    E = B.module('fixture_creation', entry_raw, B.ENTRY)
    assets = B.bundle(E)
    prior_raw = gzip.decompress(base64.b64decode(inputs['priorGzip']))
    assert B.sha(prior_raw) == E.PRIOR_ENTRY_SHA
    prior = B.module('fixture_prior', prior_raw, B.PRIVATE / E.PRIOR_JOB / 'run.py')
    prior_assets = B.bundle(prior)
    old_builder = B.module('fixture_old_builder_constants', prior_assets['build.py'], B.PRIVATE / 'fixture-build.py')
    _, _, _, U, _ = B.nested_chain(assets['switch-creation.py'])
    value, _ = U.payload()
    original_bindings = inputs['originalBindings']
    expectations = value['imageInputs']
    original_receipt = dict(apiImage=original_bindings['apiImage'], agentImage=original_bindings['agentImage'],
                            apiParentImage=expectations['api']['parentImage'], agentParentImage=expectations['agent']['parentImage'],
                            apiProof=expectations['api']['expectedProof'], agentProof=expectations['agent']['expectedProof'],
                            sourceCommit=expectations['sourceCommit'], status='unified-images-built-not-deployed',
                            imagesBuilt=2, mobileBuilds=0, databaseWrites=0, paidCalls=0, servicesChanged=False,
                            runtime=dict(directory=str(B.REVIEW32), manifestSha256='b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501',
                                         templateSha256='21024cc9e49d519e8a63724464c5e6138424eb224a0eb7b49b84308b885ddc66', verifiedFiles=107))
    original_raw = encoded(original_receipt)
    assert len(original_raw) == 3075 and B.sha(original_raw) == B.ORIGINAL_RECEIPT_SHA
    # All writes belong solely to disposable private tmpfs fixture setup.
    def write(path, raw, mode):
        for folder in reversed(path.parents):
            if not folder.exists():
                private = folder == B.PRIVATE or folder.is_relative_to(B.PRIVATE) or folder.parent == Path('/var/tmp')
                folder.mkdir(mode=0o700 if private else 0o755)
        if path.exists():
            path.chmod(0o600)
        path.write_bytes(raw)
        path.chmod(mode)
    write(B.ORIGINAL_RECEIPT, original_raw, 0o600)
    review = {name: base64.b64decode(raw) for name, raw in inputs['review32'].items()}
    assert B.sha(review['ai-deployment-manifest.json']) == original_receipt['runtime']['manifestSha256']
    for name, raw in review.items():
        write(B.REVIEW32 / B.relative(name), raw, 0o444)
    read32 = lambda name: (B.REVIEW32 / name).read_bytes()
    old_source = json.loads(prior_assets['context/payload/unified-release-source.json'])
    proof = dict(expectations['api']['expectedProof'])
    proof.update({key: old_source[key] for key in ('sourceCommit', 'serverFiles', 'addedServerFiles', 'changedServerFiles')})
    labels = dict(old_builder.FAILED_UNIFIED_LABELS)
    labels.update({'io.ido.unified.source-commit': E.PRIOR_SOURCE, 'io.ido.unified.source-manifest': E.PRIOR_MANIFEST})
    values = dict(status='api-hotfix-image-built-not-deployed', apiImage='sha256:' + 'a' * 64,
                  failedApiImage=old_builder.FAILED, parentImage=old_builder.PARENT, sourceCommit=E.PRIOR_SOURCE,
                  sourceManifestSha256=E.PRIOR_MANIFEST, labels=labels, layers=4, layersSameAsFailedImage=True,
                  changedPaths=old_builder.CHANGED_PATHS, treePaths=12000, apiProof=proof,
                  ledger=dict(bootstrapSelectsProfileLedger=True, displayLedgerHead='0148_display_payload_erasure_candidate', displayLedgerLength=136, orderLedgerLength=127),
                  imagesBuilt=1, servicesChanged=False, databaseWrites=0, mobileBuilds=0, paidCalls=0)
    build_ast = next(node for node in ast.parse(prior_assets['build.py']).body if isinstance(node, ast.FunctionDef) and node.name == 'build')
    result_ast = next(node.value for node in build_ast.body if isinstance(node, ast.Assign)
                      and any(isinstance(target, ast.Name) and target.id == 'result' for target in node.targets))
    keys = [keyword.arg for keyword in result_ast.keywords]
    assert set(keys) == set(values)
    old_receipt = {key: reverse_nested(values[key]) for key in keys}
    old_raw = encoded(old_receipt)
    old_disk = json.loads(old_raw)
    assert repr(old_receipt) != repr(old_disk) and list(old_receipt['apiProof']) != list(old_disk['apiProof'])
    old_sealed, old_pins = prior.seal_switch(prior_assets['switch-quota.py'], old_receipt, old_raw, read32=read32)
    wrong_old, _ = prior.seal_switch(prior_assets['switch-quota.py'], old_disk, old_raw, read32=read32)
    assert wrong_old != old_sealed
    previous = dict(receipt=old_disk, receiptRawSha256=B.sha(old_raw), pins=old_pins,
                    maintenanceSha256=B.sha(old_sealed), source=old_source)
    builder = B.module('fixture_current_builder_constants', E.bind_builder(assets['build-template.py'], previous), B.HOME / 'build.py')
    source = json.loads(assets['context/payload/unified-release-source.json'])
    new_receipt = copy.deepcopy(old_receipt)
    new_receipt.update(apiImage='sha256:' + 'b' * 64, failedApiImage=old_disk['apiImage'], sourceCommit=B.SOURCE_COMMIT,
                       sourceManifestSha256=B.SOURCE_SHA, changedPaths=builder.CHANGED_PATHS)
    new_receipt['labels'].update({'io.ido.unified.source-commit': B.SOURCE_COMMIT, 'io.ido.unified.source-manifest': B.SOURCE_SHA})
    new_receipt['apiProof'].update({key: source[key] for key in ('sourceCommit', 'serverFiles', 'addedServerFiles', 'changedServerFiles')})
    new_raw = encoded(new_receipt)
    # The fixed v2 publisher explicitly reparses the persisted JSON before sealing.
    new_disk = json.loads(new_raw)
    assert repr(new_receipt) != repr(new_disk)
    sealed, pins = E.seal_switch(assets['switch-creation.py'], new_disk, new_raw, previous, read32=read32)
    wrong_current, _ = E.seal_switch(assets['switch-creation.py'], new_receipt, new_raw, previous, read32=read32)
    assert sealed != wrong_current
    Q, X, R, U, plan = B.nested_chain(sealed)
    value, files = U.payload()
    D1, _, value = U.prepare(value, files)
    web = {name.removeprefix('web/'): raw for name, raw in files.items() if name.startswith('web/')}
    _, D8, before, after = Q.derive(X, R, U, files, D1, read32, web, plan)
    old_binding = dict(apiImage=old_disk['apiImage'], sourceCommit=E.PRIOR_SOURCE, receiptSha256=B.sha(old_raw),
                       switchSha256=B.sha(old_sealed), pins=old_pins, controllerSource=prior.CONTROLLER_SOURCE)
    binding = dict(apiImage=new_disk['apiImage'], sourceCommit=B.SOURCE_COMMIT, receiptSha256=B.sha(new_raw),
                   switchSha256=B.sha(sealed), pins=pins, controllerSource=E.CONTROLLER_SOURCE, entryPatchSource=E.REPAIR_SOURCE,
                   priorReceiptSha256=B.sha(old_raw), priorMaintenanceSha256=B.sha(old_sealed))
    old_complete = dict(aiQuotaAccountsLive=True, servicesHealthy=True, admissionOpen=True, apiImage=old_disk['apiImage'],
                        manifestSha256=old_pins['manifest'], imageReceiptSha256=B.sha(old_raw), retentionOwner=E.PRIOR_OPERATION)
    # Extract the original fixed complete_record independently, as the old
    # predecessor tests do; complete.json is C.canonical (no newline).
    tree = ast.parse(files['switch.py'])
    factory = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == 'host_class')
    klass = next(node for node in factory.body if isinstance(node, ast.ClassDef))
    method = next(node for node in klass.body if isinstance(node, ast.FunctionDef) and node.name == 'complete_record')
    environment = {'manifest': pins['manifest']}
    exec(compile(ast.Module(body=[method], type_ignores=[]), '/fixture/complete_record.py', 'exec'), environment)
    complete = environment['complete_record'](None, 'after')
    complete.update(schemaChanges=0, crowdfundingCoverFixLive=True, aiQuotaAccountsLive=True, creationDisplayFixLive=True,
                    privateImageGatewayLive=True, apiImage=new_disk['apiImage'], agentImage=D8.AGENT_IMAGE, agentPolicyChanged=False,
                    retentionOwner=B.OPERATION.name, imageReceiptSha256=B.sha(new_raw))
    private_records = {B.ENTRY: entry_raw, B.HOME / 'switch.py': sealed, B.HOME / 'binding.json': encoded(binding),
                       B.OPERATION / 'maintenance.py': sealed, B.OPERATION / 'complete.json': json.dumps(complete, sort_keys=True, separators=(',', ':')).encode('ascii'),
                       B.PRIVATE / E.PRIOR_JOB / 'run.py': prior_raw, B.PRIVATE / E.PRIOR_JOB / 'switch.py': old_sealed,
                       B.PRIVATE / E.PRIOR_JOB / 'binding.json': encoded(old_binding),
                       B.PRIVATE / E.PRIOR_OPERATION / 'maintenance.py': old_sealed,
                       B.PRIVATE / E.PRIOR_OPERATION / 'complete.json': encoded(old_complete)}
    for path, raw in private_records.items():
        write(path, raw, 0o400)
    write(E.PRIOR_RECEIPT, old_raw, 0o600)
    write(B.IMAGE_RECEIPT, new_raw, 0o600)
    for root, content in ((B.BEFORE, before), (B.RUNTIME, after)):
        for name, raw in content.items():
            write(root / name, raw, 0o444)
    write(B.RUNTIME / 'admission/open.json', encoded(dict(format='ido-ai-admission-v1', executionId=B.ID, open=True)), 0o444)
    active = False
    reads = []
    def audit(event, args):
        if not active:
            return
        if event in ('subprocess.Popen', 'os.system', 'os.mkdir', 'os.remove', 'os.rmdir', 'os.rename', 'os.chmod', 'os.chown', 'os.symlink', 'os.link', 'os.truncate'):
            raise AssertionError('authentication attempted mutation: ' + event)
        if event == 'open':
            path, mode, flags = args
            assert not flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC | os.O_APPEND), ('write attempted', path)
            reads.append(str(path))
    sys.addaudithook(audit)
    checks = []
    def run():
        nonlocal active
        active = True
        try:
            return B.authenticate_details()
        finally:
            active = False
    first = run()
    assert first['report']['runtimeFiles'] == 110 and first['report']['baselineAuthenticated'] is True
    assert first['report']['liveImagesVerified'] is False and first['report']['deploymentReady'] is False
    assert first['report']['apiImage'] == 'sha256:' + 'b' * 64
    assert first['context'] == {name.removeprefix('context/'): raw for name, raw in assets.items() if name.startswith('context/')}
    assert not any(path.startswith(('/run/credentials/', '/etc/ido-mobile-')) or path.endswith('/environ') for path in reads)
    checks.append('real default historical prepare/seal/derive with 110 Linux root-owned runtime files')
    checks.append('original quota nested insertion order recovered; current v2 persisted JSON order retained')
    negative_count = 0
    def reject(label, mutate, restore):
        nonlocal negative_count
        mutate()
        try:
            try:
                run()
            except (ValueError, OSError, KeyError, TypeError):
                negative_count += 1
            else:
                raise AssertionError('accepted invalid fixture: ' + label)
        finally:
            restore()
    def changed(path, data, label):
        raw = path.read_bytes()
        mode = stat_mode(path)
        reject(label, lambda: write(path, data, mode), lambda: write(path, raw, mode))
    # Every trust boundary has both content corruption and missing-file cases.
    boundaries = [B.ENTRY, B.IMAGE_RECEIPT, B.HOME / 'binding.json', B.HOME / 'switch.py',
                  B.OPERATION / 'maintenance.py', B.OPERATION / 'complete.json',
                  B.PRIVATE / E.PRIOR_JOB / 'run.py', E.PRIOR_RECEIPT, B.ORIGINAL_RECEIPT,
                  B.RUNTIME / 'runtime/linux-runtime-template.json', B.RUNTIME / 'ai-deployment-manifest.json',
                  B.RUNTIME / Q.EDGE]
    for path in boundaries:
        raw, mode = path.read_bytes(), stat_mode(path)
        changed(path, raw + b'\n', path.name + ':tampered')
        reject(path.name + ':missing', path.unlink, lambda path=path, raw=raw, mode=mode: write(path, raw, mode))
    checks.append('entry/receipt/binding/both maintenance/complete/historical chain/runtime tamper and missing rejected')
    changed(B.HOME / 'switch.py', wrong_current, 'incorrect current receipt order')
    changed(B.PRIVATE / E.PRIOR_JOB / 'switch.py', wrong_old, 'incorrect quota receipt order')
    changed(B.OPERATION / 'complete.json', json.dumps({**complete, 'servicesHealthy': 1}, sort_keys=True, separators=(',', ':')).encode(), 'boolean/integer mismatch')
    changed(B.IMAGE_RECEIPT, encoded({**new_disk, 'sourceCommit': '0' * 40}), 'receipt source mismatch')
    changed(B.IMAGE_RECEIPT, encoded({**new_disk, 'apiProof': {**new_disk['apiProof'], 'paidCalls': 1}}), 'receipt proof mismatch')
    # Real Linux permission/owner/link/ancestor checks, not mocked stat objects.
    target = B.RUNTIME / Q.EDGE
    reject('file wrong mode', lambda: target.chmod(0o644), lambda: target.chmod(0o444))
    reject('file wrong owner', lambda: os.chown(target, 1000, 1000), lambda: os.chown(target, 0, 0))
    reject('private directory writable', lambda: B.HOME.chmod(0o777), lambda: B.HOME.chmod(0o700))
    reject('runtime directory writable', lambda: target.parent.chmod(0o777), lambda: target.parent.chmod(0o755))
    extra = B.RUNTIME / 'unexpected.py'
    reject('unexpected runtime file', lambda: write(extra, b'not part of manifest', 0o444), extra.unlink)
    extra_dir = B.RUNTIME / 'unexpected-directory'
    reject('unexpected directory', extra_dir.mkdir, extra_dir.rmdir)
    linked = B.RUNTIME / 'linked.py'
    reject('hardlink', lambda: os.link(target, linked), linked.unlink)
    raw = target.read_bytes()
    def symlink():
        target.unlink()
        target.symlink_to(B.ORIGINAL_RECEIPT)
    def unlink_restore():
        target.unlink()
        write(target, raw, 0o444)
    reject('symlink', symlink, unlink_restore)
    checks.append('real owner/mode/ancestor/link/file-set violations rejected')
    # Reader end-check catches replacement after an initial good read.
    reader = B.Reader()
    try:
        reader.read(B.IMAGE_RECEIPT, mode=0o600)
        raw = B.IMAGE_RECEIPT.read_bytes()
        B.IMAGE_RECEIPT.unlink()
        write(B.IMAGE_RECEIPT, raw, 0o600)
        try:
            reader.recheck()
        except ValueError:
            negative_count += 1
        else:
            raise AssertionError('replacement during snapshot accepted')
    finally:
        reader.close()
    assert run()['report']['manifestSha256'] == first['report']['manifestSha256']
    wrapper_verified = False
    if inputs.get('wrapperCommand'):
        wrapped = subprocess.run(['/bin/sh', '-c', inputs['wrapperCommand']], capture_output=True, timeout=60)
        assert wrapped.returncode == 0, wrapped.stderr.decode(errors='replace')[-2000:]
        wrapped_report = json.loads(wrapped.stdout)
        expected_report = first['report']
        assert {k: v for k, v in wrapped_report.items() if k != 'observedAt'} == {k: v for k, v in expected_report.items() if k != 'observedAt'}
        wrapper_verified = True
    print(json.dumps(dict(status='host-baseline-linux-regression-passed', wrapperVerified=wrapper_verified, realLinux=True,
                          fixture=inputs['fixture'], authenticatedFiles=110, negativeCases=negative_count,
                          checks=checks, defaultPrepare=True, originalReceiptPinMatched=True,
                          mutatingAuthenticationEvents=0, dockerInvokedDuringAuthentication=False,
                          currentHostReceiptCaptured=False, serverChanged=False, deploymentReady=False)))


def stat_mode(path):
    return path.stat().st_mode & 0o7777


def local_runner(wrapper_command=None):
    B = load(HERE / 'host-baseline.py')
    def rejected(fn):
        try:
            fn()
        except (ValueError, OSError):
            return
        raise AssertionError('negative pure validation accepted')
    rejected(lambda: B.inflated('x' * (B.MAX_ENCODED + 1), '0' * 64))
    compressed = base64.b85encode(gzip.compress(b'x' * (B.MAX_INFLATED + 1))).decode()
    rejected(lambda: B.inflated(compressed, B.sha(b'x' * (B.MAX_INFLATED + 1))))
    rejected(lambda: B.inflated(base64.b85encode(gzip.compress(b'code')).decode(), '0' * 64))
    for name in ('../secret', '/etc/secret', 'a//b', 'a/./b', 'a\\b'):
        rejected(lambda name=name: B.relative(name))
    rejected(lambda: B.decode_json(b'{"x":1,"x":2}'))
    rejected(lambda: B.decode_json(b'{"x":NaN}'))
    # This fixture is the original read32 material; a fixed manifest pin is
    # verified before any content is transferred to the disposable Linux tree.
    review_root = ROOT / '.tmp/live-runtime/live-review32'
    manifest_raw = (review_root / 'ai-deployment-manifest.json').read_bytes()
    assert B.sha(manifest_raw) == 'b38d5af0c7157bfa56cea897fab162b30ffe7ca3df6fe24684edc12271e66501'
    manifest = json.loads(manifest_raw)
    review = {name: (review_root / name).read_bytes() for name in manifest['files']}
    for name, raw in review.items():
        assert {'bytes': len(raw), 'sha256': B.sha(raw)} == manifest['files'][name]
    review['ai-deployment-manifest.json'] = manifest_raw
    # Read committed original bindings as AST data; never execute a deployment tool.
    original_tree = ast.parse((ROOT / 'ops/hotfix-0148-20261107/prepare-recovery.py').read_bytes())
    original_node = next(node.value for node in original_tree.body if isinstance(node, ast.Assign)
                         and any(isinstance(target, ast.Name) and target.id == 'ORIGINAL' for target in node.targets))
    assert isinstance(original_node, ast.Call) and isinstance(original_node.func, ast.Name) and original_node.func.id == 'dict' and not original_node.args
    original = {item.arg: ast.literal_eval(item.value) for item in original_node.keywords}
    assert all(type(key) is str for key in original)
    inputs = dict(fixture='synthetic-authentication-regression-not-server-evidence', originalBindings=original,
                  entryGzip=base64.b64encode((ROOT / 'deliverables/creation-display-release-20261111-v2/sealed-entry-v2.py.gz').read_bytes()).decode(),
                  priorGzip=base64.b64encode((ROOT / 'deliverables/ai-quota-release-20261110-v1/ai-quota-release-20261110-v1.py.gz').read_bytes()).decode(),
                  review32={name: base64.b64encode(raw).decode() for name, raw in review.items()})
    if wrapper_command is not None:
        inputs['wrapperCommand'] = wrapper_command
    docker = ['docker', '--context', 'desktop-linux']
    image = subprocess.check_output(docker + ['image', 'inspect', 'python:3.12-slim', '--format', '{{.Id}}'], text=True).strip()
    assert image.startswith('sha256:')
    command = docker + ['run', '--rm', '-i', '--pull=never', '--network=none', '--read-only', '--user=0:0',
                         '--cap-drop=ALL', '--cap-add=CHOWN', '--security-opt=no-new-privileges',
                         '--hostname=ido-staging-app-01', '--tmpfs', '/var/tmp:rw,mode=1777', '--tmpfs', '/srv:rw,mode=755',
                         '--tmpfs', B.PRIVATE.as_posix() + ':rw,mode=700',
                         '--volume', str(HERE / 'host-baseline.py') + ':/input/host-baseline.py:ro',
                         '--volume', str(Path(__file__).resolve()) + ':/input/test_host_baseline.py:ro',
                         '--entrypoint=python', image, '-I', '-B', '/input/test_host_baseline.py', '--linux-fixture']
    result = subprocess.run(command, input=json.dumps(inputs).encode(), capture_output=True, timeout=240)
    assert result.returncode == 0, result.stderr.decode(errors='replace')[-6000:] + result.stdout.decode(errors='replace')[-1000:]
    report = json.loads(result.stdout)
    report.update(localLinuxImage=image, pureNegativeCases=10, localDockerContext='desktop-linux')
    print(json.dumps(report, sort_keys=True))


if __name__ == '__main__':
    if sys.argv[1:] == ['--linux-fixture']:
        linux_fixture()
    else:
        assert not sys.argv[1:]
        local_runner()
