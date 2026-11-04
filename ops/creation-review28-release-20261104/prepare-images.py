"""Seal the committed crowdfunding overlay on the observed live review27 image. No host connection."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
HERE = 'ops/creation-review28-release-20261104/'
API_PARENT = 'sha256:864037ed7368ceba1a818e1d5cc4ae037e740084a659d4f27b0fd48b3a657408'
API_PARENT_COMMIT = '8d00d2c4ce9299733b04f62a0eb26925aa668342'
API_PARENT_SOURCE = '8c3b532ae4a6ac1da212019ce3ea18ec67a333564d4238e5b5c3e361c407300f'
API_PARENT_SERVER_FILES = 598
AGENT_PARENT = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'  # Unchanged by this release; must stay live.
AGENT_PARENT_COMMIT = '4059b1bb8345e76f06e3f48da76cbe2968fc1dac'
ENGINE = 'ido-ai-engine/backend/'
SERVER_TREE = 'bf6e2a7483c09d969a3f4646dff516b2e8a9c135'  # git rev-parse 7e2f5e107:server (crowdfunding phase 1).
FILENAME = 'creation-review28-images-20261104-v1.tar.gz'


def require(ok, code='REVIEW_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def resolve(commit):
    value = git('rev-parse', '--verify', commit + '^{commit}').decode().strip()
    require(re.fullmatch('[a-f0-9]{40}', value) is not None, 'REVIEW_COMMIT')
    return value


def tree(commit, prefix):
    entries = []
    for row in git('ls-tree', '-r', '-z', commit, '--', prefix).split(b'\0'):
        if not row: continue
        header, raw_name = row.split(b'\t', 1)
        mode, kind, identifier = header.split()
        name = raw_name.decode('utf-8')
        require(mode in (b'100644', b'100755') and kind == b'blob', 'REVIEW_TREE_TYPE')
        require(name.startswith(prefix) and '..' not in name and '\\' not in name, 'REVIEW_TREE_PATH')
        entries.append((name, identifier))
    # One batch reads the exact Git blobs, avoiding hundreds of separate Git processes.
    raw = subprocess.check_output(['git', 'cat-file', '--batch'], cwd=ROOT,
        input=b''.join(identifier + b'\n' for _, identifier in entries))
    result, at = {}, 0
    for name, expected_id in entries:
        end = raw.index(b'\n', at)
        identifier, kind, length = raw[at:end].split()
        size = int(length); at = end + 1
        require(identifier == expected_id and kind == b'blob' and size >= 0 and raw[at+size:at+size+1] == b'\n', 'REVIEW_TREE_BLOB')
        result[name] = raw[at:at+size]; at += size + 1
    require(at == len(raw), 'REVIEW_TREE_TRAILING_DATA')
    return result


def tar_bytes(contents):
    """Deterministic gzip tar: sorted members, root-owned 0644 files, zero mtimes."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        for name, raw in sorted(contents.items()):
            info = tarfile.TarInfo(name); info.size, info.mode, info.mtime, info.uid, info.gid = len(raw), 0o644, 0, 0, 0
            info.uname = info.gname = ''; archive.addfile(info, io.BytesIO(raw))
    return gzip.compress(buffer.getvalue(), compresslevel=9, mtime=0)


