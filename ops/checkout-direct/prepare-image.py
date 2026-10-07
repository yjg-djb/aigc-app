"""Export only three committed checkout patches on the observed server image."""
import argparse
import difflib
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
BASE_COMMIT = 'a5791c1e435b88f11516550517d3f0961e350d0c'
PARENT = 'sha256:99fd3afdf5fe15a91d35dd9fe2a25240a9161d60a1c4aa3cb86e53561d73d6a7'
PARENT_MANIFEST = '348f97e6301d686511abb7f90cae0ccaf59ade13a88c92c5678712b3da9345b0'
# Transplant only these reviewed checkout commits onto the observed parent.
# Copying current whole files also imported unreleased refund dependencies.
CHECKOUT_COMMITS = ('e564a522b2ca89f5676cc5208905852d451f1ea5', '1d086cac58d6fd4105890488aec19a86e030a1cf')
PATCHES = ('server/context/commerce.ts', 'server/storage/postgres/commerce-repository.ts', 'server/bootstrap.mjs')


def sha(raw):
    return hashlib.sha256(raw).hexdigest()


def pin(raw):
    return dict(bytes=len(raw), sha256=sha(raw))


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def blob(commit, name):
    if not re.fullmatch('[a-f0-9]{40}', commit):
        raise ValueError('COMMIT_REQUIRED')
    return subprocess.check_output(['git', 'show', commit + ':' + name], cwd=ROOT)


