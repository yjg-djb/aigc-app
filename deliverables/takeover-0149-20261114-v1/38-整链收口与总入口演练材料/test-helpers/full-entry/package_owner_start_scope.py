import ast,hashlib,json,pathlib,sys,shutil
P=pathlib.Path(__file__).resolve().parent;O=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion/ops/launch-release-20261112')
source=P/'candidate-resource-scope-v1/bundle';stage=P/'candidate-owner-start-scope-v1-stage';assert not stage.exists();shutil.copytree(source,stage)
names=('owner_unit_start.py','production_owner_start.py','maintenance_owner_channel.py')
for name in names:shutil.copyfile(O/name,stage/name)
for folder in (O,stage):
 p=folder/'host_release_prepare.py';raw=p.read_text(encoding='utf8');tree=ast.parse(raw)
 node=next(n for n in tree.body if isinstance(n,ast.Assign) and n.targets[0].id=='CODE_PINS');pins=ast.literal_eval(node.value)
 for name in names:
  new=hashlib.sha256((O/name).read_bytes()).hexdigest();assert raw.count(pins[name])==1;raw=raw.replace(pins[name],new)
 p.write_text(raw,encoding='utf8',newline='\n')
sys.path.insert(0,str(O));import build_execution_bundle as B
result=B.build(stage,P/'candidate-owner-start-scope-v1');print(json.dumps(result))
