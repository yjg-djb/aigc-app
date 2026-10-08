"""Export one reviewed personal-photo resolver fix onto the observed materials image."""
import argparse
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PARENT_SOURCE = '7f751dc3d6814ea4025114981e0b8dea9e6a800c'
PARENT_IMAGE = 'sha256:432fbffe7d5fa16ceda838f61edb40d68abed8cf2549006b8395c9b50dcbcdf1'
PARENT_MANIFEST = '0691bd5775dbdaab9a4c2ab60f95be76605aa7e58ea245685c3fb8b646553202'
FEATURE = 'b270e31eeae7b4c18a9d1752e68d2513517d336d'
PATCH = 'server/candidates/agent-app-resources.ts'
EXPECTED_PATHS = {PATCH}
spec = importlib.util.spec_from_file_location('photo_materials_parent', ROOT/'ops/creative-materials/prepare-image.py')
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
sha, pin, canonical, blob = P.sha, P.pin, P.canonical, P.blob


def parent_source():
    files, source, _, parent = P.assemble(PARENT_SOURCE)
    manifest = files['payload/materials-source.json']
    if sha(manifest) != PARENT_MANIFEST: raise ValueError('PHOTO_COMPAT_PARENT_CHANGED')
    return {**parent, 'materials-source.json': manifest}, source


def patched_source(parent):
    previous = subprocess.check_output(['git','rev-parse',FEATURE+'^'],cwd=ROOT).decode().strip()
    before, after = blob(previous, PATCH), blob(FEATURE, PATCH)
    old = b'models: media?.models ?? services.models!,'
    new = b'models: tryOn ? { resolve: (userId, modelId) => tryOn!.media.resolveModel(userId, modelId) } : media?.models ?? services.models!,'
    if before.count(old) != 1 or before.replace(old,new,1) != after:
        raise ValueError('PHOTO_COMPAT_FEATURE_SCOPE')
    current = parent[PATCH]
    if current.count(old) != 1: raise ValueError('PHOTO_COMPAT_PATCH_CONTEXT_CHANGED')
    return {**parent, PATCH: current.replace(old,new,1)}


def assemble(commit):
    parent, source = parent_source()
    updated = patched_source(parent)
    updated['verify-photo-compat-image.mjs'] = blob(commit,'ops/studio-personal-photo/verify-image.mjs')
    inventory = {n:pin(b) for n,b in sorted(updated.items())}
    server_count = sum(n.startswith('server/') for n in inventory)
    if server_count != 545: raise ValueError('PHOTO_COMPAT_SERVER_COUNT')
    manifest = canonical(dict(format='ido-photo-compat-overlay-v1',sourceCommit=commit,featureCommit=FEATURE,
        parentImage=PARENT_IMAGE,parentMaterialsManifestSha256=PARENT_MANIFEST,
        serverFiles=server_count,patches={PATCH:dict(before=pin(parent[PATCH]),after=pin(updated[PATCH]))},
        files=inventory,migrations=0,nativeChanges=0,paymentProviderChanges=0))
    source_sha = sha(manifest)
    payload = {n:b for n,b in updated.items() if parent.get(n)!=b}
    payload['photo-compat-source.json'] = manifest
    alias = 'ido-photo-compat-parent:'+PARENT_IMAGE[7:]
    labels = {'io.ido.photo-compat.source-commit':commit,'io.ido.photo-compat.source-manifest':source_sha,'io.ido.photo-compat.parent-image':PARENT_IMAGE}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile+=f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile+=f'USER 1000:1000\nRUN node /app/verify-photo-compat-image.mjs {source_sha}\n'
    dockerfile+='LABEL '+' '.join(k+'="'+v+'"' for k,v in labels.items())+'\n'
    files = {'payload/'+n:b for n,b in payload.items()}
    files['Dockerfile'] = dockerfile.encode()
    files['inputs.json'] = canonical(dict(format='ido-photo-compat-image-inputs-v1',sourceCommit=commit,
        sourceSha256=source_sha,parentImage=PARENT_IMAGE,parentAlias=alias,labels=labels,
        serverFiles=server_count,patchedServerFiles=1,files={n:pin(b) for n,b in sorted(files.items())}))
    return files,source,parent,updated


def export(commit,destination):
    files,source,_,_=assemble(commit)
    contents={'context/'+n:b for n,b in files.items()}
    contents['build-image.py']=blob(commit,'ops/studio-personal-photo/build-image.py')
    packed=source.tar_bytes(contents); archive_sha=sha(packed); inputs_sha=sha(files['inputs.json'])
    unit='ido-photo-compat-image-'+commit[:12]; directory='/var/tmp/'+unit
    filename='studio-personal-photo-server-20261008-v1.tar.gz'; archive='/home/ecs-user/'+filename
    command=f"""# 将 {filename} 作为文件上传到 /home/ecs-user/，然后整段复制执行一次。
# 只准备和验证服务器镜像，不切换服务、不修改数据库、不构建 APP。
sudo -n bash <<'IDO_PHOTO_COMPAT_IMAGE'
set -euo pipefail
umask 077
test "$(hostname -s)" = 'ido-staging-app-01'
test -f '{archive}'
test ! -L '{archive}'
printf '%s  %s\\n' '{archive_sha}' '{archive}' | sha256sum --check -
mkdir -m 700 '{directory}'
tar --extract --gzip --file '{archive}' --directory '{directory}' --no-same-owner --no-same-permissions
cat > '{directory}/build.sh' <<'IDO_PHOTO_COMPAT_JOB'
set -euo pipefail
umask 077
cd '{directory}'
python3 -I -B build-image.py context {inputs_sha} '{directory}/receipt.json'
IDO_PHOTO_COMPAT_JOB
chmod 400 '{directory}/build.sh'
touch '{directory}/progress.log'
chmod 600 '{directory}/progress.log'
systemd-run --unit='{unit}' --property=Type=exec --property=Restart=no --property=StandardInput=null --property='StandardOutput=append:{directory}/progress.log' --property='StandardError=append:{directory}/progress.log' /bin/bash '{directory}/build.sh'
IDO_PHOTO_COMPAT_IMAGE
"""
    progress=f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 5 {directory}/progress.log\n"
    report=dict(sourceCommit=commit,archiveSha256=archive_sha,archiveBytes=len(packed),inputSha256=inputs_sha,
        parentImage=PARENT_IMAGE,patches=sorted(EXPECTED_PATHS),unit=unit,receipt=directory+'/receipt.json',
        serverExecuted=False,serverDeploymentPending=True,databaseWrites=0,mobileBuilds=0,paymentTested=False)
    out=Path(destination);out.mkdir(parents=True,exist_ok=True)
    for n,raw in {filename:packed,'01-准备服务器镜像.txt':command.encode(),
            '02-查看准备结果.txt':progress.encode(),'image-handoff.json':json.dumps(report,indent=2).encode()}.items():
        path=out/n
        if path.exists() and path.read_bytes()!=raw: raise ValueError('PHOTO_COMPAT_EXPORT_EXISTS')
        path.write_bytes(raw)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.destination)))
