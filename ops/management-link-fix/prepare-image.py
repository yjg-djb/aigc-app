"""Sealed management-link overlay on the live feed-recommendations server image.

The live API is the reviewed feed overlay (548 server files), not a Git branch.
Only four reviewed server files change; every other file stays byte-identical.
"""
import argparse
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PARENT_SOURCE = '18f3e40077fff96230ba8103205dc2609b50b50b'
PARENT_IMAGE = 'sha256:c01276afb3746e7433bf5c0a54e3ea858c036734c5f85d97fd1fb4d866078e97'
PARENT_MANIFEST = '9308105ef614d3d0247e64a751cc0e4bf681b84bc523ff53a2c1fd0e0c762b62'
FIX = '1168002c7827505f98590eef729b7199be14e378'
SUPER_ADMIN_FIX = '7ac9f49e71df8c4436c00063b4046ae151aa292e'
MANAGEMENT_BASE = 'd3e7a443048ab2e745216eca447dde6933906717'
GOVERNANCE_BASE = '4009a73247b7516f2f14e68ba32835b6e90f2a27'
DOMAIN_CALL = b'managementRequestDomain(req.url,req.headers["x-ido-identity-scope"])'
METHOD_CALL = b'managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method)'
PATCHES = {
    'server/bootstrap.mjs': 'three management domain calls receive req.method',
    'server/engines/management-identity.ts': 'public catalogue reads stay public; product writes bind to the store realm',
    'server/storage/postgres/platform-governance-repository.ts': 'request-time identity sync never grants super_admin',
    'server/storage/postgres/product-governance-repository.ts': 'approval refuses products the public catalogue would hide',
}
spec = importlib.util.spec_from_file_location('management_link_feed_parent', ROOT/'ops/feed-recommendations/prepare-image.py')
F = importlib.util.module_from_spec(spec); spec.loader.exec_module(F)
sha, pin, canonical, blob = F.sha, F.pin, F.canonical, F.blob


