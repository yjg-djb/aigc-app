"""Prepare a selective API sibling build; production image IDs bind only on the host.

The context is committed source, not the working tree. Local receipts exercise the
same builder without being passed off as server receipts. No service switch occurs.
"""
import argparse, copy, hashlib, importlib.util, json, re, subprocess, tarfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/creation-display-release-20261111'
WORK = ROOT / '.tmp/creation-display-release-20261111-v1'
OLD = ROOT / '.tmp/ai-quota-release-20261110-v1'
BASE_COMMIT = '4592d90035abd9f7f0361ad7dbf8b53b0c76caa0'
FIX = '3b34e5c7dfa5665bcf90ba42358bad9dc510f546'
BASE_MANIFEST = 'b6b687353fa5126c5d242ca9f3458682ce16bc685653f65f5862439170519718'
PRIOR_SOURCE_COMMIT = '1f55f64947997dc2bbd34e85e982f5c5c4a086e4'
PRIOR_SOURCE_FILES = ('server/context/design-zones.ts', 'server/context/display-try-on.ts')
DEPENDENCIES = ('server/context/manufacturing-constraint-types.ts',)
BASE_PARENT_LABEL = 'sha256:66515b6db4640850f968d6686823e6373e028b05b9eb5474516ff8d9398294e7'
FILES = tuple('''server/candidates/agent-app-runtime.ts
server/candidates/designer-session-service.ts
server/candidates/wearable-resources.ts
server/context/agent-app-draft.ts
server/context/agent-app-task.ts
server/context/ai-guide.ts
server/context/design-text.ts
server/context/design-zones.ts
server/context/designer-generation-preflight.ts
server/context/designer-generation.ts
server/context/display-try-on.ts
server/engines/designer-guide-prompt.ts
server/orchestration/agent-app-draft-service.ts
server/orchestration/agent-app-task-service.ts
server/orchestration/agent-draft-submission.ts
server/orchestration/display-source-preflight.ts
server/orchestration/vehicle-product-draft-service.ts
server/orchestration/vehicle-product-task-service.ts
server/orchestration/wearable-draft-service.ts
server/orchestration/wearable-task-service.ts
server/storage/postgres/agent-app-draft-repository.ts
server/storage/postgres/agent-app-task-repository.ts
server/storage/postgres/designer-session-repository.ts
server/storage/postgres/vehicle-product-admission-repository.ts
server/storage/postgres/wearable-admission-repository.ts'''.splitlines())


def require(value, code):
    if not value:
        raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
def blob(commit, name): return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))


def write(path, raw):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)


def module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def replace_once(raw, before, after):
    require(raw.count(before) == 1, 'CREATION_RELEASE_PATCH_ANCHOR')
    return raw.replace(before, after, 1)


