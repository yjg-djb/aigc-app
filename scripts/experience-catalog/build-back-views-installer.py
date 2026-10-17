"""Local only: pack the 18 reviewed back views into a deterministic archive and embed it in a single user-run installer."""
import base64
import hashlib
import io
import json
from pathlib import Path
import re
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
VERSION = 'experience-back-views-20261018-v1'
BASE = '/mobile-candidate/static/experience-catalog-v1/'
sha = lambda raw: hashlib.sha256(raw).hexdigest()

files = []
for path in sorted((HERE / 'back-views').glob('*.jpg')):
    data = path.read_bytes()
    source = re.sub(r'(-pendant)?-back\.jpg$', '.png', path.name)
    files.append({'name': path.name, 'source': source, 'sourceSha256': sha((ROOT / 'public' / 'experience-catalog-v1' / source).read_bytes()),
                  'bytes': len(data), 'sha256': sha(data), 'provenanceMarked': True})
assert len(files) == 18
manifest = {'version': VERSION, 'basePath': BASE, 'files': files, 'bytes': sum(item['bytes'] for item in files)}
manifest_raw = (json.dumps(manifest, indent=2) + '\n').encode()
(HERE / 'back-views-manifest.json').write_bytes(manifest_raw)
buffer = io.BytesIO()
with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_STORED) as archive:
    for name, data in [('back-views-manifest.json', manifest_raw)] + [(item['name'], (HERE / 'back-views' / item['name']).read_bytes()) for item in files]:
        archive.writestr(zipfile.ZipInfo(name, date_time=(2026, 10, 18, 0, 0, 0)), data)
archive = buffer.getvalue()
source = (HERE / 'install-back-views.py').read_bytes().replace(b'\r\n', b'\n')
assert source.count(b'\nPAYLOAD_B64 = None\n') == 1
installer = source.replace(b'\nPAYLOAD_B64 = None\n', b'\nPAYLOAD_B64 = ' + repr(base64.b64encode(archive).decode()).encode() + b'\n')
out = ROOT / 'deliverables' / 'experience-back-views-20261018'
out.mkdir(exist_ok=True)
target = out / 'install-experience-back-views-v1.py'
target.write_bytes(installer)
receipt = {'file': target.name, 'bytes': len(installer), 'sha256': sha(installer), 'version': VERSION, 'archiveSha256': sha(archive),
           'engineSha256': sha(source), 'files': len(files), 'deploymentExecuted': False}
(out / 'delivery-receipt.json').write_bytes((json.dumps(receipt, indent=2) + '\n').encode())
print(json.dumps(receipt))
