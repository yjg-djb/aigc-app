"""Seal only the six crowdfunding files on the recorded live API source; export a read-only host probe."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
HERE = ROOT / 'ops/crowdfunding-cover-20261110'
BASELINE_WORK = ROOT / '.tmp/crowdfunding-release-20261110'
WORK = ROOT / '.tmp/crowdfunding-release-20261110-v2'
OUT = Path('C:/Users/pp/Documents/Codex/ido-claude-full-20261013/deliverables/crowdfunding-cover-release-20261110-v2')
BASELINE = 'dcb1043d07d2994dca8b01fc9b9dd8cc0d995e7b'
FIX = '7a15b1a89dbf007fd0ef470c357452be3c969aa7'
BEFORE = 'b17da62af8c2cd492d505c1e0be274793142a4aa'
FILES = ('server/bootstrap.mjs', 'server/context/crowdfunding.ts', 'server/context/product-assets.ts',
         'server/engines/product-photo-oss-storage.ts', 'server/orchestration/crowdfunding-service.ts',
         'server/storage/postgres/crowdfunding-repository.ts')


def sha(raw): return hashlib.sha256(raw).hexdigest()
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()
def blob(commit, name): return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)
def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and path.read_bytes() != data and not path.is_relative_to(WORK) and path.name != 'release-scope.json':
        raise ValueError('EXPORT_EXISTING_FILE_CHANGED:' + path.name)
    path.write_bytes(data)


def main():
    observed = json.loads((ROOT / 'ops/hotfix-0148-20261107/observed-image-receipt-v5.json').read_bytes())['receipt']
    live = json.loads((ROOT / 'ops/plan-b-ark-policy-v6-20261108/observed-plan-b-live.json').read_bytes())
    folder = BASELINE_WORK / 'baseline-rehearsal/bundle/context/api'
    old = {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob('*') if p.is_file()}
    # Historical exporter read this file from the Windows checkout. The live image has committed LF bytes.
    old['payload/verify-unified-extensions.mjs'] = blob(BASELINE, 'ops/unified-release-20261107/verify-extensions.mjs')
    manifest = json.loads(old['payload/unified-release-source.json'])
    assert sha(old['payload/unified-release-source.json']) == observed['sourceManifestSha256']
    assert manifest['sourceCommit'] == BASELINE
    new = dict(old)
    for name in FILES:
        before, after = blob(BASELINE, name), blob(FIX, name)
        assert before == blob(BEFORE, name), 'Baseline differs before fix: ' + name
        assert sha(before) == manifest['files'][name]['sha256']
        assert before != after
        new['payload/' + name] = after
        manifest['files'][name] = {'bytes': len(after), 'sha256': sha(after)}
    parent = json.loads((BASELINE_WORK / 'baseline-rehearsal/api/display-erasure-source.json').read_bytes()) if (BASELINE_WORK / 'baseline-rehearsal/api/display-erasure-source.json').exists() else None
    if parent is None:
        with tarfile.open(ROOT / 'deliverables/display-erasure-release-20261106-v2/display-erasure-api-20261106-v2.tar.gz') as archive:
            parent = json.load(archive.extractfile('context/api/payload/display-erasure-source.json'))
    manifest['changedServerFiles'] = sum(name in parent['files'] and pin['sha256'] != parent['files'][name]['sha256'] for name, pin in manifest['files'].items())
    manifest['sourceCommit'] = FIX
    manifest['selectivePatch'] = {'baseSourceCommit': BASELINE, 'fixCommit': FIX, 'files': list(FILES), 'fullMainlineRelease': False}
    new['payload/unified-release-source.json'] = canonical(manifest)
    newsha = sha(new['payload/unified-release-source.json'])
    new['Dockerfile'] = old['Dockerfile'].replace(observed['sourceManifestSha256'].encode(), newsha.encode()).replace(BASELINE.encode(), FIX.encode())
    # The historical verifier used a fake hash. Exercise the real accepted path and exact public prefix instead.
    verifier = old['payload/verify-unified-image.mjs'].decode()
    fixture = "cover_url: '/api/store-product-photos/s/a.webp'"
    replacement = "cover_url: `/api/store-product-photos/${store}/${hash}.webp`"
    assert verifier.count(fixture) == 1
    verifier = verifier.replace(fixture, replacement)
    anchor = '  let cfRangesRefused = false;'
    assertions = """  const cfBase = 'https://staging.fcztcx.com/mobile-candidate/app-api';
  const cfFull = cfBase + cfDraft.cover_url;
  requireValue(cfContext.normalizeCampaignDraft({...cfDraft, cover_url: cfFull}, cfBase).cover_url === cfFull, 'CROWDFUNDING_FULL_UPLOAD_URL');
  for (const invalid of [cfFull.replace('staging.fcztcx.com', 'untrusted.invalid'), cfFull + '?x=1', '/api/store-product-photos/s/a.webp']) {
    let rejected = false;
    try { cfContext.normalizeCampaignDraft({...cfDraft, cover_url: invalid}, cfBase); } catch { rejected = true; }
    requireValue(rejected, 'CROWDFUNDING_INVALID_UPLOAD_URL_ACCEPTED');
  }