def prepare():
    old = {p.relative_to(OLD / 'context').as_posix(): p.read_bytes()
           for p in (OLD / 'context').rglob('*') if p.is_file()}
    require(sha(old['payload/unified-release-source.json']) == BASE_MANIFEST, 'CREATION_RELEASE_BASE_MANIFEST')
    baseline = json.loads(old['payload/unified-release-source.json'])
    require(baseline['sourceCommit'] == BASE_COMMIT, 'CREATION_RELEASE_BASE_COMMIT')
    names = subprocess.check_output(['git', 'diff', '--name-only', BASE_COMMIT, FIX, '--', 'server/'], cwd=ROOT, text=True).splitlines()
    require(tuple(names) == FILES and len(FILES) == 25, 'CREATION_RELEASE_SERVER_SCOPE')
    source, new = copy.deepcopy(baseline), dict(old)
    selected = tuple(sorted(FILES + DEPENDENCIES))
    prior_sources = {}
    for name in selected:
        prior_commit = PRIOR_SOURCE_COMMIT if name in PRIOR_SOURCE_FILES else BASE_COMMIT
        previous = subprocess.run(['git', 'show', prior_commit + ':' + name], cwd=ROOT, capture_output=True)
        if name in baseline['files']:
            require(previous.returncode == 0 and pin(previous.stdout) == baseline['files'][name], 'CREATION_RELEASE_PRIOR_SOURCE_' + name)
        else:
            require(previous.returncode != 0 or name in DEPENDENCIES, 'CREATION_RELEASE_UNEXPECTED_NEW_SOURCE')
        if name in PRIOR_SOURCE_FILES:
            prior_sources[name] = dict(sourceCommit=prior_commit, **baseline['files'][name], note='Exact pre-09b9f0c99 type-refactor bytes, verified from real quota local image.')
        raw = blob(FIX, name)
        new['payload/' + name] = raw
        source['files'][name] = pin(raw)
    # Preserve the actual overlay's parent inventory, rather than assuming HEAD's
    # entire tree was already live in the selective quota release.
    with tarfile.open(ROOT / 'deliverables/display-erasure-release-20261106-v2/display-erasure-api-20261106-v2.tar.gz') as archive:
        parent = json.load(archive.extractfile('context/api/payload/display-erasure-source.json'))
    source['sourceCommit'] = FIX
    source['serverFiles'] = len(source['files'])
    source['changedServerFiles'] = sum(name in parent['files'] and value['sha256'] != parent['files'][name]['sha256'] for name, value in source['files'].items())
    source['addedServerFiles'] = sum(name not in parent['files'] for name in source['files'])
    source['selectivePatch'] = dict(baseSourceCommit=BASE_COMMIT, baseSourceManifestSha256=BASE_MANIFEST, fixCommit=FIX, files=selected, fullMainlineRelease=False, priorSourceOverrides=prior_sources, typeDependencies=DEPENDENCIES)
    new['payload/unified-release-source.json'] = canonical(source)
    digest = sha(new['payload/unified-release-source.json'])
    new['Dockerfile'] = old['Dockerfile'].replace(BASE_MANIFEST.encode(), digest.encode()).replace(BASE_COMMIT.encode(), FIX.encode())
    changed = sorted(name for name in set(old) | set(new) if old.get(name) != new.get(name))
    require(changed == sorted(['Dockerfile', 'payload/unified-release-source.json'] + ['payload/' + name for name in selected]), 'CREATION_RELEASE_CONTEXT_SCOPE')
    changed_paths = sorted('/app/' + name.removeprefix('payload/') for name in changed if name.startswith('payload/'))
    for name, raw in new.items(): write(WORK / 'context' / name, raw)
    # Keep the previously reviewed complete-tree/config/layer/verifier checks.
    builder = blob(FIX, 'ops/hotfix-0148-20261107/build-api.py').decode()
    builder = replace_once(builder, "('changedServerFiles', 'addedServerFiles')", "('changedServerFiles', 'addedServerFiles', 'serverFiles')")
    builder = replace_once(builder, 'len(counts) == 2', 'len(counts) == 3')
    extra = blob(FIX, 'ops/crowdfunding-cover-20261110/image-preflight-v2.py').decode()
    extra = extra[extra.index('METADATA_PROGRAM ='):extra.index('\ndef prior_rows')]
    builder = replace_once(builder, '\ndef build(context, receipt):', '\n' + extra + '\ndef build(context, receipt):')
    builder = replace_once(builder, '    files = verify_context(context)', '    files = verify_context(context)\n    metadata = verify_metadata(FAILED)')
    builder = replace_once(builder, '    old_proof, new_proof = proof(', "    require(verify_metadata(built) == metadata, 'HOTFIX_ENGINE_METADATA_CHANGED')\n    old_proof, new_proof = proof(")
    builder = replace_once(builder, "    # Only the commit and the manifest's own file counts", "    require(old_proof.get('sourceCommit') == " + repr(BASE_COMMIT) + ", 'HOTFIX_BASELINE_SOURCE_COMMIT')\n    # Only the commit and the manifest's own file counts")
    constants = dict(FAILED_SOURCE_MANIFEST=BASE_MANIFEST, HOTFIX_COMMIT=FIX, HOTFIX_SOURCE_MANIFEST=digest,
                     CONTEXT={name: pin(raw) for name, raw in new.items()}, ALIAS='ido-unified-api-parent:' + BASE_PARENT_LABEL[7:], CHANGED_PATHS=changed_paths)
    for key, value in constants.items():
        builder = replace_once(builder, '\n' + key + ' = None', '\n' + key + ' = ' + repr(value))
    compile(builder, 'build-template.py', 'exec')
    write(WORK / 'build-template.py', builder.encode())
    scope = dict(status='selective-creation-display-context-prepared-unbound', fixCommit=FIX,
                 baselineSourceCommit=BASE_COMMIT, baselineSourceManifestSha256=BASE_MANIFEST,
                 sourceManifestSha256=digest, files=selected, changedPaths=changed_paths,
                 priorSourceOverrides=prior_sources, typeDependencies=DEPENDENCIES,
                 counts={key: source[key] for key in ('serverFiles', 'addedServerFiles', 'changedServerFiles')},
                 builderTemplateSha256=sha(builder.encode()), contextFiles=len(new),
                 productionReceiptBound=False, agentProductionChanged=False, schemaChanges=0, mobileBuilds=0,
                 note='API-only context. Edge/runtime assembly and mobile binaries are separately controlled.')
    write(HERE / 'scope.json', json.dumps(scope, indent=2).encode() + b'\n')
    return scope


