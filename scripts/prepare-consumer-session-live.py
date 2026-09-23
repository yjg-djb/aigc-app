"""Prepare public maintenance source only. No upload, deployment or mobile package build."""
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile

ROOT=Path(__file__).resolve().parents[1]
NAMES=['consumer-session-live-entry.py','consumer-session-live-binding.py','consumer-session-live-host.py',
 'consumer-session-live-audit.py','consumer-session-bootstrap.sh','consumer-session-live-command.mjs',
 'consumer-session-admin.mjs','consumer-session-policy-client.mjs','consumer-session-policy-guard.mjs',
 'consumer-session-transport.mjs','consumer-session-baseline.mjs','consumer-session-policy-20260919.json',
 'identity-private-resources.py','identity-database-audit.py','identity-backup-cipher.mjs',
 'identity-postgres-start.sh','keycloak-private-server-start.sh']


def main():
    files={}
    for name in NAMES:
        key='ops/mobile-candidate/'+name
        files[key]=(ROOT/key).read_bytes().replace(b'\r\n',b'\n')
    source=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip()
    descriptor=dict(format='ido-consumer-session-policy-live-v1',sourceCommit=source,
        files={k:dict(bytes=len(v),sha256=hashlib.sha256(v).hexdigest()) for k,v in files.items()})
    raw=json.dumps(descriptor,sort_keys=True,separators=(',',':')).encode()+b'\n'
    files['delivery.json']=raw
    output=ROOT/'.tmp/consumer-session-policy-20260923-v1.tar.gz'
    with tarfile.open(output,'w:gz') as archive:
        for name,data in sorted(files.items()):
            entry=tarfile.TarInfo(name);entry.size=len(data);entry.mode=0o444
            archive.addfile(entry,io.BytesIO(data))
    print(json.dumps(dict(path=str(output),bytes=output.stat().st_size,
        sha256=hashlib.sha256(output.read_bytes()).hexdigest(),deliverySha256=hashlib.sha256(raw).hexdigest(),
        entrySha256=descriptor['files']['ops/mobile-candidate/consumer-session-live-entry.py']['sha256'],sourceCommit=source)))


if __name__=='__main__':main()
