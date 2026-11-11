"""Record the offline cross-component check bound to this exact started runtime."""
import importlib.util,json,os,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('startup',ROOT/'ops/creation-display-release-20261111/rehearse-startup.py');h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
node=os.environ.get('REHEARSAL_NODE','C:/Users/pp/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node.exe')
result=subprocess.run([node,'scripts/check-release-consistency.mjs',str(h.R)],cwd=ROOT,capture_output=True,text=True)
print(result.stdout);print(result.stderr);assert result.returncode==0
proof=dict(status='release-consistency-passed',exitCode=result.returncode,output=result.stdout,serverChanged=False,
 consistencyCheckerSha256=h.M.sha((ROOT/'scripts/check-release-consistency.mjs').read_bytes()),**h.artifact_binding(__file__))
(h.W/'release-consistency-proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8')
