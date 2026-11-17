import ast,hashlib,json,pathlib,sys,shutil,subprocess
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
source=P/'candidate-run-request-v2/bundle';stage=P/'candidate-proof-scope-v1-stage';assert not stage.exists();shutil.copytree(source,stage)
names=('production_owner_start.py','maintenance_owner_channel.py','production_release_context.py','full_host_controls.py','core_control_sources.py','retention_control_sources.py')
for n in names:shutil.copyfile(O/n,stage/n)
for folder in (O,stage):
 p=folder/'host_release_prepare.py';s=p.read_text(encoding='utf8');node=next(n for n in ast.parse(s).body if isinstance(n,ast.Assign) and n.targets[0].id=='CODE_PINS');pins=ast.literal_eval(node.value)
 for name in names:
  new=hashlib.sha256((O/name).read_bytes()).hexdigest();assert s.count(pins[name])==1;s=s.replace(pins[name],new)
 p.write_text(s,encoding='utf8',newline='\n')
sys.path.insert(0,str(O));import build_execution_bundle as B
print(json.dumps(B.build(stage,P/'candidate-proof-scope-v1')),flush=True)
paths=['ops/launch-release-20261112/'+n for n in (*names,'host_release_prepare.py','test_full_proof_scope.py','test_startup_channel_validation.py','test_run_request_scope.py')]
def git(*args):return subprocess.run(['git',*args],cwd=R,capture_output=True,check=True).stdout
assert not git('diff','--cached','--name-only');git('diff','--check','--',*paths);git('add','--',*paths)
assert set(git('diff','--cached','--name-only','-z').decode().strip('\0').split('\0'))==set(paths)
git('diff','--cached','--check');git('commit','-m','fix(0149): scope repeated host proof reads to one run request','-m','Whole-entry L acknowledged run requests but exceeded the 180-second DB startup budget. Keep live unit/cgroup/peer/journal/expiry checks and all dispatch boundaries; bracket source/inventory/signer observations once per pure run request, with no cache beyond it. File reader and timeout values remain unchanged. 313 relevant Linux tests passed including tamper, inventory/signer drift, binding and write-action rejection. Actual whole-entry revalidation required.')
result=dict(commit=git('rev-parse','HEAD').decode().strip(),files=paths,status='committed');(P/'proof-scope-commit.json').write_text(json.dumps(result));print(json.dumps(result),flush=True)
authority=json.loads((P/'full-entry-public-bound-v22/public-rebinding.json').read_bytes())['authority']
subprocess.run([sys.executable,'-X','utf8','-B',str(P/'rebind_public_fixture.py'),'--authority',authority,'--destination',str(P/'full-entry-public-bound-v23'),'--local-services','--inline-transport','--candidate',str(P/'candidate-proof-scope-v1/bundle')],check=True)
