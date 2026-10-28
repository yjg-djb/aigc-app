"""Seal the creation-review-16 release image build: the live API image plus the release commit's server tree. The
engine is unchanged. Local only: never connects to the host, builds or deploys.

API parent: the live creation-review-15 image (source 6739a2d96, 588 server files, its own manifest 543ad52e). The payload
is every server file that differs from 6739a2d96 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine: the live creation-review-12 engine image stays; sealing refuses if the release commit's engine
app tree differs from 4059b1bb8, the source of its reviewed overlay (an engine change would need its own reviewed overlay).
"""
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
HERE = 'ops/creation-review16-release-20261028/'
API_PARENT = 'sha256:401f94070d01b25020d9aa0978b7f7aab1e6a6017fc617bf0f3fff9f44b3f320'
API_PARENT_COMMIT = '6739a2d968bc8355b06be4f2420efaf38a82ef4d'
API_PARENT_SOURCE = '543ad52e750eca1a89752b7dec83d5e135230cf560892de7896788f384639053'
API_PARENT_SERVER_FILES = 588
AGENT_PARENT = 'sha256:78161170d217f959d7918144e1c190fe2654361a3c93f7d309080ecada944d23'  # Unchanged by this release; must stay live.
AGENT_PARENT_COMMIT = '4059b1bb8345e76f06e3f48da76cbe2968fc1dac'
ENGINE = 'ido-ai-engine/backend/'
FILENAME = 'creation-review16-images-20261028-v1.tar.gz'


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
    names = [n for n in git('ls-tree', '-r', '--name-only', commit, '--', prefix).decode().split('\n') if n]
    require(all(n.startswith(prefix) and '..' not in n and '\\' not in n for n in names), 'REVIEW_TREE_PATH')
    return {n: git('show', commit + ':' + n) for n in names}


def tar_bytes(contents):
    """Deterministic gzip tar: sorted members, root-owned 0644 files, zero mtimes."""
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        for name, raw in sorted(contents.items()):
            info = tarfile.TarInfo(name); info.size, info.mode, info.mtime, info.uid, info.gid = len(raw), 0o644, 0, 0, 0
            info.uname = info.gname = ''; archive.addfile(info, io.BytesIO(raw))
    return gzip.compress(buffer.getvalue(), compresslevel=9, mtime=0)


def api_context(commit):
    parent, server = tree(API_PARENT_COMMIT, 'server/'), tree(commit, 'server/')
    require(len(parent) == API_PARENT_SERVER_FILES and set(parent) <= set(server), 'REVIEW_WOULD_DROP_LIVE_FILES')
    changed = sorted(n for n in server if n in parent and parent[n] != server[n])
    added = sorted(n for n in server if n not in parent)
    require(changed or added, 'REVIEW_NO_SERVER_CHANGE')
    manifest = canonical(dict(format='ido-review16-release-overlay-v1', sourceCommit=commit, parentImage=API_PARENT, parentSourceManifestSha256=API_PARENT_SOURCE,
        serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added),
        files={n: pin(b) for n, b in sorted(server.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    payload = {n: server[n] for n in changed + added}
    payload['review16-release-source.json'] = manifest
    payload['verify-review16-release-image.mjs'] = git('show', commit + ':' + HERE + 'verify-api-image.mjs')
    alias = 'ido-review16-api-parent:' + API_PARENT[7:]
    labels = {'io.ido.review16-release.source-commit': commit, 'io.ido.review16-release.source-manifest': sha(manifest),
              'io.ido.review16-release.parent-image': API_PARENT}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-review16-release-image.mjs {sha(manifest)}\n'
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
    inputs = canonical(dict(format='ido-review16-release-image-inputs-v1', sourceCommit=commit,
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
    unit = 'ido-creation-review16-images-' + commit[:12]; directory = '/var/tmp/' + unit
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'creation-review16-image-launcher', 'exec')
    command = ('# 将 ' + FILENAME + ' 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n'
               '# 本步只构建一个新镜像（服务端 API，平台后台：用户可按 IDO 号查询；全平台订单按订单号搜索并显示数量；生成任务显示用户和商品；看板显示今日数据和待审作品；商品审核可搜索并按店铺筛选；店铺卡片显示在售数），并在离线容器里自检；AI 引擎和入口不变；'
               '不切换服务、不写数据库、不调用付费模型、不构建 APP。\n'
               "sudo -n python3 -I -B - <<'IDO_CREATION_REVIEW16_IMAGES'\n" + launcher + "\nIDO_CREATION_REVIEW16_IMAGES\n")
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 8 {directory}/progress.log\n')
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
