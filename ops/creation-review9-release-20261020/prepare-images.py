"""Seal the creation-review-9 release image build: the live API image plus the release commit's server tree, and the
live engine image plus four reviewed engine files and nine added font files. Local only: never connects to the host,
builds or deploys.

API parent: the live creation-review-8 image (source 87f0f23f8, 580 server files, its own manifest e1ac95e4). The payload
is every server file that differs from 87f0f23f8 or is new; the in-image verifier then proves the whole server tree equals
the release commit. Engine parent: the live creation-review-8 image (source 87f0f23f8). Exactly four engine files are
replaced and the typesetting faces are added (composition/fonts); the build first proves the parent still holds the four
files' 87f0f23f8 text and no font file yet, and the release commit's engine app tree must differ from 87f0f23f8 in exactly
these files.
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
HERE = 'ops/creation-review9-release-20261020/'
API_PARENT = 'sha256:cad089bed4c51a950ade5b29da7e58f1dade4f270436ff465be85ed681779496'
API_PARENT_COMMIT = '87f0f23f868021d60b9fc25283985646545d7c45'
API_PARENT_SOURCE = 'e1ac95e473246c0d8ad8749dbaf06a77dab8c58ea7ab0871eb8fb9a45f895b24'
API_PARENT_SERVER_FILES = 580
AGENT_PARENT = 'sha256:1974298ce10c60e920f8cf1366b0ab34c809edd919472144335d8da2f09248b9'
AGENT_PARENT_COMMIT = '87f0f23f868021d60b9fc25283985646545d7c45'
# Live text of these four: image_composition.py from creation-review-5, render.py from -4, __init__.py from the composition
# release, schemas/composition.py checked by digest (diagnostic 16); unchanged since. The build re-proves each.
REPLACED = ('app/agents/image_composition.py', 'app/composition/__init__.py', 'app/composition/render.py', 'app/schemas/composition.py')
ADDED = ('app/composition/fonts/BebasNeue-Regular.ttf', 'app/composition/fonts/Inter-opsz-wght.ttf', 'app/composition/fonts/OFL-BebasNeue.txt', 'app/composition/fonts/OFL-Inter.txt', 'app/composition/fonts/OFL-Oswald.txt', 'app/composition/fonts/OFL-SmileySans.txt', 'app/composition/fonts/Oswald-wght.ttf', 'app/composition/fonts/README.md', 'app/composition/fonts/SmileySans-Oblique.ttf')
ENGINE = 'ido-ai-engine/backend/'
FILENAME = 'creation-review9-images-20261020-v1.tar.gz'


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
    manifest = canonical(dict(format='ido-review9-release-overlay-v1', sourceCommit=commit, parentImage=API_PARENT, parentSourceManifestSha256=API_PARENT_SOURCE,
        serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added),
        files={n: pin(b) for n, b in sorted(server.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    payload = {n: server[n] for n in changed + added}
    payload['review9-release-source.json'] = manifest
    payload['verify-review9-release-image.mjs'] = git('show', commit + ':' + HERE + 'verify-api-image.mjs')
    alias = 'ido-review9-api-parent:' + API_PARENT[7:]
    labels = {'io.ido.review9-release.source-commit': commit, 'io.ido.review9-release.source-manifest': sha(manifest),
              'io.ido.review9-release.parent-image': API_PARENT}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-review9-release-image.mjs {sha(manifest)}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}; files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=API_PARENT, parentAlias=alias, parentSourceManifestSha256=API_PARENT_SOURCE, sourceSha256=sha(manifest), labels=labels,
                       serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added), changed=changed, added=added)


def agent_context(commit):
    verifier = git('show', commit + ':' + HERE + 'verify-agent-overlay.py').decode()
    parent_tree = tree(AGENT_PARENT_COMMIT, ENGINE + 'app/')
    successor_tree = tree(commit, ENGINE + 'app/')
    require(set(successor_tree) == set(parent_tree) | {ENGINE + n for n in ADDED} and not any(ENGINE + n in parent_tree for n in ADDED),
            'REVIEW_AGENT_FILE_SET')
    changed = sorted(n.removeprefix(ENGINE) for n in successor_tree if parent_tree.get(n) != successor_tree[n])
    require(changed == sorted(REPLACED + ADDED), 'REVIEW_AGENT_SCOPE')
    pins = {}
    for name in REPLACED:
        before, after = parent_tree[ENGINE + name], successor_tree[ENGINE + name]
        require(b'\r' not in before, 'REVIEW_AGENT_LINE_ENDINGS')
        # The live image may hold a file with CRLF line endings (observed 2026-10-17 for one display file).
        pins[name] = dict(parent=[sha(before), sha(before.replace(b'\n', b'\r\n'))], successor=sha(after))
    for name in ADDED:  # A new file: the parent must not have it yet.
        pins[name] = dict(parent=None, successor=sha(successor_tree[ENGINE + name]))
    for key, value in dict(FILES=pins, SOURCE_COMMIT=commit).items():
        marker = key + ' = None'; require(verifier.count(marker) == 1, 'REVIEW_AGENT_VERIFIER'); verifier = verifier.replace(marker, key + ' = ' + repr(value), 1)
    compile(verifier, 'verify-creation-review9-agent.py', 'exec')
    alias = 'ido-review9-agent-parent:' + AGENT_PARENT[7:]
    labels = {'io.ido.review9-release.source-commit': commit, 'io.ido.review9-release.parent-image': AGENT_PARENT,
              'io.ido.review9-release.engine-files': str(len(pins))}
    dockerfile = (f'FROM {alias}\nUSER root\nCOPY --chown=1000:1000 verify-creation-review9-agent.py /app/verify-creation-review9-agent.py\n'
                  'USER 1000:1000\nRUN python -I -B /app/verify-creation-review9-agent.py parent\nUSER root\n')
    for name in sorted(pins): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += 'USER 1000:1000\nRUN python -I -B /app/verify-creation-review9-agent.py successor\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: successor_tree[ENGINE + n] for n in pins}
    files['verify-creation-review9-agent.py'] = verifier.encode(); files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=AGENT_PARENT, parentAlias=alias, labels=labels, files=pins)


def assemble(commit):
    commit = resolve(commit)
    api, api_scope = api_context(commit)
    agent, agent_scope = agent_context(commit)
    files = {**{'api/' + n: b for n, b in api.items()}, **{'agent/' + n: b for n, b in agent.items()}}
    inputs = canonical(dict(format='ido-review9-release-image-inputs-v1', sourceCommit=commit,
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
    unit = 'ido-creation-review9-images-' + commit[:12]; directory = '/var/tmp/' + unit
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'creation-review9-image-launcher', 'exec')
    command = ('# 将 ' + FILENAME + ' 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n'
               '# 本步构建两个新镜像（服务端 API 和 AI 引擎：文字、数字和名字改用真实字体排版，不再让 AI 画，内容一字不差），并在离线容器里自检；'
               '不切换服务、不写数据库、不调用付费模型、不构建 APP。\n'
               "sudo -n python3 -I -B - <<'IDO_CREATION_REVIEW9_IMAGES'\n" + launcher + "\nIDO_CREATION_REVIEW9_IMAGES\n")
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 8 {directory}/progress.log\n')
    report = dict(sourceCommit=commit, archive=FILENAME, archiveSha256=sha(packed), archiveBytes=len(packed), inputsSha256=inputs_sha, unit=unit,
        receipt=directory + '/receipt.json', api=dict(parentImage=API_PARENT, changed=api_scope['changed'], added=api_scope['added'],
        sourceManifestSha256=api_scope['sourceSha256']), agent=dict(parentImage=AGENT_PARENT, files=sorted(agent_scope['files'])),
        serverExecuted=False, servicesChanged=False, databaseWrites=0, mobileBuilds=0)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {FILENAME: packed, '01构建镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': (json.dumps(report, indent=2, ensure_ascii=False) + '\n').encode()}.items():
        path = out / name; require(not path.exists() or path.read_bytes() == raw, 'REVIEW_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination), ensure_ascii=False))
