import ast,hashlib,importlib.util,json,os,types,uuid,zipfile
from pathlib import Path
P=Path(__file__).resolve().parent
def load(name):
 s=importlib.util.spec_from_file_location(name,P/(name+'.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
tree=ast.parse((P/'export_rehearsal_inputs.py').read_bytes())
functions=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in ('need','sha','canonical','source_archive')]
assert len(functions)==4
E=types.ModuleType('pure_export_archive');E.__dict__.update(hashlib=hashlib,json=json,os=os,zipfile=zipfile,Path=Path)
exec(compile(ast.Module(body=functions,type_ignores=[]),'trusted-export-archive','exec'),E.__dict__)
V=load('verify_rehearsal_inputs')
root=P/('receive-check-'+uuid.uuid4().hex);root.mkdir()
raw=b'print("only synthetic source")\n';path='/srv/fixture/main.py'
manifest=E.source_archive(root/'source.zip',{path:raw},{path:dict(mode='0444',uid=0,gid=0)},dict(syntheticFixture=True))
assert V.verify_sources(root/'source.zip')==manifest
refused=[]
for case in ('corrupted-source','extra-member','duplicate-member','parent-traversal'):
 target=root/(case+'.zip')
 with zipfile.ZipFile(target,'w') as z:
  m=json.loads(json.dumps(manifest))
  member='files/'+path[1:]
  if case=='parent-traversal':m['files']['/srv/../main.py']=m['files'].pop(path);member='files/srv/../main.py'
  z.writestr('manifest.json',json.dumps(m));z.writestr(member,raw+b'changed' if case=='corrupted-source' else raw)
  if case=='extra-member':z.writestr('unlisted.txt','extra')
  if case=='duplicate-member':z.writestr(member,raw)
 try:V.verify_sources(target)
 except ValueError as error:refused.append(dict(case=case,code=str(error)))
 else:raise AssertionError(case)
result=dict(status='passed',sourceArchiveRoundtrip=True,refused=refused,receivedHostMaterialsChecked=False,extractedFiles=0)
(P/'received-source-check.json').write_text(json.dumps(result),encoding='utf8');print(json.dumps(result))
