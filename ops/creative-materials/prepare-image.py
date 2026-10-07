"""Reproducible publication/material overlay on the observed checkout-v2 image.

Only reviewed feature/prerequisite diffs are transplanted. No current-tree
server file is copied wholesale, and this exporter never talks to the server.
"""
import argparse
import difflib
import importlib.util
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
PARENT_SOURCE = 'f99aaf3d9ce4cf4e04933289ff167bb4a092f05f'
PARENT_IMAGE = 'sha256:c06a7158e693b88e07ea7bed5cf8cb2438927f0462fe6ad19aa4bb810d20165c'
PARENT_MANIFEST = 'ee4a57ff417292a601b1731a57851e64e0b58c3c9c78baacb305a012b18edbd1'
# Receipt authority and registered-video checks are prerequisites of publishing.
CHANGES = ('af10ad168cb6d1b71e1a7ce3b8e0024e3e5b38cb',
           '307c0f28079daa04922f3293e86cc76d861c0de6',
           'ed324e6d6ce15d7b6bf6e0983278e0a9b42d8805')
EXPECTED_PATHS = {
 'server/api/agent-app-routing.ts', 'server/api/routes/creative-material-routes.ts',
 'server/bootstrap.mjs', 'server/candidates/agent-app-resources.ts',
 'server/candidates/agent-app-runtime.ts', 'server/candidates/designer-session-service.ts',
 'server/context/content-community.ts', 'server/context/creative-material.ts',
 'server/context/designer-reference.ts', 'server/context/designer-session.ts',
 'server/engines/creative-material-oss.ts', 'server/orchestration/content-community-service.ts',
 'server/orchestration/creative-material-service.ts', 'server/orchestration/designer-reference-service.ts',
 'server/storage/postgres/content-community-repository.ts',
 'server/storage/postgres/content-mutation-receipt-schema.ts',
 'server/storage/postgres/creative-material-migration.ts',
 'server/storage/postgres/creative-material-reference-schema.sql',
 'server/storage/postgres/creative-material-repository.ts',
 'server/storage/postgres/creative-material-schema.sql',
 'server/storage/postgres/designer-reference-repository.ts',
 'server/storage/postgres/designer-session-repository.ts',
}


def load_parent_tool():
    spec = importlib.util.spec_from_file_location('materials_checkout_parent', ROOT/'ops/checkout-direct/prepare-image.py')
    module = importlib.util.module_from_spec(spec); spec.loader.exec_module(module)
    return module

P = load_parent_tool()
sha, pin, canonical, blob = P.sha, P.pin, P.canonical, P.blob


def parent_source():
    files, source = P.base_source()
    overlay, _ = P.assemble(PARENT_SOURCE)
    files.update(overlay)
    if sha(files['payload/purchase-image-source.json']) != PARENT_MANIFEST:
        raise ValueError('MATERIALS_PARENT_SOURCE_CHANGED')
    return {name[8:]: raw for name, raw in files.items() if name.startswith('payload/')}, source


def transplant(current, before, after):
    if current == before:
        return after
    # Local checkout historically has CRLF; committed/runtime bytes remain LF.
    old, new = before.decode().splitlines(keepends=True), after.decode().splitlines(keepends=True)
    result = current.decode()
    for group in difflib.SequenceMatcher(a=old, b=new, autojunk=False).get_grouped_opcodes(1):
        a = ''.join(old[group[0][1]:group[-1][2]])
        b = ''.join(new[group[0][3]:group[-1][4]])
        if not a or result.count(a) != 1:
            raise ValueError('MATERIALS_PATCH_CONTEXT_CHANGED')
        result = result.replace(a, b, 1)
    return result.encode()


def patched_source(parent):
    result = dict(parent); touched = set()
    for change in CHANGES:
        previous = subprocess.check_output(['git', 'rev-parse', change+'^'], cwd=ROOT).decode().strip()
        changes = subprocess.check_output(['git', 'diff', '--name-status', previous, change, '--', 'server'], cwd=ROOT).decode().splitlines()
        for line in changes:
            kind, name = line.split('\t')
            if name not in EXPECTED_PATHS or kind not in ('A','M'):
                raise ValueError('MATERIALS_PATCH_SCOPE')
            after = blob(change, name)
            if kind == 'A':
                if name in result: raise ValueError('MATERIALS_NEW_FILE_OCCUPIED')
                result[name] = after
            else:
                result[name] = transplant(result[name], blob(previous, name), after)
            touched.add(name)
    if touched != EXPECTED_PATHS: raise ValueError('MATERIALS_PATCH_MISSING')
    return result


