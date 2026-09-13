"""Assemble public runtime files only; never connects to Docker, SSH or a database."""
import argparse
import importlib.util
import json
from pathlib import Path

spec = importlib.util.spec_from_file_location('management_derive', Path(__file__).resolve().parents[1] / 'ops/management/derive-runtime.py')
derive = importlib.util.module_from_spec(spec)
spec.loader.exec_module(derive)

parser = argparse.ArgumentParser()
for name in ['baseline', 'identity', 'web', 'edge', 'api-archive', 'source-commit', 'output']:
    parser.add_argument('--' + name, required=True)
args = parser.parse_args()
root, output = Path(args.baseline).resolve(), Path(args.output).resolve()
web = Path(args.web).resolve()
web_files = {str(path.relative_to(web)).replace('\\', '/'): path.read_bytes() for path in web.rglob('*') if path.is_file() and not path.is_symlink()}
files = derive.derive(lambda name: (root / name).read_bytes(),
    api_image=json.loads(Path(args.api_archive).read_bytes()), source_commit=args.source_commit,
    identity=json.loads((Path(args.identity) / 'review.json').read_bytes()), web_files=web_files,
    edge=(Path(args.edge) / 'remote-edge.mjs').read_bytes(), edge_descriptor=json.loads((Path(args.edge) / 'management-edge-manifest.json').read_bytes()))
output.mkdir()  # A new directory; no overwrite or cleanup of prior delivery.
for name, raw in files.items():
    destination = output / name
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open('xb') as stream:
        stream.write(raw)
report = {'format': 'ido-management-runtime-preparation-v1', 'directory': str(output),
    'runtimeManifestSha256': derive.sha(files['ai-deployment-manifest.json']), 'installerSha256': derive.sha(files['deploy.py']),
    'files': len(files), 'sourceSchema': derive.SOURCE_SCHEMA, 'targetSchema': derive.TARGET_SCHEMA,
    'parentRuntimeManifestSha256': derive.PARENT, 'deploymentReady': False, 'remoteWrites': 0}
print(json.dumps(report))
