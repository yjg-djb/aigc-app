"""Mainline server overlay on the live management-link API image.

The live image's /app/server is the reviewed feed overlay plus the four management-link patches
(548 files, reproduced byte-for-byte by ops/management-link-fix/prepare-image.py). Every live file
is superseded by mainline: the server tree is replaced by mainline's committed server/ at the
release commit. Dependencies (node_modules) and all non-server files stay those of the parent image.
No schema change: mainline's migration list is identical to the live one (verified in the image).
"""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
HERE = 'ops/mainline-release-20261014/'
PARENT_IMAGE = 'sha256:d08d0d6401f7a6c38c9854283fda89d1460b4a5910f0253d43054d0e8c7fd6ea'
PARENT_SOURCE = '79496e8d1191d5ad045c4fede1c7e42cd928cecf5cbf1db69dd03c40977bd5ac'  # management-link-source.json in the parent
PARENT_SERVER_FILES = 548
PARENT_COMMIT = '4ca24918aba95fd06560fec5e0699993e0d5bfbf'  # export commit of the parent (management-link) image
spec = importlib.util.spec_from_file_location('mainline_link_parent', ROOT/'ops/management-link-fix/prepare-image.py')
L = importlib.util.module_from_spec(spec); spec.loader.exec_module(L)
sha, pin, canonical = L.sha, L.pin, L.canonical


def require(ok, code='MAINLINE_RELEASE_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def mainline_server(commit):
    names = git('ls-tree', '-r', '--name-only', commit, '--', 'server').decode().split('\n')
    names = [n for n in names if n]
    require(all(n.startswith('server/') and '..' not in n and '\\' not in n for n in names), 'MAINLINE_RELEASE_SERVER_PATH')
    return {n: git('show', commit + ':' + n) for n in names}


def parent_tree():
    """The parent image's tracked /app files (reproduced from the management-link export)."""
    files, _, _, updated = L.assemble(PARENT_COMMIT)
    manifest = json.loads(files['payload/management-link-source.json'])
    require(sha(files['payload/management-link-source.json']) == PARENT_SOURCE, 'MAINLINE_RELEASE_PARENT_SOURCE_CHANGED')
    require({n: pin(b) for n, b in updated.items()} == manifest['files'], 'MAINLINE_RELEASE_PARENT_TREE')
    return updated


def assemble(commit):
    commit = L.resolve(commit)
    parent = parent_tree()
    server = mainline_server(commit)
    parent_server = {n for n in parent if n.startswith('server/')}
    require(len(parent_server) == PARENT_SERVER_FILES and parent_server <= set(server), 'MAINLINE_RELEASE_WOULD_DROP_LIVE_FILES')
    updated = {n: b for n, b in parent.items() if not n.startswith('server/')}
    updated.update(server)
    updated['verify-mainline-image.mjs'] = git('show', commit + ':' + HERE + 'verify-image.mjs')
    changed = sorted(n for n in server if n in parent and parent[n] != server[n])
    added = sorted(n for n in server if n not in parent)
    manifest = canonical(dict(format='ido-mainline-overlay-v1', sourceCommit=commit, parentImage=PARENT_IMAGE, parentSourceManifestSha256=PARENT_SOURCE,
        serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added),
        files={n: pin(b) for n, b in sorted(updated.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    source_sha = sha(manifest)
    payload = {n: b for n, b in updated.items() if parent.get(n) != b}
    payload['mainline-source.json'] = manifest
    alias = 'ido-mainline-parent:' + PARENT_IMAGE[7:]
    labels = {'io.ido.mainline.source-commit': commit, 'io.ido.mainline.source-manifest': source_sha, 'io.ido.mainline.parent-image': PARENT_IMAGE}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-mainline-image.mjs {source_sha}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}; files['Dockerfile'] = dockerfile.encode()
    files['inputs.json'] = canonical(dict(format='ido-mainline-image-inputs-v1', sourceCommit=commit, sourceSha256=source_sha,
        parentImage=PARENT_IMAGE, parentAlias=alias, labels=labels, serverFiles=len(server), changedServerFiles=len(changed),
        addedServerFiles=len(added), files={n: pin(b) for n, b in sorted(files.items())}))
    return files, updated, dict(changed=changed, added=added)


def export(commit, destination):
    commit = L.resolve(commit)
    files, _, scope = assemble(commit)
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-image.py'] = git('show', commit + ':' + HERE + 'build-image.py')
    require(len(contents) <= 100 and sum(map(len, contents.values())) <= 8000000, 'MAINLINE_RELEASE_ARCHIVE_LIMITS')
    _, source, _, _ = L.assemble(PARENT_COMMIT)  # source.tar_bytes: the reviewed deterministic tar writer
    packed = source.tar_bytes(contents); archive_sha = sha(packed); inputs_sha = sha(files['inputs.json'])
    unit = 'ido-mainline-image-' + commit[:12]; directory = '/var/tmp/' + unit
    filename = 'mainline-server-20261014-v2.tar.gz'
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + filename, ARCHIVE_SHA=archive_sha, ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'mainline-image-launcher', 'exec')
    command = ("# 将 " + filename + " 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n"
               "# 本步只构建服务器镜像（主线服务端代码）；不切换服务、不写数据库、不构建 APP。\n"
               "sudo -n python3 -I -B - <<'IDO_MAINLINE_IMAGE'\n" + launcher + "\nIDO_MAINLINE_IMAGE\n")
    progress = (f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n"
                f"sudo -n tail -n 8 {directory}/progress.log\n")
    report = dict(sourceCommit=commit, parentImage=PARENT_IMAGE, archiveSha256=archive_sha, archiveBytes=len(packed), inputsSha256=inputs_sha,
        sourceManifestSha256=json.loads(files['inputs.json'])['sourceSha256'], unit=unit, receipt=directory + '/receipt.json',
        changedServerFiles=len(scope['changed']), addedServerFiles=len(scope['added']), serverExecuted=False, serverDeploymentPending=True, mobileBuilds=0, databaseWrites=0)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {filename: packed, '01构建主线镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': json.dumps(report, indent=2, ensure_ascii=False).encode()}.items():
        path = out/name; require(not path.exists() or path.read_bytes() == raw, 'MAINLINE_RELEASE_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination)))