def api_context(commit):
    require(git('rev-parse', commit + ':server').decode().strip() == SERVER_TREE, 'REVIEW_UNREVIEWED_SERVER_TREE')
    parent, server = tree(API_PARENT_COMMIT, 'server/'), tree(commit, 'server/')
    require(len(parent) == API_PARENT_SERVER_FILES and set(parent) <= set(server), 'REVIEW_WOULD_DROP_LIVE_FILES')
    changed = sorted(n for n in server if n in parent and parent[n] != server[n])
    added = sorted(n for n in server if n not in parent)
    require(changed or added, 'REVIEW_NO_SERVER_CHANGE')
    manifest = canonical(dict(format='ido-review28-release-overlay-v1', sourceCommit=commit, parentImage=API_PARENT, parentSourceManifestSha256=API_PARENT_SOURCE,
        serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added),
        files={n: pin(b) for n, b in sorted(server.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    payload = {n: server[n] for n in changed + added}
    payload['review28-release-source.json'] = manifest
    payload['verify-review28-release-image.mjs'] = git('show', commit + ':' + HERE + 'verify-api-image.mjs')
    payload['verify-review28-auth-hardening.mjs'] = git('show', commit + ':' + HERE + 'verify-auth-hardening.mjs')
    alias = 'ido-review28-api-parent:' + API_PARENT[7:]
    labels = {'io.ido.review28-release.source-commit': commit, 'io.ido.review28-release.source-manifest': sha(manifest),
              'io.ido.review28-release.parent-image': API_PARENT}
    dockerfile = f'FROM {alias}\nUSER root\n'
    # One layer for the whole overlay: per-file layers exceeded overlayfs' mount-option limit on the long-lived parent.
    dockerfile += 'COPY --chown=1000:1000 payload/ /app/\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-review28-release-image.mjs {sha(manifest)}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}; files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=API_PARENT, parentAlias=alias, parentSourceManifestSha256=API_PARENT_SOURCE, sourceSha256=sha(manifest), labels=labels,
                       serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added), changed=changed, added=added)


def agent_context(commit):
    """The engine is unchanged: the release commit's engine app tree must equal the live engine's source."""
    require(tree(commit, ENGINE + 'app/') == tree(AGENT_PARENT_COMMIT, ENGINE + 'app/'), 'REVIEW_AGENT_WOULD_CHANGE')
    return {}, dict(parentImage=AGENT_PARENT, unchanged=True)


def assemble(commit):
    commit = resolve(commit)
    api, api_scope = api_context(commit)
    agent, agent_scope = agent_context(commit)
    require(not agent, 'REVIEW_AGENT_WOULD_CHANGE')
    files = {'api/' + n: b for n, b in api.items()}
    inputs = canonical(dict(format='ido-review28-release-image-inputs-v1', sourceCommit=commit,
        api={k: v for k, v in api_scope.items() if k not in ('changed', 'added')}, agent=agent_scope,
        files={n: pin(b) for n, b in sorted(files.items())}))
    files['inputs.json'] = inputs
    return files, api_scope, agent_scope


def export(commit, destination):
    commit = resolve(commit)
    files, api_scope, agent_scope = assemble(commit)
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-images.py'] = git('show', commit + ':' + HERE + 'build-images.py')
    require(len(contents) <= 100 and sum(map(len, contents.values())) <= 8000000, 'REVIEW_ARCHIVE_LIMITS')
    packed = tar_bytes(contents); inputs_sha = sha(files['inputs.json'])
    unit = 'ido-creation-review28-images-' + commit[:12]; directory = '/var/tmp/' + unit
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'creation-review28-image-launcher', 'exec')
    command = ('# 将 ' + FILENAME + ' 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n'
               '# 本步只构建一个新镜像（服务端 API：预约式众筹与平台创作者设置（新表在切换时安装，构建镜像不写数据库）），并在离线容器里自检；AI 引擎和入口不变；'
               '不切换服务、不写数据库、不调用付费模型、不构建 APP。\n'
               "sudo -n python3 -I -B - <<'IDO_CREATION_REVIEW28_IMAGES'\n" + launcher + "\nIDO_CREATION_REVIEW28_IMAGES\n")
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 8 {directory}/progress.log\n'
                f'sudo -n test ! -f {directory}/receipt.json || sudo -n cat {directory}/receipt.json\n')
    report = dict(sourceCommit=commit, archive=FILENAME, archiveSha256=sha(packed), archiveBytes=len(packed), inputsSha256=inputs_sha, unit=unit,
        receipt=directory + '/receipt.json', api=dict(parentImage=API_PARENT, changed=api_scope['changed'], added=api_scope['added'],
        sourceManifestSha256=api_scope['sourceSha256']), agent=agent_scope,
        serverExecuted=False, servicesChanged=False, databaseWrites=0, mobileBuilds=0)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {FILENAME: packed, '01构建镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': (json.dumps(report, indent=2, ensure_ascii=False) + '\n').encode()}.items():
        path = out / name; require(not path.exists() or path.read_bytes() == raw, 'REVIEW_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination), ensure_ascii=False))
