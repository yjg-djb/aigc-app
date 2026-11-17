import ast,hashlib,json,pathlib,sys,shutil,subprocess
P=pathlib.Path(__file__).resolve().parent;R=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion');O=R/'ops/launch-release-20261112'
source=P/'candidate-resource-batch-v1/bundle';stage=P/'candidate-owner-identity-v1-stage';assert not stage.exists();shutil.copytree(source,stage)
name='production_owner_start.py';shutil.copyfile(O/name,stage/name)
for folder in (O,stage):
 p=folder/'host_release_prepare.py';s=p.read_text(encoding='utf8');node=next(n for n in ast.parse(s).body if isinstance(n,ast.Assign) and n.targets[0].id=='CODE_PINS');pins=ast.literal_eval(node.value)
 new=hashlib.sha256((O/name).read_bytes()).hexdigest();assert s.count(pins[name])==1;s=s.replace(pins[name],new);p.write_text(s,encoding='utf8',newline='\n')
sys.path.insert(0,str(O));import build_execution_bundle as B
print(json.dumps(B.build(stage,P/'candidate-owner-identity-v1')),flush=True)
names=('production_owner_start.py','host_release_prepare.py','test_owner_context_identity.py','test_startup_channel_validation.py')
paths=['ops/launch-release-20261112/'+n for n in names]
def git(*args):return subprocess.run(['git',*args],cwd=R,capture_output=True,check=True).stdout
assert not git('diff','--cached','--name-only');git('diff','--check','--',*paths);git('add','--',*paths)
assert set(git('diff','--cached','--name-only','-z').decode().strip('\0').split('\0'))==set(paths)
git('diff','--cached','--check');git('commit','-m','fix(0149): preserve context runtime identity across guardian handoff','-m','Whole-entry N reached confirmed database readiness, then rejected the owner runtime instance. Bind the factory to the exact context runtime while requiring prefix path and digests to match. Preserve guardian identity checks. Old code reproduced the failure; 395 related Linux tests passed. Whole-entry acceptance remains pending.')
result=dict(commit=git('rev-parse','HEAD').decode().strip(),files=paths,status='committed');(P/'owner-identity-commit.json').write_text(json.dumps(result));print(json.dumps(result),flush=True)
authority=json.loads((P/'full-entry-public-bound-v24/public-rebinding.json').read_bytes())['authority']
subprocess.run([sys.executable,'-X','utf8','-B',str(P/'rebind_public_fixture.py'),'--authority',authority,'--destination',str(P/'full-entry-public-bound-v25'),'--local-services','--inline-transport','--candidate',str(P/'candidate-owner-identity-v1/bundle')],check=True)
