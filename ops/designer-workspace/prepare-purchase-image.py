"""Create one pinned API/maintenance image context; no Docker or remote actions."""
import argparse
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('purchase_source', HERE / 'prepare-purchase-delivery.py')
P = importlib.util.module_from_spec(spec)
spec.loader.exec_module(P)
PARENT = 'sha256:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43'
ALIAS = 'ido-purchase-parent:105463b29ffd9ac87a4f7da77946a353d71eda2b6fb50dbbfcfe9755f351cd43'
SOURCE_MANIFEST = 'e1d172f4d0064e7468474736eb252d4fecefee3f32119b4f405a8bd69cc53d4a'


def assemble():
    source = P.assemble()
    P.require(P.pin(source[P.MANIFEST])['sha256'] == SOURCE_MANIFEST, 'PURCHASE_DELIVERY_CHANGED')
    payload = {name: raw for name, raw in source.items() if name.startswith(('server/', 'ops/designer-orders/'))}
    P.require(len(payload) == 548, 'PURCHASE_IMAGE_SCOPE')
    payload['verify-purchase-image.mjs'] = (HERE / 'verify-purchase-image.mjs').read_bytes().replace(b'\r\n', b'\n')
    manifest = dict(format='ido-purchase-image-source-v1', parentImage=PARENT,
        sourceManifestSha256=SOURCE_MANIFEST, roles=['api', 'purchase-maintenance'],
        serverFiles=536, maintenanceFiles=12, files={name: P.pin(raw) for name, raw in sorted(payload.items())})
    payload['purchase-image-source.json'] = P.canonical(manifest)
    digest = P.pin(payload['purchase-image-source.json'])['sha256']
    dockerfile = (f'FROM {ALIAS}\nUSER root\n'
        'COPY --chown=1000:1000 payload/server /app/server\n'
        'COPY --chown=1000:1000 payload/ops/designer-orders /app/ops/designer-orders\n'
        'COPY --chown=1000:1000 payload/verify-purchase-image.mjs payload/purchase-image-source.json /app/\n'
        'USER 1000:1000\n'
        f'RUN node /app/verify-purchase-image.mjs {digest}\n'
        f'LABEL io.ido.purchase.source-manifest="{SOURCE_MANIFEST}" io.ido.purchase.image-manifest="{digest}"\n')
    files = {'payload/' + name: raw for name, raw in payload.items()}
    files['Dockerfile'] = dockerfile.encode()
    contract = dict(format='ido-purchase-image-inputs-v1', parentImage=PARENT, parentAlias=ALIAS,
        sourceManifestSha256=SOURCE_MANIFEST, imageManifestSha256=digest,
        files={name: P.pin(raw) for name, raw in sorted(files.items())},
        roles=['api', 'purchase-maintenance'], sameImageForBothRoles=True,
        startup='API keeps inherited config and verified mounted launcher; maintenance overrides entrypoint to node',
        legacySourceLabels='Inherited historical labels are not complete-source evidence for this overlay',
        deploymentReady=False, imagesBuilt=0, mobileBuilds=0)
    files['image-inputs.json'] = P.canonical(contract)
    return files


def verify(directory):
    directory = Path(directory)
    P.require(directory.is_dir() and not directory.is_symlink(), 'IMAGE_CONTEXT_DIRECTORY')
    expected = assemble()
    found = set()
    for path in directory.rglob('*'):
        P.require(not path.is_symlink(), 'IMAGE_CONTEXT_LINK')
        if path.is_dir():
            continue
        name = path.relative_to(directory).as_posix()
        P.require(name in expected and path.read_bytes() == expected[name], 'IMAGE_CONTEXT_CHANGED')
        found.add(name)
    P.require(found == set(expected), 'IMAGE_CONTEXT_MISSING')
    return json.loads(expected['image-inputs.json'])


def prepare(directory):
    files = assemble()
    directory = Path(directory)
    directory.mkdir()
    for name, raw in files.items():
        path = directory / P.safe_name(name)
        path.parent.mkdir(exist_ok=True, parents=True)
        with path.open('xb') as output:
            output.write(raw)
    verify(directory)
    return dict(status='purchase-image-inputs-prepared', files=len(files),
        inputsSha256=P.pin(files['image-inputs.json'])['sha256'], parentImage=PARENT,
        imagesBuilt=0, mobileBuilds=0, deploymentReady=False)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['prepare', 'verify'])
    parser.add_argument('directory')
    args = parser.parse_args()
    result = prepare(args.directory) if args.mode == 'prepare' else verify(args.directory)
    print(json.dumps(result if args.mode == 'prepare' else {'status': 'purchase-image-inputs-verified',
        'imageManifestSha256': result['imageManifestSha256'], 'imagesBuilt': 0, 'deploymentReady': False}))
