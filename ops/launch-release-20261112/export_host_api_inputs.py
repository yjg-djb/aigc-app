"""Freeze only committed 0149 API inputs; no Docker or server operations."""
import argparse,ast,base64,gzip,hashlib,importlib.util,json
from pathlib import Path
from types import SimpleNamespace

COMMIT='5b8f22741c25ff07b4ed0a75aa5667d47695ba01'
BEFORE='3b34e5c7dfa5665bcf90ba42358bad9dc510f546'
TOOLS=[f'ops/launch-readiness-20261111/{name}.ts' for name in ('migration0149','migration0149-cli','daily30','daily30-cli')]
DEPS=['package.json','pnpm-lock.yaml','ido-ai-engine/backend/pyproject.toml']
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()+b'\n'
def load(path,name):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
def main():
 p=argparse.ArgumentParser();p.add_argument('--repository',type=Path,required=True);p.add_argument('--out',type=Path,required=True);a=p.parse_args()
 ops=a.repository/'ops/launch-release-20261112';a.out.mkdir(exist_ok=False)
 b=load(ops/'host-baseline.py','original_baseline');m=load(ops/'prepare-images.py','committed_blobs')
 with gzip.open(a.repository/'deliverables/creation-display-release-20261111-v2/sealed-entry-v2.py.gz','rb') as f:raw=f.read(b.ENTRY_BYTES+1)
 assert len(raw)==b.ENTRY_BYTES and sha(raw)==b.ENTRY_SHA
 values={n.targets[0].id:ast.literal_eval(n.value) for n in ast.parse(raw).body if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name) and n.targets[0].id in ('BUNDLE','BUNDLE_SHA')}
 assets=b.bundle(SimpleNamespace(**values));context={n.removeprefix('context/'):v for n,v in assets.items() if n.startswith('context/')}
 before=json.loads(context['payload/unified-release-source.json']);assert before['sourceCommit']==BEFORE
 scripts=[n for n in before['extraFiles'] if n.startswith('scripts/')]
 files=m.blobs(COMMIT,['server','shared',*scripts,*TOOLS,*DEPS]);old=m.blobs(BEFORE,DEPS)
 assert set(old)==set(DEPS) and all(files[n]==old[n] for n in DEPS)
 def encoded(values):return {n:base64.b85encode(v).decode() for n,v in sorted(values.items())}
 bundle=gzip.compress(canonical(dict(format='ido-launch0149-api-inputs-v1',sourceCommit=COMMIT,files=encoded(files))),mtime=0)
 (a.out/'api-candidate.json.gz').write_bytes(bundle)
 (a.out/'original-context.fixture.json.gz').write_bytes(gzip.compress(canonical(encoded(context)),mtime=0))
 pins=dict(SOURCE_COMMIT=COMMIT,BEFORE_COMMIT=BEFORE,BEFORE_MANIFEST=b.SOURCE_SHA,
  CANDIDATE_BUNDLE_SHA=sha(bundle),CANDIDATE_BUNDLE_BYTES=len(bundle),
  ORIGINAL_CONTEXT_SHA=sha(canonical({n:dict(bytes=len(v),sha256=sha(v)) for n,v in context.items()})),
  DEPENDENCY_PINS={n:sha(v) for n,v in old.items()},OPERATION_PATHS=TOOLS,BASELINE_MODULE_SHA=sha((ops/'host-baseline.py').read_bytes()))
 (a.out/'api_image_pins.py').write_text('"""Fixed release inputs exported from committed blobs and the original publisher."""\n'+''.join(k+' = '+repr(v)+'\n' for k,v in pins.items()),encoding='utf8',newline='\n')
 proof=dict(format='ido-launch0149-api-input-export-v1',sourceCommit=COMMIT,beforeCommit=BEFORE,files=len(files),
  bundle=dict(bytes=len(bundle),sha256=sha(bundle)),originalPublisherSha256=b.ENTRY_SHA,originalContextFiles=len(context),
  dependenciesUnchanged=True,exporterSha256=sha(Path(__file__).read_bytes()),gitReaderSha256=sha((ops/'prepare-images.py').read_bytes()),
  regularGitBlobsOnly=True,worktreeSourcesUsed=False,dockerCommands=0,serverActions=0)
 (a.out/'source-provenance.json').write_bytes(canonical(proof));print(json.dumps(proof))
if __name__=='__main__':main()