def require(ok, code='MANAGEMENT_LINK_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def resolve(commit):
    import subprocess
    value = subprocess.check_output(['git', 'rev-parse', '--verify', commit + '^{commit}'], cwd=ROOT).decode().strip()
    require(len(value) == 40, 'MANAGEMENT_LINK_COMMIT_INVALID')
    return value


def parent_source():
    files, source, _, updated = F.assemble(PARENT_SOURCE)
    require(json.loads(files['inputs.json'])['sourceSha256'] == PARENT_MANIFEST, 'MANAGEMENT_LINK_PARENT_CHANGED')
    require(sum(n.startswith('server/') for n in updated) == 548, 'MANAGEMENT_LINK_PARENT_COUNT')
    return updated, source


def patched_source(parent):
    fix = resolve(FIX)
    result = dict(parent)
    identity = 'server/engines/management-identity.ts'
    require(parent[identity] == blob(MANAGEMENT_BASE, identity), 'MANAGEMENT_LINK_IDENTITY_BASE_CHANGED')
    result[identity] = blob(fix, identity)
    governance = 'server/storage/postgres/platform-governance-repository.ts'
    require(parent[governance] == blob(MANAGEMENT_BASE, governance), 'MANAGEMENT_LINK_GOVERNANCE_BASE_CHANGED')
    result[governance] = blob(SUPER_ADMIN_FIX, governance)
    products = 'server/storage/postgres/product-governance-repository.ts'
    require(parent[products] == blob(GOVERNANCE_BASE, products), 'MANAGEMENT_LINK_PRODUCT_BASE_CHANGED')
    result[products] = blob(fix, products)
    bootstrap = 'server/bootstrap.mjs'
    require(parent[bootstrap].count(DOMAIN_CALL) == 3 and METHOD_CALL not in parent[bootstrap], 'MANAGEMENT_LINK_BOOTSTRAP_SCOPE')
    result[bootstrap] = parent[bootstrap].replace(DOMAIN_CALL, METHOD_CALL)
    require({n for n in result if result[n] != parent.get(n)} == set(PATCHES), 'MANAGEMENT_LINK_PATCH_SCOPE')
    return result, fix


def assemble(commit):
    commit = resolve(commit)
    parent, source = parent_source()
    updated, fix = patched_source(parent)
    updated['verify-management-link-image.mjs'] = blob(commit, 'ops/management-link-fix/verify-image.mjs')
    count = sum(n.startswith('server/') for n in updated); require(count == 548, 'MANAGEMENT_LINK_SERVER_COUNT')
    manifest = canonical(dict(format='ido-management-link-overlay-v1', sourceCommit=commit, fixCommit=fix,
        parentImage=PARENT_IMAGE, parentFeedManifestSha256=PARENT_MANIFEST, serverFiles=count,
        patches={n: dict(reason=PATCHES[n], before=pin(parent[n]), after=pin(updated[n])) for n in sorted(PATCHES)},
        files={n: pin(b) for n, b in sorted(updated.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    source_sha = sha(manifest)
    payload = {n: b for n, b in updated.items() if parent.get(n) != b}
    payload['management-link-source.json'] = manifest
    alias = 'ido-management-link-parent:' + PARENT_IMAGE[7:]
    labels = {'io.ido.management-link.source-commit': commit, 'io.ido.management-link.source-manifest': source_sha,
              'io.ido.management-link.parent-image': PARENT_IMAGE}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-management-link-image.mjs {source_sha}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}; files['Dockerfile'] = dockerfile.encode()
    files['inputs.json'] = canonical(dict(format='ido-management-link-image-inputs-v1', sourceCommit=commit, fixCommit=fix,
        sourceSha256=source_sha, parentImage=PARENT_IMAGE, parentAlias=alias, labels=labels,
        serverFiles=count, patchedServerFiles=len(PATCHES), files={n: pin(b) for n, b in sorted(files.items())}))
    return files, source, parent, updated


def export(commit, destination):
    commit = resolve(commit)
    files, source, _, _ = assemble(commit)
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-image.py'] = blob(commit, 'ops/management-link-fix/build-image.py')
    packed = source.tar_bytes(contents); archive_sha = sha(packed); inputs_sha = sha(files['inputs.json'])
    unit = 'ido-management-link-image-' + commit[:12]; directory = '/var/tmp/' + unit
    filename = 'management-link-server-20261014-v1.tar.gz'
    launcher = blob(commit, 'ops/management-link-fix/launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + filename, ARCHIVE_SHA=archive_sha, ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'management-link-image-launcher', 'exec')
    command = ("# 将 " + filename + " 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n"
               "# 本步只构建服务器镜像；不切换服务、不写数据库、不构建 APP。\n"
               "sudo -n python3 -I -B - <<'IDO_MANAGEMENT_LINK_IMAGE'\n" + launcher + "\nIDO_MANAGEMENT_LINK_IMAGE\n")
    progress = (f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n"
                f"sudo -n tail -n 8 {directory}/progress.log\n")
    report = dict(sourceCommit=commit, fixCommit=json.loads(files['inputs.json'])['fixCommit'], parentImage=PARENT_IMAGE,
        archiveSha256=archive_sha, archiveBytes=len(packed), inputsSha256=inputs_sha,
        sourceManifestSha256=json.loads(files['inputs.json'])['sourceSha256'], unit=unit, receipt=directory + '/receipt.json',
        serverExecuted=False, serverDeploymentPending=True, mobileBuilds=0, databaseWrites=0, patches=sorted(PATCHES))
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {filename: packed, '01构建管理修复镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': json.dumps(report, indent=2, ensure_ascii=False).encode()}.items():
        path = out/name; require(not path.exists() or path.read_bytes() == raw, 'MANAGEMENT_LINK_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination)))