def base_source():
    path = ROOT / 'ops/designer-workspace/prepare-purchase-timing-image.py'
    spec = importlib.util.spec_from_file_location('checkout_base_image', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    files, _, _, source = module.assemble(BASE_COMMIT)
    if sha(files['payload/purchase-image-source.json']) != PARENT_MANIFEST:
        raise ValueError('PARENT_SOURCE_CHANGED')
    return files, source


def scoped_patches(previous):
    patches = {name: previous['payload/' + name] for name in PATCHES}
    for change in CHECKOUT_COMMITS:
        parent = subprocess.check_output(['git', 'rev-parse', change + '^'], cwd=ROOT).decode().strip()
        for name in PATCHES:
            old = blob(parent, name).decode('utf-8').splitlines(keepends=True)
            new = blob(change, name).decode('utf-8').splitlines(keepends=True)
            result = patches[name].decode('utf-8')
            for group in difflib.SequenceMatcher(a=old, b=new, autojunk=False).get_grouped_opcodes(1):
                before = ''.join(old[group[0][1]:group[-1][2]])
                after = ''.join(new[group[0][3]:group[-1][4]])
                if not before or result.count(before) != 1:
                    raise ValueError('CHECKOUT_PATCH_CONTEXT_CHANGED')
                result = result.replace(before, after, 1)
            patches[name] = result.encode('utf-8')
    return patches


def assemble(commit):
    previous, source = base_source()
    before_manifest = json.loads(previous['payload/purchase-image-source.json'])
    patches = scoped_patches(previous)
    if any(raw == previous['payload/' + name] for name, raw in patches.items()):
        raise ValueError('CHECKOUT_PATCH_MISSING')
    checks = {
        'verify-checkout-image.mjs': blob(commit, 'ops/checkout-direct/verify-image.mjs'),
        'verify-checkout-bootstrap.mjs': blob(commit, 'ops/checkout-direct/verify-bootstrap.mjs'),
    }
    checkout_source = canonical(dict(format='ido-checkout-overlay-v2', sourceCommit=commit, checkoutCommits=list(CHECKOUT_COMMITS), parentImage=PARENT,
        parentPurchaseManifestSha256=PARENT_MANIFEST, checks={name: pin(raw) for name, raw in checks.items()}, patches={n: dict(before=pin(previous['payload/' + n]), after=pin(b)) for n, b in patches.items()},
        migrations=0, nativeChanges=0, paymentProviderChanges=0))
    source_sha = sha(checkout_source)
    updated_manifest = {**before_manifest, 'sourceManifestSha256': source_sha, 'parentImage': PARENT,
        'parentPurchaseManifestSha256': PARENT_MANIFEST, 'files': {**before_manifest['files'], **{n: pin(b) for n, b in patches.items()}}}
    purchase_manifest = canonical(updated_manifest)
    purchase_sha = sha(purchase_manifest)
    payload = {**patches, 'purchase-image-source.json': purchase_manifest, 'checkout-source.json': checkout_source,
        **checks}
    alias = 'ido-checkout-parent:' + PARENT[7:]
    labels = {'io.ido.checkout.source-commit': commit, 'io.ido.checkout.source-manifest': source_sha, 'io.ido.purchase.image-manifest': purchase_sha, 'io.ido.purchase.source-manifest': source_sha}
    dockerfile = f'FROM {alias}\nUSER root\n'
    for name in payload:
        dockerfile += f'COPY --chown=1000:1000 payload/{name} /app/{name}\n'
    dockerfile += f'USER 1000:1000\nRUN node /app/verify-checkout-image.mjs {source_sha}\n'
    dockerfile += 'LABEL ' + ' '.join(k + '="' + v + '"' for k, v in labels.items()) + '\n'
    files = {'payload/' + n: b for n, b in payload.items()}
    files['Dockerfile'] = dockerfile.encode()
    inputs = dict(format='ido-checkout-image-inputs-v1', sourceCommit=commit, sourceSha256=source_sha,
        parentImage=PARENT, parentAlias=alias, purchaseManifestSha256=purchase_sha, labels=labels,
        files={n: pin(b) for n, b in files.items()})
    files['inputs.json'] = canonical(inputs)
    return files, source


def export(commit, destination):
    files, source = assemble(commit)
    inputs_sha = sha(files['inputs.json'])
    contents = {'context/' + n: b for n, b in files.items()}
    contents['build-image.py'] = blob(commit, 'ops/checkout-direct/build-image.py')
    packed = source.tar_bytes(contents)
    archive_sha = sha(packed)
    unit = 'ido-checkout-image-' + commit[:12]
    directory = '/var/tmp/' + unit
    archive = '/home/ecs-user/checkout-server-fix-v2.tar.gz'
    job = f'''set -euo pipefail
cd '{directory}'
python3 -I -B build-image.py context {inputs_sha} '{directory}/receipt.json'
'''
    command = f'''# 将 checkout-server-fix-v2.tar.gz 作为文件上传到 /home/ecs-user/，然后整段复制执行。
# 本步只构建和校验服务器修复镜像，不停止或切换服务，不改数据库，不构建苹果安装包。
sudo -n bash <<'IDO_CHECKOUT_IMAGE'
set -euo pipefail
umask 077
test "$(hostname -s)" = 'ido-staging-app-01'
test -f '{archive}'
test ! -L '{archive}'
printf '%s  %s\\n' '{archive_sha}' '{archive}' | sha256sum --check -
mkdir -m 700 '{directory}'
tar --extract --gzip --file '{archive}' --directory '{directory}' --no-same-owner --no-same-permissions
cat > '{directory}/build.sh' <<'IDO_CHECKOUT_JOB'
{job}IDO_CHECKOUT_JOB
chmod 400 '{directory}/build.sh'
touch '{directory}/progress.log'
chmod 600 '{directory}/progress.log'
systemd-run --unit='{unit}' --property=Type=exec --property=Restart=no --property=StandardInput=null --property='StandardOutput=append:{directory}/progress.log' --property='StandardError=append:{directory}/progress.log' /bin/bash '{directory}/build.sh'
IDO_CHECKOUT_IMAGE
'''
    progress = f'''sudo -n systemctl show {unit}.service --no-pager --property=ActiveState,SubState,Result,ExecMainStatus
sudo -n tail -n 5 {directory}/progress.log
'''
    report = dict(sourceCommit=commit, archiveSha256=archive_sha, archiveBytes=len(packed), inputSha256=inputs_sha,
        patches=list(PATCHES), parentImage=PARENT, unit=unit, receipt=directory + '/receipt.json', serverExecuted=False,
        serverDeploymentPending=True, mobileBuilds=0, paymentTested=False)
    out = Path(destination); out.mkdir(parents=True, exist_ok=True)
    for name, raw in {'checkout-server-fix-v2.tar.gz': packed, '08-准备修正版服务器镜像.txt': command.encode(),
        '09-查看修正版准备结果.txt': progress.encode(), 'image-handoff.json': json.dumps(report, indent=2).encode()}.items():
        path = out / name
        if path.exists() and path.read_bytes() != raw:
            raise ValueError('CHECKOUT_EXPORT_EXISTS')
        path.write_bytes(raw)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(); parser.add_argument('commit'); parser.add_argument('destination')
    args = parser.parse_args(); print(json.dumps(export(args.commit, args.destination)))
