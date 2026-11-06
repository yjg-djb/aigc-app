"""Seal the six-file erasure compatibility overlay on the observed review31 API, never the whole development branch."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
BASE = 'd01921cbe34776ab22710714dea3a5c6a25d6183'
PARENT = 'sha256:447b1357990a2bcc63c86f461fda55bc09a9ee214d9a4cd8093a778198894d14'
PARENT_SOURCE = 'ffcb43d69fc1abdbbe06f961ef7a01a86e3c0e8179d319d62658778ac003b024'
AGENT = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'
CORE = '2d2a29cf1'
FILES = ['server/storage/postgres/account-deletion-execution.ts', 'server/orchestration/account-deletion-worker.ts',
    'server/storage/postgres/account-display-erasure.ts', 'server/storage/postgres/display-source-erasure-candidate.ts',
    'server/storage/postgres/display-payload-erasure-candidate.ts']
FILENAME = 'display-erasure-api-20261106-v2.tar.gz'

def require(ok, code='ERASURE_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)

def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()
def pin(raw): return {'bytes': len(raw), 'sha256': sha(raw)}
def git(*args): return subprocess.check_output(['git', *args], cwd=ROOT)
def blob(commit, path): return git('show', commit + ':' + path)

def old_exporter():
    spec = importlib.util.spec_from_file_location('review28_export', ROOT/'ops/creation-review28-release-20261104/prepare-images.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module

def verifier():
    raw = (ROOT/'ops/creation-review28-release-20261104/verify-api-image.mjs').read_text(encoding='utf-8')
    raw = raw.replace('review28-release-source.json', 'display-erasure-source.json').replace('ido-review28-release-overlay-v1', 'ido-display-erasure-release-overlay-v1')
    raw = raw.replace('./verify-review28-auth-hardening.mjs', './verify-display-erasure-auth-hardening.mjs')
    raw = raw.replace("const PARENT_SOURCE = '8c3b532ae4a6ac1da212019ce3ea18ec67a333564d4238e5b5c3e361c407300f';", f"const PARENT_SOURCE = '{PARENT_SOURCE}';")
    needle = '  await verifyAuthHardening(root);'
    require(raw.count(needle) == 1)
    extra = '''  const erasure = await load('server/storage/postgres/account-display-erasure.ts');
  const sources = await load('server/storage/postgres/display-source-erasure-candidate.ts');
  const payloads = await load('server/storage/postgres/display-payload-erasure-candidate.ts');
  requireValue(sources.displaySourceErasureFunctions.length === 1 && payloads.displayPayloadErasureFunctions.length === 6, 'REVIEW_ERASURE_FUNCTIONS');
  requireValue(await erasure.assertDisplayErasureCoverage({ async query() { return { rows: [{ items: false, grants: false, vehicle: false }] }; } }) === false, 'REVIEW_ERASURE_LEGACY');
  let refused = false, calls = 0;
  try { await erasure.assertDisplayErasureCoverage({ async query() { return { rows: calls++ === 0 ? [{ items: true, grants: true, vehicle: true }] : [] }; } }); }
  catch (error) { refused = error.message === 'ACCOUNT_DELETION_DISPLAY_COVERAGE_REQUIRED'; }
  requireValue(refused && bootstrapSource.includes('account_deletion_deferred') && workerSource.includes('ACCOUNT_DELETION_DEFERRED'), 'REVIEW_ERASURE_COVERAGE');
'''
    raw = raw.replace(needle, extra + needle).replace("status: 'review28-api-source-verified'", "displayErasureCompatibility: true, status: 'display-erasure-api-source-verified'")
    return raw.encode()

def auth_verifier():
    raw = (ROOT/'ops/creation-review28-release-20261104/verify-auth-hardening.mjs').read_text(encoding='utf-8')
    needle = '        queries.push({ sql, params });'
    require(raw.count(needle) == 1, 'ERASURE_AUTH_FIXTURE_ANCHOR')
    # The old offline DB stub knew no display-catalog query. Represent the real 0138 catalog,
    # preserving every auth/worker assertion and the production fail-closed check.
    return raw.replace(needle, needle + '''
        if (sql.includes("to_regclass('public.ai_wearable_items')")) return { rows: [{ items: false, grants: false, vehicle: false }], rowCount: 1 };''').encode()

def builder():
    raw = (ROOT/'ops/creation-review28-release-20261104/build-images.py').read_text(encoding='utf-8')
    proof = json.loads((ROOT/'ops/creation-review28-release-20261104/observed-image-receipt.json').read_bytes())['apiProof']
    pins = {'API_PARENT': PARENT, 'API_PARENT_SOURCE': PARENT_SOURCE, 'RUNTIME_MANIFEST': '172e56a4b55f2cd49791aa546d010087bd7da19122854197839f9d32ef3785c8',
        'RUNTIME_TEMPLATE': '1b19819ff2cb3019a04a8c8f7ce8a5a20cdc521a4a787e88abc47b3ea4272b2c', 'API_PARENT_PROOF': proof}
    for key, value in pins.items():
        raw, count = re.subn(r'^' + key + r' = .+$', lambda _: key + ' = ' + repr(value), raw, flags=re.M)
        require(count == 1, 'ERASURE_BUILD_PIN')
    raw = raw.replace("BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review27-20261104-v1')", "BEFORE = Path('/srv/ido-mobile-candidate-v1/creation-review31-20261104-v1')")
    raw = raw.replace('review28', 'display-erasure').replace('creation-display-erasure', 'display-erasure')
    raw = raw.replace("'/app/verify-review27-release-image.mjs'", "'/app/verify-review28-release-image.mjs'")
    raw = raw.replace("'/app/verify-display-erasure-release-image.mjs'", "'/app/verify-display-erasure-image.mjs'")
    raw = raw.replace("dict(status='display-erasure-api-source-verified'", "dict(displayErasureCompatibility=True, status='display-erasure-api-source-verified'")
    # The historical parent proof must retain its own exact status after renaming our release.
    raw = re.sub(r'^API_PARENT_PROOF = .+$', lambda _: 'API_PARENT_PROOF = ' + repr(proof), raw, flags=re.M)
    compile(raw, 'build-images.py', 'exec')
    return raw.encode()

def assemble(commit):
    old = old_exporter()
    base = old.tree(BASE, 'server/')
    require(len(base) == 604, 'ERASURE_BASELINE_TREE')
    core = git('rev-parse', '--verify', CORE+'^{commit}').decode().strip()
    server = dict(base)
    for name in FILES:
        require(blob(commit, name) == blob(core, name), 'ERASURE_UNREVIEWED_SOURCE')
        server[name] = blob(core, name)
    line = b'    else apiLogger.info("account_deletion_completed", { requestId: event.requestId, identity: event.identity, counts: event.counts });'
    require(base['server/bootstrap.mjs'].count(line) == 1, 'ERASURE_BOOTSTRAP_ANCHOR')
    server['server/bootstrap.mjs'] = base['server/bootstrap.mjs'].replace(line,
        b'    else if (event.code === "ACCOUNT_DELETION_DEFERRED") apiLogger.info("account_deletion_deferred", { requestId: event.requestId, reason: event.reason });\n' + line)
    changed = sorted(n for n in server if n in base and base[n] != server[n]); added = sorted(set(server)-set(base))
    require(len(changed) == 3 and len(added) == 3, 'ERASURE_OVERLAY_SCOPE')
    manifest = canonical(dict(format='ido-display-erasure-release-overlay-v1', sourceCommit=commit, implementationCommit=core, baselineCommit=BASE,
        parentImage=PARENT, parentSourceManifestSha256=PARENT_SOURCE, serverFiles=len(server), changedServerFiles=3, addedServerFiles=3,
        files={n: pin(b) for n,b in sorted(server.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    payload = {n: server[n] for n in changed+added}
    payload.update({'display-erasure-source.json': manifest, 'verify-display-erasure-image.mjs': verifier(),
        'verify-display-erasure-auth-hardening.mjs': auth_verifier()})
    alias = 'ido-erasure-api-parent:' + PARENT[7:]
    labels = {'io.ido.display-erasure.source-commit': commit, 'io.ido.display-erasure.source-manifest': sha(manifest), 'io.ido.display-erasure.parent-image': PARENT}
    dockerfile = f'FROM {alias}\nUSER root\nCOPY --chown=1000:1000 payload/ /app/\nUSER 1000:1000\nRUN node /app/verify-display-erasure-image.mjs {sha(manifest)}\n'
    dockerfile += 'LABEL ' + ' '.join(k+'="'+v+'"' for k,v in labels.items()) + '\n'
    files = {'api/payload/'+n: b for n,b in payload.items()}; files['api/Dockerfile'] = dockerfile.encode()
    inputs = canonical(dict(format='ido-display-erasure-release-image-inputs-v1', sourceCommit=commit,
        api=dict(parentImage=PARENT, parentAlias=alias, parentSourceManifestSha256=PARENT_SOURCE, sourceSha256=sha(manifest), labels=labels, serverFiles=len(server), changedServerFiles=3, addedServerFiles=3),
        agent=dict(parentImage=AGENT, unchanged=True), files={n: pin(b) for n,b in sorted(files.items())}))
    files['inputs.json'] = inputs
    contents = {'context/'+n:b for n,b in files.items()}; contents['build-images.py'] = builder()
    return contents, server, manifest, inputs

def export(commit, destination, rehearsal=None):
    commit = git('rev-parse', '--verify', commit+'^{commit}').decode().strip()
    contents, server, manifest, inputs = assemble(commit)
    packed = old_exporter().tar_bytes(contents)
    unit = 'ido-display-erasure-images-' + commit[:12]; directory = '/var/tmp/'+unit
    launcher = (HERE/'launch-template.py').read_text(encoding='utf-8').replace('creation-review28', 'display-erasure')
    for key,value in dict(ARCHIVE='/home/ecs-user/'+FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=sha(inputs)).items():
        marker=key+' = None'; require(launcher.count(marker)==1); launcher=launcher.replace(marker,key+' = '+repr(value))
    compile(launcher, 'launcher', 'exec')
    command='# 先将 '+FILENAME+' 上传到 /home/ecs-user/。在同一台服务器整段执行一次。\n# 构建并离线核验后端补丁镜像，现有服务继续运行。\nsudo -n python3 -I -B - <<\'IDO_ERASURE_BUILD\'\n'+launcher+'\nIDO_ERASURE_BUILD\n'
    progress=f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 8 {directory}/progress.log\nsudo -n test ! -f {directory}/receipt.json || sudo -n cat {directory}/receipt.json\n'
    report=dict(sourceCommit=commit, implementationCommit=CORE, baselineCommit=BASE, parentImage=PARENT, archiveSha256=sha(packed), archiveBytes=len(packed),
        sourceManifestSha256=sha(manifest), receipt=directory+'/receipt.json', serverExecuted=False, servicesChanged=False, databaseWrites=0, mobileBuilds=0,
        changedFiles=FILES+['server/bootstrap.mjs'])
    out=Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name,raw in {FILENAME:packed,'01构建注销兼容镜像.txt':command.encode(),'02查看构建结果.txt':progress.encode(),'image-handoff.json':json.dumps(report,ensure_ascii=False,indent=2).encode()}.items():
        path=out/name; require(not path.exists() or path.read_bytes()==raw,'ERASURE_EXPORT_EXISTS'); path.write_bytes(raw)
    if rehearsal:
        folder=Path(rehearsal); require(not folder.exists(),'ERASURE_REHEARSAL_EXISTS'); folder.mkdir(parents=True)
        local={**server,'display-erasure-source.json':manifest,'verify-display-erasure-image.mjs':verifier(),
            'verify-display-erasure-auth-hardening.mjs':auth_verifier(),
            'verify-checkout-bootstrap.mjs':(ROOT/'ops/checkout-direct/verify-bootstrap.mjs').read_bytes(), 'package.json':b'{"type":"module"}'}
        for name,raw in local.items():
            path=folder/name; path.parent.mkdir(parents=True,exist_ok=True); path.write_bytes(raw)
    return report

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination');parser.add_argument('--rehearsal')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.destination,args.rehearsal),ensure_ascii=False))
