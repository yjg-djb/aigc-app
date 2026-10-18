"""Seal the composition release image build: the live API image plus the release commit's server tree, and the
live engine image plus the reviewed composition files. Local only: never connects to the host, builds or deploys.

API parent: the live mainline-ai image (source 5a6da0e0, 575 server files, its own manifest 7526c408). The payload
is every server file that differs from 5a6da0e0; the in-image verifier then proves the whole server tree equals the
release commit (no file dropped, none extra). Engine parent: the live mainline-ai engine image (277bd84b plus three
display files). Five engine files are replaced and six are added; the build first proves the parent still holds the
replaced files' reviewed pre-change text and none of the added files. Every other engine difference from the live
source (for example the not-yet-released media validation) stays out by construction.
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
HERE = 'ops/composition-release-20261018/'
API_PARENT = 'sha256:29140edc215c535f2a15320700c4fe6f29196d223c8a4166bafd0ed48a3bdb0b'
API_PARENT_COMMIT = '5a6da0e0ece3315c23c8c282b26732a6e5575692'
API_PARENT_SOURCE = '7526c408faf68b2cd21d03f6e620bc793de698cdb15d1a796a06c8c4b11685a2'
API_PARENT_SERVER_FILES = 575
AGENT_PARENT = 'sha256:ba9864869e301d3b1cc14641df792b4792f806ede6f7f6846564b3712e632b71'
AGENT_PARENT_COMMIT = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'  # Its five replaced files are untouched by the three display files.
REPLACED = ('app/agents/image.py', 'app/schemas/image_generation.py', 'app/schemas/production.py',
            'app/tasks/dependencies.py', 'app/workflows/creative_workflow.py')
ADDED = ('app/agents/image_composition.py', 'app/composition/__init__.py', 'app/composition/finish.py',
         'app/composition/render.py', 'app/composition/zones.py', 'app/schemas/composition.py')
ENGINE = 'ido-ai-engine/backend/'
FILENAME = 'composition-images-20261018-v1.tar.gz'


def require(ok, code='COMPOSITION_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def resolve(commit):
    value = git('rev-parse', '--verify', commit + '^{commit}').decode().strip()
    require(re.fullmatch('[a-f0-9]{40}', value) is not None, 'COMPOSITION_COMMIT')
    return value


def tree(commit, prefix):
    names = [n for n in git('ls-tree', '-r', '--name-only', commit, '--', prefix).decode().split('\n') if n]
    require(all(n.startswith(prefix) and '..' not in n and '\\' not in n for n in names), 'COMPOSITION_TREE_PATH')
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
    require(len(parent) == API_PARENT_SERVER_FILES and set(parent) <= set(server), 'COMPOSITION_WOULD_DROP_LIVE_FILES')
    changed = sorted(n for n in server if n in parent and parent[n] != server[n])
    added = sorted(n for n in server if n not in parent)
    require(changed or added, 'COMPOSITION_NO_SERVER_CHANGE')
    manifest = canonical(dict(format='ido-composition-release-overlay-v1', sourceCommit=commit, parentImage=API_PARENT, parentSourceManifestSha256=API_PARENT_SOURCE,
        serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added),
        files={n: pin(b) for n, b in sorted(server.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    payload = {n: server[n] for n in changed + added}
    payload['composition-release-source.json'] = manifest
    payload['verify-composition-release-image.mjs'] = git('show', commit + ':' + HERE + 'verify-api-image.mjs')
    alias = 'ido-composition-api-parent:' + API_PARENT[7:]
    labels = {'io.ido.composition-release.source-commit': commit, 'io.ido.composition-release.source-manifest': sha(manifest),
              'io.ido.composition-release.parent-image': API_PARENT}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-composition-release-image.mjs {sha(manifest)}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}; files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=API_PARENT, parentAlias=alias, parentSourceManifestSha256=API_PARENT_SOURCE, sourceSha256=sha(manifest), labels=labels,
                       serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added), changed=changed, added=added)


def agent_context(commit):
    verifier = git('show', commit + ':' + HERE + 'verify-agent-overlay.py').decode()
    parent_tree = tree(AGENT_PARENT_COMMIT, ENGINE + 'app/')
    successor_tree = tree(commit, ENGINE + 'app/')
    changed = sorted(n.removeprefix(ENGINE) for n in successor_tree if parent_tree.get(n) != successor_tree[n])
    pins = {}
    for name in REPLACED:
        before, after = parent_tree[ENGINE + name], successor_tree[ENGINE + name]
        require(before != after and b'\r' not in before, 'COMPOSITION_AGENT_FILE_UNCHANGED')
        # The live image may hold a file with CRLF line endings (observed 2026-10-17 for one display file):
        # the same reviewed text in either ending is the parent; anything else refuses the build.
        pins[name] = dict(parent=[sha(before), sha(before.replace(b'\n', b'\r\n'))], successor=sha(after))
    for name in ADDED:
        require(ENGINE + name not in parent_tree, 'COMPOSITION_AGENT_FILE_EXISTS')
        pins[name] = dict(parent=None, successor=sha(successor_tree[ENGINE + name]))
    # The display files the live image already carries are among the source differences; nothing else may be.
    display = {'app/agents/presentation.py', 'app/presentation/diagnostics.py', 'app/schemas/presentation.py'}
    media = {'app/api/router.py', 'app/api/routes/image_validation.py', 'app/image_generation/validation_owner.py', 'app/main.py'}
    require(set(changed) == set(REPLACED) | set(ADDED) | display | media, 'COMPOSITION_AGENT_SCOPE')
    for key, value in dict(FILES=pins, SOURCE_COMMIT=commit).items():
        marker = key + ' = None'; require(verifier.count(marker) == 1, 'COMPOSITION_AGENT_VERIFIER'); verifier = verifier.replace(marker, key + ' = ' + repr(value), 1)
    compile(verifier, 'verify-composition-agent.py', 'exec')
    alias = 'ido-composition-agent-parent:' + AGENT_PARENT[7:]
    labels = {'io.ido.composition-release.source-commit': commit, 'io.ido.composition-release.parent-image': AGENT_PARENT,
              'io.ido.composition-release.engine-files': str(len(pins))}
    dockerfile = (f'FROM {alias}\nUSER root\nCOPY --chown=1000:1000 verify-composition-agent.py /app/verify-composition-agent.py\n'
                  'USER 1000:1000\nRUN python -I -B /app/verify-composition-agent.py parent\nUSER root\n')
    for name in sorted(pins): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += 'USER 1000:1000\nRUN python -I -B /app/verify-composition-agent.py successor\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: successor_tree[ENGINE + n] for n in pins}
    files['verify-composition-agent.py'] = verifier.encode(); files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=AGENT_PARENT, parentAlias=alias, labels=labels, files=pins)


def assemble(commit):
    commit = resolve(commit)
    api, api_scope = api_context(commit)
    agent, agent_scope = agent_context(commit)
    files = {**{'api/' + n: b for n, b in api.items()}, **{'agent/' + n: b for n, b in agent.items()}}
    inputs = canonical(dict(format='ido-composition-release-image-inputs-v1', sourceCommit=commit,
        api={k: v for k, v in api_scope.items() if k not in ('changed', 'added')}, agent=agent_scope,
        files={n: pin(b) for n, b in sorted(files.items())}))
    files['inputs.json'] = inputs
    return files, api_scope, agent_scope


def export(commit, destination):
    commit = resolve(commit)
    files, api_scope, agent_scope = assemble(commit)
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-images.py'] = git('show', commit + ':' + HERE + 'build-images.py')
    require(len(contents) <= 100 and sum(map(len, contents.values())) <= 8000000, 'COMPOSITION_ARCHIVE_LIMITS')
    packed = tar_bytes(contents); inputs_sha = sha(files['inputs.json'])
    unit = 'ido-composition-images-' + commit[:12]; directory = '/var/tmp/' + unit
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'composition-image-launcher', 'exec')
    command = ('# 将 ' + FILENAME + ' 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n'
               '# 本步只构建两个新镜像（服务端 API、AI 引擎），并在离线容器里自检；不切换服务、不写数据库、不调用付费模型、不构建 APP。\n'
               "sudo -n python3 -I -B - <<'IDO_COMPOSITION_IMAGES'\n" + launcher + "\nIDO_COMPOSITION_IMAGES\n")
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 8 {directory}/progress.log\n')
    report = dict(sourceCommit=commit, archive=FILENAME, archiveSha256=sha(packed), archiveBytes=len(packed), inputsSha256=inputs_sha, unit=unit,
        receipt=directory + '/receipt.json', api=dict(parentImage=API_PARENT, changedServerFiles=len(api_scope['changed']), addedServerFiles=len(api_scope['added']),
        sourceManifestSha256=api_scope['sourceSha256']), agent=dict(parentImage=AGENT_PARENT, files=sorted(agent_scope['files'])),
        serverExecuted=False, servicesChanged=False, databaseWrites=0, mobileBuilds=0)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {FILENAME: packed, '01构建镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': (json.dumps(report, indent=2, ensure_ascii=False) + '\n').encode()}.items():
        path = out / name; require(not path.exists() or path.read_bytes() == raw, 'COMPOSITION_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination), ensure_ascii=False))
