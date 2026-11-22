"""Create an operator upload for a supported, sealed stopped predecessor."""
import argparse
import json
from pathlib import Path

import build_execution_bundle as builder
import execution_bundle as bundle
import stopped_predecessor as stopped


def build(package, output):
    package = package.resolve(strict=True)
    output = output.resolve(strict=True)
    info_raw=(package/'artifact.json').read_bytes()
    info=json.loads(info_raw)
    manifest, files=bundle.verify_bundle(package/'bundle',info['manifestSha256'])
    binding=stopped.binding(files[stopped.BINDING])
    revision=binding['stateRevision']
    bundle.require(revision in (6069,6083),'FIELD_PREDECESSOR_REVISION')
    archive=(package/'ido-0149-execution.zip').read_bytes()
    extractor=(package/'extract-package.py').read_bytes()
    bundle.require(len(archive)==info['archiveBytes'] and bundle.sha(archive)==info['archiveSha256'],
                   'FIELD_ARCHIVE')
    bundle.require(bundle.unpack(archive)==dict(files,**{'manifest.json':bundle.canonical(manifest)}),
                   'FIELD_MEMBERS')
    bundle.require(extractor==builder.extractor(info['archiveSha256'],info['manifestSha256'])
                   and bundle.sha(extractor)==info['extractorSha256'],'FIELD_EXTRACTOR')
    launcher=Path(__file__).with_name('field_transport_main.py').read_bytes()
    compile(launcher,'__main__.py','exec')
    raw=bundle.archive({'__main__.py':launcher,'artifact.json':info_raw,'execution_bundle.py':files['execution_bundle.py'],
                        'extract-package.py':extractor,'ido-0149-execution.zip':archive})
    digest=bundle.sha(raw)
    path=output/(f'ido-0149-from-{revision}-'+digest[:8]+'.zip')
    if not path.exists():
        with path.open('xb') as handle:
            handle.write(raw)
    bundle.require(path.read_bytes()==raw,'FIELD_OUTPUT')
    return dict(file=path.name,bytes=len(raw),sha256=digest,manifest=info['manifestSha256'])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    print(json.dumps(build(args.package,args.output),sort_keys=True))
