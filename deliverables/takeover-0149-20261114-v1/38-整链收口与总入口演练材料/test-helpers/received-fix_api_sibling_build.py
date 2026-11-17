import ast,hashlib,json,re,subprocess
from pathlib import Path
P=Path(__file__).resolve().parent;R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=R).decode().strip()
checkpoint=json.loads((P/'replica-checkpoint.json').read_text())
assert head=='e097a0c1972242891de91ec98e3482ce7fa2bec9'
(P/'before-api-build-fix-status.bin').write_bytes(subprocess.check_output(['git','status','--porcelain=v1','-z','--untracked-files=all'],cwd=R))
def edit(name,before,after):
 p=O/name;raw=p.read_bytes();assert raw.count(before)==1,name;p.write_bytes(raw.replace(before,after))
edit('api_image_context.py',b"USER 1000:1000\\nRUN node /app/verify-unified-image.mjs {sha(manifest)}\\n'",b"USER 1000:1000\\n'")
edit('api_image_context.py',b" result['Dockerfile']=(",b" # Keep the immutable image delta to one COPY layer. The builder runs the\n # same source/bootstrap verifier in a read-only, network-isolated container\n # before recording success; RUN may add mount-point directory layers.\n result['Dockerfile']=(")
edit('test_api_image.py',b"  self.assertEqual([x for x in lines if x.startswith('RUN ')],['RUN node /app/verify-unified-image.mjs '+self.compiled['manifestSha256']])",b"  self.assertEqual([x for x in lines if x.startswith('RUN ')],[])")
edit('test_api_image.py',b"  self.assertGreaterEqual(self.f.auth_calls,5);self.assertTrue((self.job/'ledger.json').is_file())",b"  self.assertGreaterEqual(self.f.auth_calls,5);self.assertTrue((self.job/'ledger.json').is_file())\n  probes=[c for c in self.f.calls if c[0]=='run']\n  self.assertEqual([c[-2:] for c in probes], [['/app/verify-unified-image.mjs','e'*64], [NEW,'/app/launch-ledger.mjs']])\n  for call in probes:\n   self.assertIn('--read-only',call);self.assertIn('--network=none',call)\n   self.assertIn('--cap-drop=ALL',call)\n  self.assertLess(next(i for i,c in enumerate(self.f.calls) if c[0]=='build'),next(i for i,c in enumerate(self.f.calls) if c[0]=='run'))")
def repin(name,changed):
 p=O/name;raw=p.read_text(encoding='utf8');tree=ast.parse(raw)
 n=next(n for n in tree.body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='CODE_PINS' for t in n.targets))
 pins=ast.literal_eval(n.value)
 for file in changed:assert file in pins;pins[file]=hashlib.sha256((O/file).read_bytes()).hexdigest()
 raw=re.sub(r'^CODE_PINS = .*$',lambda m:'CODE_PINS = '+repr(pins),raw,flags=re.M)
 p.write_text(raw,encoding='utf8',newline='\n')
repin('host_api_image.py',['api_image_context.py'])
repin('host_release_prepare.py',['api_image_context.py','host_api_image.py'])
print(json.dumps({'status':'api-sibling-copy-layer-fix-written','verificationRemoved':False,'postBuildRequiredProbes':2,'layerCountCheckWeakened':False}))
