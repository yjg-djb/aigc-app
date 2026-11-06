"""Export public, pinned Linux test inputs. Run tests only inside a disposable container, never on the server.

python prepare-tests.py COMMIT VERIFIED_REVIEW31_RUNTIME EMPTY_DESTINATION
The successful image archive must be present at the path pinned in prepare-switch.py.
"""
import argparse,importlib.util,json,tarfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('prepare',HERE/'prepare-switch.py')
P=importlib.util.module_from_spec(spec);spec.loader.exec_module(P)
def export(commit,runtime,destination):
    runtime=Path(runtime);destination=Path(destination)
    manifest=json.loads((runtime/'ai-deployment-manifest.json').read_bytes())
    old=P.read_tree(runtime,['ai-deployment-manifest.json',*manifest['files']])
    _,_,value=P.assemble(commit,old,{})
    public={'.tmp/live-review31/'+n:b for n,b in old.items()}
    for n in P.OWN+['prepare-switch.py','test_switch.py','test_erasure_switch.py','test_packaging.py','run-template.py','observed-image-receipt.json','release-spec.json']:
        public[P.HERE+n]=P.blob(commit,P.HERE+n)
    for n in ('derive-runtime.py','switch.py','retention.py','observed-switch-live.json'):
        path='ops/creation-review31-release-20261104/'+n;public[path]=P.blob(commit,path)
    for path in ('ops/creation-review18-release-20261029/native-auth-config.py','server/storage/postgres/crowdfunding-schema.ts'):
        public[path]=P.blob(commit,path)
    for n in P.LIBRARIES+P.FEED_FILES:public['ops/'+n]=P.blob(P.LIBRARY_COMMIT,'ops/'+n)
    packed=(ROOT/P.IMAGE_ARCHIVE).read_bytes();public[P.IMAGE_ARCHIVE]=packed
    with tarfile.open(ROOT/P.IMAGE_ARCHIVE,'r:gz') as archive:
        public['build-images.py']=archive.extractfile('build-images.py').read()
        public['image-inputs.json']=archive.extractfile('context/inputs.json').read()
    destination.mkdir(parents=True,exist_ok=False)
    for name,raw in public.items():
        path=destination/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
    return dict(files=len(public),runtimeManifestSha256=value['runtimeManifestSha256'],servicesChanged=False)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('commit');p.add_argument('runtime');p.add_argument('destination');a=p.parse_args()
    print(json.dumps(export(a.commit,a.runtime,a.destination)))
