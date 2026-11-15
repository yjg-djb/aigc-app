"""Freeze committed Agent sources and existing probes; no Docker operations."""
import ast,base64,gzip,hashlib,importlib.util,json
from pathlib import Path
REPO=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
COMMIT='5b8f22741c25ff07b4ed0a75aa5667d47695ba01'
def sha(raw):return hashlib.sha256(raw).hexdigest()
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':')).encode()+b'\n'
def main():
 here=Path(__file__).resolve().parent;ops=REPO/'ops/launch-release-20261112';out=here/'agent-image-inputs';out.mkdir()
 source=(ops/'prepare-images.py').read_bytes();spec=importlib.util.spec_from_file_location('committed_blobs',ops/'prepare-images.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
 blobs=m.blobs(COMMIT,['ido-ai-engine/backend/app','ido-ai-engine/backend/pyproject.toml'])
 assert sha(blobs['ido-ai-engine/backend/pyproject.toml'])==m.AGENT_BASE_DEPENDENCY_PINS['pyproject.toml']
 verifier=[n.value.value for n in ast.walk(ast.parse(source)) if isinstance(n,ast.Assign) and isinstance(n.value,ast.Constant) and isinstance(n.value.value,bytes) and any(isinstance(t,ast.Subscript) and isinstance(t.slice,ast.Constant) and t.slice.value=='payload/verify-launch-agent.py' for t in n.targets)]
 assert len(verifier)==1
 files={'app/'+n.removeprefix('ido-ai-engine/backend/app/'):b for n,b in blobs.items() if n.startswith('ido-ai-engine/backend/app/')}
 files['verify-launch-agent.py']=verifier[0]
 raw=gzip.compress(canonical(dict(format='ido-launch0149-agent-inputs-v1',sourceCommit=COMMIT,files={n:base64.b85encode(b).decode() for n,b in sorted(files.items())})),mtime=0)
 (out/'candidate.json.gz').write_bytes(raw)
 pins=dict(SOURCE_COMMIT=COMMIT,BUNDLE_SHA=sha(raw),BUNDLE_BYTES=len(raw),DEPENDENCY_PINS=m.AGENT_BASE_DEPENDENCY_PINS)
 (here/'agent_image_pins.py').write_text('"""Fixed committed inputs for 0149 Agent image assembly."""\n'+''.join(k+' = '+repr(v)+'\n' for k,v in pins.items()),encoding='utf8',newline='\n')
 proof=dict(sourceCommit=COMMIT,files=len(files),sourceBundleSha256=sha(raw),sourceBundleBytes=len(raw),prepareImagesSha256=sha(source),verifierSha256=sha(verifier[0]),dependenciesUnchanged=True,worktreeSourceUsed=False)
 (out/'provenance.json').write_bytes(canonical(proof))
 for name in ('archive_inspector.py','archive_tree.py','flatten_image.py','capture_local_archive.py','image_command.py','api_image_build.py','host-baseline.py','host_api_image.py','tree_runtime_probe.py','dependency_probe.py','capability_probe.py'):
  (here/name).write_bytes((ops/name).read_bytes())
 print(json.dumps(proof))
if __name__=='__main__':main()