"""
    assert verifier.count(anchor) == 1
    new['payload/verify-unified-image.mjs'] = verifier.replace(anchor, assertions + anchor).encode()
    changed = sorted(n for n in new if new[n] != old.get(n))
    expected = sorted(['Dockerfile', 'payload/unified-release-source.json', 'payload/verify-unified-image.mjs'] + ['payload/' + n for n in FILES])
    assert changed == expected
    assert set(new) - set(old) <= {'payload/' + n for n in FILES}
    for name, data in new.items(): write(WORK / 'selective-context' / name, data)
    builder = blob(FIX, 'ops/hotfix-0148-20261107/build-api.py').decode()
    # Keep the proven original 0700 directories / 0400 files tar rules. The server confirmed both, uid/gid 1000.
    extra = (HERE / 'image-preflight-v2.py').read_text(encoding='utf-8').replace('\r\n', '\n')
    builder = builder.replace('\ndef build(context, receipt):', '\n' + extra + '\ndef build(context, receipt):', 1)
    anchor = "    files = verify_context(context)"
    assert builder.count(anchor) == 1
    builder = builder.replace(anchor, anchor + "\n    previous_attempt = verify_previous_attempt()\n    engine_metadata = verify_metadata(FAILED)", 1)
    anchor = "    old_proof, new_proof = proof(FAILED, FAILED_SOURCE_MANIFEST), proof(built, HOTFIX_SOURCE_MANIFEST)"
    assert builder.count(anchor) == 1
    builder = builder.replace(anchor, "    require(verify_metadata(built) == engine_metadata, 'HOTFIX_ENGINE_METADATA_CHANGED')\n" + anchor, 1)
    anchor = '    write_receipt(receipt, result)'
    assert builder.count(anchor) == 1
    builder = builder.replace(anchor, "    require(verify_previous_attempt() == previous_attempt, 'HOTFIX_PREVIOUS_ATTEMPT_CHANGED')\n    result.update(previousAttempt=previous_attempt, engineMetadata=engine_metadata)\n" + anchor, 1)
    write(WORK / 'build-image-template.py', builder.encode())
    # Mirror the selected API source for the existing image verifier and compatibility tests.
    for directory, dirs, files in os.walk(BASELINE_WORK / 'baseline-rehearsal/api', followlinks=False):
        dirs[:] = [name for name in dirs if name != 'node_modules']
        for filename in files:
            path = Path(directory) / filename
            name = path.relative_to(BASELINE_WORK / 'baseline-rehearsal/api').as_posix()
            write(WORK / 'selective-api' / name, new.get('payload/' + name, path.read_bytes()))
    for name in FILES: write(WORK / 'selective-api' / name, new['payload/' + name])
    expected = dict(manifestSha256=live['runtimeManifestSha256'], templateSha256=live['runtimeTemplateSha256'],
                    apiImage=live['apiImage'], agentImage=live['agentImage'], schema=live['schema'],
                    sourceFiles={n: sha(blob(BASELINE, n)) for n in FILES})
    source = (HERE / 'host-preflight.py').read_text(encoding='utf-8').replace('\r\n', '\n')
    assert source.count('EXPECTED = None') == 1
    source = source.replace('EXPECTED = None', 'EXPECTED = ' + repr(expected), 1)
    compile(source, 'host-preflight.py', 'exec')
    command = '# 店铺众筹封面修复：第 1 步只读核对。整段执行，将输出发回。不会发布、重启、修改数据库或调用 AI。\n'
    command += "sudo -n python3 -I -B - <<'IDO_CROWDFUNDING_PREFLIGHT'\n" + source + '\nIDO_CROWDFUNDING_PREFLIGHT\n'
    write(OUT / '01只读核对服务器.txt', command.encode())
    report = dict(status='prepared-awaiting-host-baseline', baselineSourceCommit=BASELINE, fixCommit=FIX,
                  baselineImage=live['apiImage'], sourceManifestSha256=newsha, runtimeExpected=expected,
                  changedRuntimeFiles=list(FILES), contextChanged=changed, fullMainlineRelease=False,
                  databaseMigrations=0, mobileBuilds=0, serverChanged=False, sourceScopeVerified=True)
    write(OUT / 'release-scope.json', json.dumps(report, indent=2, ensure_ascii=False).encode() + b'\n')
    print(json.dumps(dict(status=report['status'], changedServerFiles=len(FILES), contextChanges=len(changed),
                         baselineManifestReproduced=True, sourceManifestSha256=newsha, output=str(OUT))))


if __name__ == '__main__': main()