def bind_builder(raw, receipt):
    require(receipt.get('sourceCommit') == BASE_COMMIT and receipt.get('sourceManifestSha256') == BASE_MANIFEST, 'CREATION_RELEASE_RECEIPT_SOURCE')
    expected_labels = {'io.ido.unified.parent-image': BASE_PARENT_LABEL, 'io.ido.unified.source-commit': BASE_COMMIT, 'io.ido.unified.source-manifest': BASE_MANIFEST}
    require(receipt.get('labels') == expected_labels and receipt.get('status') == 'api-hotfix-image-built-not-deployed', 'CREATION_RELEASE_RECEIPT_LABELS')
    for key in ('apiImage', 'parentImage'):
        require(re.fullmatch('sha256:[a-f0-9]{64}', receipt.get(key, '')) is not None, 'CREATION_RELEASE_RECEIPT_IMAGE')
    for key, value in dict(PARENT=receipt['parentImage'], FAILED=receipt['apiImage'], FAILED_UNIFIED_LABELS=receipt['labels']).items():
        raw = replace_once(raw, '\n' + key + ' = None', '\n' + key + ' = ' + repr(value))
    compile(raw, 'bound-build.py', 'exec')
    return raw


def prepare_local():
    scope = prepare()
    raw = (OLD / 'local-image-receipt.json').read_bytes()
    receipt = json.loads(raw)
    builder = bind_builder((WORK / 'build-template.py').read_text(), receipt)
    local_alias = 'ido-creation-display-rehearsal-parent:20261111'
    builder = replace_once(builder, "\nALIAS = 'ido-unified-api-parent:" + BASE_PARENT_LABEL[7:] + "'", '\nALIAS = ' + repr(local_alias))
    for path in (WORK / 'context').rglob('*'):
        if path.is_file():
            name = path.relative_to(WORK / 'context').as_posix()
            data = path.read_bytes()
            if name == 'Dockerfile':
                data = replace_once(data, ('FROM ido-unified-api-parent:' + BASE_PARENT_LABEL[7:]).encode(), ('FROM ' + local_alias).encode())
            write(WORK / 'local-context' / name, data)
    # CONTEXT is a generated one-line literal. Change only its Dockerfile hash for
    # the local parent alias; this is not used by the host delivery.
    context = {p.relative_to(WORK / 'local-context').as_posix(): pin(p.read_bytes()) for p in (WORK / 'local-context').rglob('*') if p.is_file()}
    builder = re.sub(r'^CONTEXT = .*?  #', lambda _: 'CONTEXT = ' + repr(context) + '  #', builder, flags=re.M)
    write(WORK / 'local-build.py', builder.encode())
    write(WORK / 'local-baseline-binding.json', json.dumps(dict(kind='local-rehearsal-only', receiptPath=str(OLD / 'local-image-receipt.json'), rawReceiptSha256=sha(raw), apiImage=receipt['apiImage'], parentImage=receipt['parentImage']), indent=2).encode() + b'\n')
    return scope


def local_build():
    builder = module('creation_display_local_builder', WORK / 'local-build.py')
    def docker(*args, data=None, timeout=60):
        result = subprocess.run(['docker', *args], input=data, capture_output=True, timeout=timeout)
        if result.returncode:
            write(WORK / 'docker-error.log', result.stdout + result.stderr)
            raise ValueError('LOCAL_DOCKER_ERROR_SEE_LOG')
        return result.stdout
    builder.docker = docker
    builder.host_ok = lambda: True  # Local transport only; all image checks remain.
    def write_receipt(path, value):
        with path.open('x', encoding='utf-8', newline='\n') as stream:
            json.dump(value, stream, sort_keys=True)
            stream.write('\n')
    builder.write_receipt = write_receipt
    return builder.build(WORK / 'local-context', WORK / 'local-image-receipt.json')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['prepare', 'prepare-local', 'build-local'])
    args = parser.parse_args()
    result = prepare() if args.action == 'prepare' else prepare_local() if args.action == 'prepare-local' else local_build()
    print(json.dumps(result, sort_keys=True))