def assemble(commit):
    parent, source = parent_source()
    updated = patched_source(parent)
    # Keep old source manifests/verifiers as immutable parent provenance. The
    # new image has its own complete inventory; the old 536-file verifier is
    # intentionally NOT its acceptance gate.
    additions = {
        'verify-materials-image.mjs': blob(commit,'ops/creative-materials/verify-image.mjs'),
        'ops/creative-materials/schema.ts': blob(commit,'ops/creative-materials/schema.ts'),
    }
    updated.update(additions)
    inventory = {name: pin(raw) for name,raw in sorted(updated.items())}
    server_count = sum(name.startswith('server/') for name in inventory)
    if server_count != 545: raise ValueError('MATERIALS_SERVER_COUNT')
    manifest = canonical(dict(format='ido-materials-overlay-v1',sourceCommit=commit,featureCommits=list(CHANGES),
        parentImage=PARENT_IMAGE,parentPurchaseManifestSha256=PARENT_MANIFEST,
        serverFiles=server_count,patches={n:dict(before=pin(parent[n]) if n in parent else None,after=pin(updated[n])) for n in sorted(EXPECTED_PATHS)},
        files=inventory,requiredSchema=['content_mutation_receipts','creative_material_internal'],
        runtimeFlag='CREATIVE_MATERIALS_ENABLED',runtimeFlagDefault=False,nativeChanges=0))
    source_sha=sha(manifest)
    payload={n:raw for n,raw in updated.items() if parent.get(n)!=raw}
    payload['materials-source.json']=manifest
    alias='ido-materials-parent:'+PARENT_IMAGE[7:]
    labels={'io.ido.materials.source-commit':commit,'io.ido.materials.source-manifest':source_sha,'io.ido.materials.parent-image':PARENT_IMAGE}
    dockerfile=f'FROM {alias}\nUSER root\n'
    for name in sorted(payload): dockerfile+=f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile+=f'USER 1000:1000\nRUN node /app/verify-materials-image.mjs {source_sha}\n'
    dockerfile+='LABEL '+' '.join(k+'="'+v+'"' for k,v in labels.items())+'\n'
    files={'payload/'+n:raw for n,raw in payload.items()}
    files['Dockerfile']=dockerfile.encode()
    files['inputs.json']=canonical(dict(format='ido-materials-image-inputs-v1',sourceCommit=commit,
        sourceSha256=source_sha,parentImage=PARENT_IMAGE,parentAlias=alias,labels=labels,
        serverFiles=server_count,patchedServerFiles=len(EXPECTED_PATHS),files={n:pin(b) for n,b in sorted(files.items())}))
    return files,source,parent,updated


def export(commit,destination):
    files,source,_,_=assemble(commit)
    contents={'context/'+n:b for n,b in files.items()}
    contents['build-image.py']=blob(commit,'ops/creative-materials/build-image.py')
    packed=source.tar_bytes(contents); archive_sha=sha(packed); inputs_sha=sha(files['inputs.json'])
    unit='ido-materials-image-'+commit[:12]; directory='/var/tmp/'+unit
    filename='publication-materials-server-20261008-v1.tar.gz'; archive='/home/ecs-user/'+filename
    command=f"""# 将 {filename} 作为文件上传到 /home/ecs-user/，然后整段复制执行一次。
# 只准备和验证服务器镜像，不切换服务、不修改数据库、不构建 APP。
sudo -n bash <<'IDO_MATERIALS_IMAGE'
set -euo pipefail
umask 077
test "$(hostname -s)" = 'ido-staging-app-01'
test -f '{archive}'
test ! -L '{archive}'
printf '%s  %s\\n' '{archive_sha}' '{archive}' | sha256sum --check -
mkdir -m 700 '{directory}'
tar --extract --gzip --file '{archive}' --directory '{directory}' --no-same-owner --no-same-permissions
cat > '{directory}/build.sh' <<'IDO_MATERIALS_JOB'
set -euo pipefail
cd '{directory}'
python3 -I -B build-image.py context {inputs_sha} '{directory}/receipt.json'
IDO_MATERIALS_JOB
chmod 400 '{directory}/build.sh'
touch '{directory}/progress.log'
chmod 600 '{directory}/progress.log'
systemd-run --unit='{unit}' --property=Type=exec --property=Restart=no --property=StandardInput=null --property='StandardOutput=append:{directory}/progress.log' --property='StandardError=append:{directory}/progress.log' /bin/bash '{directory}/build.sh'
IDO_MATERIALS_IMAGE
"""
    progress=f"sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus\nsudo -n tail -n 5 {directory}/progress.log\n"
    report=dict(sourceCommit=commit,archiveSha256=archive_sha,archiveBytes=len(packed),inputSha256=inputs_sha,
        parentImage=PARENT_IMAGE,patches=sorted(EXPECTED_PATHS),unit=unit,receipt=directory+'/receipt.json',
        serverExecuted=False,serverDeploymentPending=True,databaseWrites=0,mobileBuilds=0,paymentTested=False)
    out=Path(destination);out.mkdir(parents=True,exist_ok=True)
    for n,raw in {filename:packed,'01-准备服务器镜像.txt':command.encode(),
            '02-查看准备结果.txt':progress.encode(),'image-handoff.json':json.dumps(report,indent=2).encode()}.items():
        path=out/n
        if path.exists() and path.read_bytes()!=raw: raise ValueError('MATERIALS_EXPORT_EXISTS')
        path.write_bytes(raw)
    return report


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('commit');parser.add_argument('destination')
    args=parser.parse_args();print(json.dumps(export(args.commit,args.destination)))
