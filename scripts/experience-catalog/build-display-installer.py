"""Local only: embed the reviewed display-image archive into a single user-run installer."""
import base64
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
VERSION = 'experience-display-images-20261017-v1'
archive = (HERE / 'display-release' / (VERSION + '.zip')).read_bytes()
source = (HERE / 'install-display-images.py').read_bytes().replace(b'\r\n', b'\n')
assert source.count(b'\nPAYLOAD_B64 = None\n') == 1
installer = source.replace(b'\nPAYLOAD_B64 = None\n', b'\nPAYLOAD_B64 = ' + repr(base64.b64encode(archive).decode()).encode() + b'\n')
out = HERE.parent.parent / 'deliverables' / 'experience-display-images-20261017'
out.mkdir(exist_ok=True)
target = out / 'install-experience-display-images-v1.py'
target.write_bytes(installer)
receipt = {'file': target.name, 'bytes': len(installer), 'sha256': hashlib.sha256(installer).hexdigest(), 'version': VERSION,
           'archiveSha256': hashlib.sha256(archive).hexdigest(), 'engineSha256': hashlib.sha256(source).hexdigest(), 'deploymentExecuted': False}
(out / 'delivery-receipt.json').write_bytes((json.dumps(receipt, indent=2) + '\n').encode())
print(json.dumps(receipt))
