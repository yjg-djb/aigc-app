"""Transport the verified archive to its ordinary release entry point."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
from uuid import UUID
import zipfile

import execution_bundle as bundle


def main():
    if (sys.platform != 'linux' or not sys.flags.isolated or os.getresuid() != (0, 0, 0)
            or os.getresgid() != (0, 0, 0) or socket.gethostname().split('.')[0] != 'ido-staging-app-01'):
        raise SystemExit('FIXED_HOST_REQUIRED')
    if sys.argv[1:] not in (['dispatch'], ['review'], ['status']):
        raise SystemExit('EXPECTED_dispatch_review_or_status')
    os.chdir('/')
    os.umask(0o077)
    with zipfile.ZipFile(sys.argv[0]) as transport:
        info=json.loads(transport.read('artifact.json'))
        payload=transport.read('ido-0149-execution.zip')
        extractor=transport.read('extract-package.py')
    digest=info['manifestSha256']
    if (len(payload)!=info['archiveBytes'] or bundle.sha(payload)!=info['archiveSha256']
            or bundle.sha(extractor)!=info['extractorSha256']):
        raise SystemExit('TRANSPORT_DIGEST')
    root=Path('/srv')/('ido-launch0149-execution-'+digest)
    if not os.path.lexists(root):
        if sys.argv[1]=='status':
            raise SystemExit('PACKAGE_NOT_INSTALLED')
        with tempfile.TemporaryDirectory(dir='/run',prefix='ido-0149-package-') as name:
            directory=Path(name)
            script=directory/'extract-package.py'
            archive=directory/'ido-0149-execution.zip'
            script.write_bytes(extractor)
            archive.write_bytes(payload)
            subprocess.run(['/usr/bin/python3','-IB',str(script),str(archive)],check=True)
    _,files=bundle.verify_bundle(root,digest,linux=True)
    bound=json.loads(files['stopped-predecessor.json'])
    base=Path('/var/lib')
    old=base/('ido-launch0149-execution-'+UUID(bound['operationId']).hex)
    capsule=bundle.read(old/'capsule.json',16384,owner=0)
    if bundle.sha(capsule)!=bound['capsuleSha256']:
        raise SystemExit('PREDECESSOR_CAPSULE_CHANGED')
    predecessor=json.loads(capsule)
    if (predecessor['operationId']!=bound['operationId'] or predecessor['bundleSha256']!=bound['bundleSha256']
            or predecessor['stateDirectory']!=str(old) or bound['stateRevision'] not in (6069,6083)):
        raise SystemExit('PREDECESSOR_CHANGED')
    entry=['/usr/bin/python3','-IB',str(root/'host_execution_entry.py')]
    claim=old/'0149-successor-claim.json'
    if os.path.lexists(claim):
        value=json.loads(bundle.read(claim,16384,owner=0))
        work=base/('ido-launch0149-execution-'+UUID(value['operationId']).hex)
        if value['bundleSha256']!=digest or value['stateDirectory']!=str(work):
            raise SystemExit('PREDECESSOR_CLAIMED_BY_DIFFERENT_OPERATION')
        raw=bundle.read(work/'capsule.json',16384,owner=0)
        config=json.loads(raw)
        if config['operationId']!=value['operationId'] or config['bundleSha256']!=digest:
            raise SystemExit('SUCCESSOR_CAPSULE_CHANGED')
        print('Existing successor',value['operationId'],flush=True)
        subprocess.run(entry+['status',str(work/'capsule.json'),bundle.sha(raw)],check=True)
        return
    if sys.argv[1]=='status':
        raise SystemExit('NO_SUCCESSOR_DISPATCHED')
    subprocess.run(['/usr/bin/certbot','--version'],check=True)
    subprocess.run(entry+['review',digest],check=True)
    if sys.argv[1]=='dispatch':
        subprocess.run(entry+['install',digest,predecessor['actor']],check=True)


if __name__=='__main__':
    main()
