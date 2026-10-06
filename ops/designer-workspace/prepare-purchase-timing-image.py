"""Export the original purchase image with only two reviewed timing fixes.

No Docker, deployment, database or mobile build action occurs in this exporter.
Historical delivery exporters/pins remain untouched for incident recovery.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import types

ROOT=Path(__file__).resolve().parents[2]
BASE_SOURCE='e1d172f4d0064e7468474736eb252d4fecefee3f32119b4f405a8bd69cc53d4a'
PATCHES=('ops/designer-orders/purchase-channel.ts','ops/designer-orders/purchase-worker.py')


def assemble(commit):
    if re.fullmatch('[a-f0-9]{40}',commit) is None:raise ValueError('COMMIT_REQUIRED')
    def blob(name):return subprocess.check_output(['git','show',commit+':'+name],cwd=ROOT)
    def module(name):
        path=ROOT/'ops/designer-workspace'/name
        value=types.ModuleType(name);value.__file__=str(path)
        exec(compile(blob(path.relative_to(ROOT).as_posix()),str(path),'exec'),value.__dict__)
        return value
    image=module('prepare-purchase-image.py');source=image.P
    original=source.assemble()
    source.require(source.pin(original[source.MANIFEST])['sha256']==BASE_SOURCE,'ORIGINAL_DELIVERY_CHANGED')
    updated=dict(original);manifest=json.loads(original[source.MANIFEST])
    for name in PATCHES:
        updated[name]=blob(name)
        source.require(updated[name]!=original[name],'TIMING_PATCH_MISSING')
        manifest['files'][name]=dict(**source.pin(updated[name]),sourceCommit=commit)
    source.require({n for n in original if original[n]!=updated[n]}==set(PATCHES),'PATCH_SCOPE_CHANGED')
    manifest.update(baseSourceManifestSha256=BASE_SOURCE,maintenancePatchCommit=commit,maintenancePatchFiles=list(PATCHES))
    updated[source.MANIFEST]=source.canonical(manifest)
    source_sha=source.pin(updated[source.MANIFEST])['sha256']
    image.SOURCE_MANIFEST=source_sha
    image.P.assemble=lambda:dict(updated)
    files=image.assemble()
    # Pin the verifier from the same committed source, never a dirty checkout.
    source.require(files['payload/verify-purchase-image.mjs']==blob('ops/designer-workspace/verify-purchase-image.mjs'),
                   'VERIFIER_WORKTREE_CHANGED')
    builder=blob('ops/designer-workspace/build-purchase-image.py').decode()
    marker="SOURCE = '"+BASE_SOURCE+"'"
    source.require(builder.count(marker)==1,'BUILDER_SOURCE_PIN_CHANGED')
    builder=builder.replace(marker,"SOURCE = '"+source_sha+"'").encode()
    compile(builder,'build-purchase-timing-image.py','exec')
    return files,builder,updated[source.MANIFEST],source


def export(commit,destination):
    files,builder,manifest,source=assemble(commit)
    inputs=source.pin(files['image-inputs.json'])['sha256']
    contents={'context/'+name:raw for name,raw in files.items()}
    contents.update({'build-purchase-timing-image.py':builder,'purchase-source-manifest.json':manifest})
    archive=source.tar_bytes(contents);sha=source.pin(archive)['sha256']
    unit='ido-purchase-timing-image-'+commit[:12]
    directory='/var/tmp/'+unit
    job=f'''set -euo pipefail
cd '{directory}'
python3 -I -B build-purchase-timing-image.py check context {inputs}
python3 -I -B build-purchase-timing-image.py build context {inputs} --receipt '{directory}/purchase-image-receipt.json'
sha256sum '{directory}/purchase-image-receipt.json'
'''
    command=f'''# 上传 purchase-timing-image-inputs.tar.gz 到 /home/ecs-user/，在 ido-staging-app-01 执行一次。
# 仅在后台构建并校验服务端镜像，不停止/切换服务、不改数据库、不构建 APP 安装包。
sudo -n bash <<'IDO_PURCHASE_TIMING_IMAGE'
set -euo pipefail
umask 077
test "$(hostname -s)" = 'ido-staging-app-01'
purchase_archive='/home/ecs-user/purchase-timing-image-inputs.tar.gz'
test -f "$purchase_archive"
test ! -L "$purchase_archive"
printf '%s  %s\n' '{sha}' "$purchase_archive" | sha256sum --check -
mkdir -m 700 '{directory}'
tar --extract --gzip --file "$purchase_archive" --directory '{directory}' --no-same-owner --no-same-permissions
cat > '{directory}/build.sh' <<'IDO_IMAGE_JOB'
{job}IDO_IMAGE_JOB
chmod 400 '{directory}/build.sh'
touch '{directory}/progress.log'
chmod 600 '{directory}/progress.log'
systemd-run --unit='{unit}' --property=Type=exec --property=Restart=no --property=StandardInput=null \
  --property='StandardOutput=append:{directory}/progress.log' \
  --property='StandardError=append:{directory}/progress.log' /bin/bash '{directory}/build.sh'
IDO_PURCHASE_TIMING_IMAGE

# 下面两条只读查看，可以重复执行；不要重复上面的启动命令。
sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 15 {directory}/progress.log
'''
    report=dict(sourceCommit=commit,archiveSha256=sha,archiveBytes=len(archive),inputSha256=inputs,
        sourceManifestSha256=source.pin(manifest)['sha256'],unit=unit,patches=list(PATCHES),
        serverFilesChanged=0,mobileBuilds=0,imagesBuilt=0,serverExecuted=False)
    folder=Path(destination);folder.mkdir(parents=True,exist_ok=True)
    outputs={'purchase-timing-image-inputs.tar.gz':archive,'准备修复版服务端镜像.txt':command.encode(),
        '查看镜像准备进度.txt':('\n'.join(command.splitlines()[-2:])+'\n').encode(),
        'handoff.json':json.dumps(report,indent=2).encode()}
    for name,data in outputs.items():
        path=folder/name
        if path.exists() and path.read_bytes()!=data:raise ValueError('EXPORT_ALREADY_EXISTS')
        path.write_bytes(data)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.destination)))
