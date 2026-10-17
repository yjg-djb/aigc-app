"""Seal the mainline-ai image build: the live API image plus the release commit's server tree, and the live
engine image plus three reviewed engine files. Local only: never connects to the host, builds or deploys.

API parent: the live mainline v2 image (source 894d2ab5, 572 server files, its own manifest 6ab6bca5). The
payload is every server file that differs from 894d2ab5; the in-image verifier then proves the whole server
tree equals the release commit (no file dropped, none extra). Engine parent: the live agent image, built from
277bd84b (150 engine files). Only the three display-repair files are replaced, and the build first proves the
parent still holds their reviewed pre-change bytes.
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
HERE = 'ops/mainline-ai-20261017/'
API_PARENT = 'sha256:8c93ee43c40f6e4232132019d0616ba4966b98914d859151142a84ed26821f35'
API_PARENT_COMMIT = '894d2ab5acd4b7ab423b3354b700dc5b91cca4fb'
API_PARENT_SOURCE = '6ab6bca5634bb793f95e6a57af4ac1c2756a019e0073874c49bdfd083dae486d'
API_PARENT_SERVER_FILES = 572
AGENT_PARENT = 'sha256:cd8589a5942f666f0bae55b1edc0fd29afa779503986d993126f1bd6456c4ab1'
AGENT_PARENT_COMMIT = '277bd84b02adfa2719cbadf9a448665c9f24b8bd'
AGENT_FILES = ('app/agents/presentation.py', 'app/schemas/presentation.py', 'app/presentation/diagnostics.py')
# Observed on the host (2026-10-17 read-only diagnostic): the live engine image holds this file with CRLF
# line endings (same text as 277bd84b), while the other two are LF. The parent pin is the exact live bytes.
PARENT_CRLF = frozenset({'app/schemas/presentation.py'})
ENGINE = 'ido-ai-engine/backend/'
FILENAME = 'mainline-ai-images-20261017-v2.tar.gz'


def require(ok, code='MAINLINE_AI_EXPORT_REFUSED'):
    if not ok: raise ValueError(code)


def sha(raw): return hashlib.sha256(raw).hexdigest()
def pin(raw): return dict(bytes=len(raw), sha256=sha(raw))
def canonical(value): return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()


def git(*args):
    return subprocess.check_output(['git', *args], cwd=ROOT)


def resolve(commit):
    value = git('rev-parse', '--verify', commit + '^{commit}').decode().strip()
    require(re.fullmatch('[a-f0-9]{40}', value) is not None, 'MAINLINE_AI_COMMIT')
    return value


def tree(commit, prefix):
    names = [n for n in git('ls-tree', '-r', '--name-only', commit, '--', prefix).decode().split('\n') if n]
    require(all(n.startswith(prefix) and '..' not in n and '\\' not in n for n in names), 'MAINLINE_AI_TREE_PATH')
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
    require(len(parent) == API_PARENT_SERVER_FILES and set(parent) <= set(server), 'MAINLINE_AI_WOULD_DROP_LIVE_FILES')
    changed = sorted(n for n in server if n in parent and parent[n] != server[n])
    added = sorted(n for n in server if n not in parent)
    require(changed or added, 'MAINLINE_AI_NO_SERVER_CHANGE')
    manifest = canonical(dict(format='ido-mainline-ai-overlay-v1', sourceCommit=commit, parentImage=API_PARENT, parentSourceManifestSha256=API_PARENT_SOURCE,
        serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added),
        files={n: pin(b) for n, b in sorted(server.items())}, schemaChanges=0, nativeChanges=0, paymentProviderChanges=0))
    payload = {n: server[n] for n in changed + added}
    payload['mainline-ai-source.json'] = manifest
    payload['verify-mainline-ai-image.mjs'] = git('show', commit + ':' + HERE + 'verify-api-image.mjs')
    alias = 'ido-mainline-ai-api-parent:' + API_PARENT[7:]
    labels = {'io.ido.mainline-ai.source-commit': commit, 'io.ido.mainline-ai.source-manifest': sha(manifest), 'io.ido.mainline-ai.parent-image': API_PARENT}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-mainline-ai-image.mjs {sha(manifest)}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}; files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=API_PARENT, parentAlias=alias, parentSourceManifestSha256=API_PARENT_SOURCE, sourceSha256=sha(manifest), labels=labels,
                       serverFiles=len(server), changedServerFiles=len(changed), addedServerFiles=len(added), changed=changed, added=added)


def agent_context(commit):
    verifier = git('show', commit + ':' + HERE + 'verify-agent-overlay.py').decode()
    pins = {}
    for name in AGENT_FILES:
        before, after = git('show', AGENT_PARENT_COMMIT + ':' + ENGINE + name), git('show', commit + ':' + ENGINE + name)
        require(before != after and b'\r' not in before, 'MAINLINE_AI_AGENT_FILE_UNCHANGED')
        if name in PARENT_CRLF:
            before = before.replace(b'\n', b'\r\n')
        pins[name] = dict(parent=sha(before), successor=sha(after))
    # Any other engine difference from the live source stays out of this release by construction.
    for key, value in dict(FILES=pins, SOURCE_COMMIT=commit).items():
        marker = key + ' = None'; require(verifier.count(marker) == 1, 'MAINLINE_AI_AGENT_VERIFIER'); verifier = verifier.replace(marker, key + ' = ' + repr(value), 1)
    compile(verifier, 'verify-mainline-ai-agent.py', 'exec')
    alias = 'ido-mainline-ai-agent-parent:' + AGENT_PARENT[7:]
    labels = {'io.ido.mainline-ai.source-commit': commit, 'io.ido.mainline-ai.parent-image': AGENT_PARENT, 'io.ido.mainline-ai.engine-files': str(len(AGENT_FILES))}
    dockerfile = (f'FROM {alias}\nUSER root\nCOPY --chown=1000:1000 verify-mainline-ai-agent.py /app/verify-mainline-ai-agent.py\n'
                  'USER 1000:1000\nRUN python -I -B /app/verify-mainline-ai-agent.py parent\nUSER root\n')
    for name in AGENT_FILES: dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += 'USER 1000:1000\nRUN python -I -B /app/verify-mainline-ai-agent.py successor\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: git('show', commit + ':' + ENGINE + n) for n in AGENT_FILES}
    files['verify-mainline-ai-agent.py'] = verifier.encode(); files['Dockerfile'] = dockerfile.encode()
    return files, dict(parentImage=AGENT_PARENT, parentAlias=alias, labels=labels, files=pins)


def assemble(commit):
    commit = resolve(commit)
    api, api_scope = api_context(commit)
    agent, agent_scope = agent_context(commit)
    files = {**{'api/' + n: b for n, b in api.items()}, **{'agent/' + n: b for n, b in agent.items()}}
    inputs = canonical(dict(format='ido-mainline-ai-image-inputs-v1', sourceCommit=commit,
        api={k: v for k, v in api_scope.items() if k not in ('changed', 'added')}, agent=agent_scope,
        files={n: pin(b) for n, b in sorted(files.items())}))
    files['inputs.json'] = inputs
    return files, api_scope, agent_scope


def export(commit, destination):
    commit = resolve(commit)
    files, api_scope, agent_scope = assemble(commit)
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-images.py'] = git('show', commit + ':' + HERE + 'build-images.py')
    require(len(contents) <= 100 and sum(map(len, contents.values())) <= 8000000, 'MAINLINE_AI_ARCHIVE_LIMITS')
    packed = tar_bytes(contents); inputs_sha = sha(files['inputs.json'])
    unit = 'ido-mainline-ai-images-' + commit[:12]; directory = '/var/tmp/' + unit
    launcher = git('show', commit + ':' + HERE + 'launch-template.py').decode()
    for key, value in dict(ARCHIVE='/home/ecs-user/' + FILENAME, ARCHIVE_SHA=sha(packed), ARCHIVE_BYTES=len(packed), UNIT=unit, INPUTS_SHA=inputs_sha).items():
        marker = key + ' = None'; require(launcher.count(marker) == 1); launcher = launcher.replace(marker, key + ' = ' + repr(value))
    compile(launcher, 'mainline-ai-image-launcher', 'exec')
    command = ('# 将 ' + FILENAME + ' 上传到 /home/ecs-user/，在 ido-staging-app-01 整段执行一次。\n'
               '# 本步只构建两个新镜像（服务端 API、AI 引擎），并在离线容器里自检；不切换服务、不写数据库、不调用付费模型、不构建 APP。\n'
               "sudo -n python3 -I -B - <<'IDO_MAINLINE_AI_IMAGES'\n" + launcher + "\nIDO_MAINLINE_AI_IMAGES\n")
    progress = (f'sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\n'
                f'sudo -n tail -n 8 {directory}/progress.log\n')
    report = dict(sourceCommit=commit, archive=FILENAME, archiveSha256=sha(packed), archiveBytes=len(packed), inputsSha256=inputs_sha, unit=unit,
        receipt=directory + '/receipt.json', api=dict(parentImage=API_PARENT, changedServerFiles=len(api_scope['changed']), addedServerFiles=len(api_scope['added']),
        sourceManifestSha256=api_scope['sourceSha256']), agent=dict(parentImage=AGENT_PARENT, files=sorted(agent_scope['files'])),
        serverExecuted=False, servicesChanged=False, databaseWrites=0, mobileBuilds=0)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {FILENAME: packed, '01构建镜像.txt': command.encode(), '02查看镜像结果.txt': progress.encode(),
                      'image-handoff.json': (json.dumps(report, indent=2, ensure_ascii=False) + '\n').encode()}.items():
        path = out / name; require(not path.exists() or path.read_bytes() == raw, 'MAINLINE_AI_EXPORT_EXISTS'); path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination), ensure_ascii=False))
