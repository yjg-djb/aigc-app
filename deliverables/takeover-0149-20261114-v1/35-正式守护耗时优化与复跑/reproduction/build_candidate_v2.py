import ast,json,subprocess,sys
from pathlib import Path
P=Path(__file__).resolve().parent;O=Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
C=P.parent/'0149-bounded-inspection-20261117-v1/candidate/bundle';sys.path.insert(0,str(C));import execution_bundle as E
prior='965f075e834d05341e21a5450023bae182ffe9419b7382bc5bc3e5f7b32b3ceb';_,files=E.verify_bundle(C,prior)
assert json.loads((P/'unit.stdout').read_text().splitlines()[0])==dict(status='passed',tests=118,errors=0,failures=0)
S=P/'candidate-inputs-v2';S.mkdir()
for n,b in files.items():
 f=S/n;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(b)
new=(P/'sources/staged-owner.py').read_bytes();(S/'staged-owner.py').write_bytes(new)
f=S/'host_release_prepare.py';raw=f.read_bytes();old=E.sha(files['staged-owner.py']).encode();assert raw.count(old)==1
raw=raw.replace(old,E.sha(new).encode());f.write_bytes(raw);(P/'sources/host_release_prepare.py').write_bytes(raw)
subprocess.run([sys.executable,'-X','utf8','-B',str(O/'build_execution_bundle.py'),'--ops',str(S),'--output',str(P/'candidate-v2')],check=True)
artifact=json.loads((P/'candidate-v2/artifact.json').read_bytes());_,after=E.verify_bundle(P/'candidate-v2/bundle',artifact['manifestSha256'])
diff=[n for n in files if files[n]!=after[n]];assert sorted(diff)==['host_release_prepare.py','staged-owner.py'] and len(after)==80
proof=dict(originalManifest=prior,newManifest=artifact['manifestSha256'],changed=sorted(diff),unchanged=78,deadlineChanged=False,sourceOfTruth='files-and-hashes-not-passing-full-chain')
(P/'candidate-verification-v2.json').write_bytes(E.canonical(proof));print(json.dumps(proof))
