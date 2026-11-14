"""Fixed local cached image availability trial; no image load or container."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile

HERE = Path(__file__).resolve().parent
def module(name):
    spec=importlib.util.spec_from_file_location(name,HERE/(name+'.py'))
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
C=module('capture_local_archive')
T=module('archive_tree')

def write(path,value):
    path.write_text(json.dumps(value,indent=2)+'\n',encoding='utf-8',newline='\n')

def pins():
    return {name:hashlib.sha256((HERE/name).read_bytes()).hexdigest() for name in
            ('archive_inspector.py','archive_tree.py','capture_local_archive.py','run_real_projection.py')}

def main():
    if sys.platform!='win32' or sys.argv[1:]:raise RuntimeError('FIXED_LOCAL_RUNNER_REQUIRED')
    context=json.loads(C.safe_command(['context','inspect','desktop-linux']))
    if len(context)!=1 or context[0].get('Name')!='desktop-linux' or context[0].get('Endpoints',{}).get('docker',{}).get('Host')!='npipe:////./pipe/dockerDesktopLinuxEngine':
        raise RuntimeError('LOCAL_CONTEXT_REQUIRED')
    out=HERE/'real-projection-v2';out.mkdir(exist_ok=False)
    owned=Path(tempfile.mkdtemp(prefix='owned-tree-',dir=out))
    acl=C.private_windows_directory(owned)
    initial=pins();binding=C.binding()
    write(owned/'binding.json',binding)
    archive=owned/'image.tar'
    with archive.open('xb') as stream:
        saved=C.capture([C.DOCKER,'--context','desktop-linux','image','save',C.IMAGE],stream,1024**3,600)
    write(out/'save-process.json',saved)
    if saved['code']!='LOCAL_SAVE_COMPLETE':raise RuntimeError(saved['code'])
    index=owned/'index';index.mkdir(mode=0o700)
    with archive.open('rb') as stream:
        projection=T.project_archive(stream,binding,index)
    write(out/'projection.json',projection)
    report=dict(status=projection['status'],scope='local-24-layer-cached-image-not-host',sourcePins=initial,
                sourcePinsStable=initial==pins(),imageBindingStable=binding==C.binding(),
                privateScratchAclVerified=acl['restricted'],scratchRetained=True,
                scratchPurpose='reuse-owned-immutable-archive-for-independent-probe-and-final-source-validation',
                archiveBytes=saved['bytesWritten'],archiveSha256=saved['sha256'],
                code=projection.get('code'),completedLayers=projection.get('completedLayers'),
                finalPaths=projection.get('finalPaths'),treeSha256=projection.get('treeSha256'),
                hostArchiveVerified=False,filesExtracted=0,imageLoaded=False,containersCreated=0,serverChanged=False)
    write(out/'evidence.json',report)
    print(json.dumps(report))
    return 0 if report['sourcePinsStable'] and report['imageBindingStable'] else 1

if __name__=='__main__':sys.exit(main())
