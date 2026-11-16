import ast, hashlib, json, subprocess, types
from pathlib import Path, PurePosixPath
S=Path(__file__).resolve().parent
R=Path('C:/Users/pp/Documents/Codex/ido-account-deletion')
HEAD=json.loads((S/'baseline.json').read_text())['head']
ID='34bcd68236c945dcaa6c181b1d505867'
PRIVATE='/var/lib/ido-ai-deployment-'+ID
receipt=json.loads((S/'18a-用户回传.json').read_text())
observed=dict(receipt['units'],**receipt['additionalUnits'])
def sha(raw):return hashlib.sha256(raw).hexdigest()
paths=subprocess.check_output(['git','-C',str(R),'ls-tree','-r','--name-only',HEAD,'ops']).decode().splitlines()
needed=sorted({p for p in paths if p.endswith('/retention.py')}|{p.rsplit('/',1)[0]+'/switch.py' for p in paths if p.endswith('/retention.py')})
out=subprocess.check_output(['git','-C',str(R),'cat-file','--batch'],input=('\n'.join(HEAD+':'+p for p in needed)+'\n').encode())
cache={};pos=0
for p in needed:
 end=out.index(b'\n',pos);header=out[pos:end].split();assert header[1]==b'blob',(p,header)
 size=int(header[2]);cache[p]=out[end+1:end+1+size];pos=end+size+2
def blob(path):return cache[path]
matches={};unmatched=[];inputs={};rendered={}
for path in paths:
 if not path.endswith('/retention.py'):continue
 raw=blob(path);tree=ast.parse(raw);scope={'Path':PurePosixPath}
 for node in tree.body:
  if isinstance(node,(ast.Assign,ast.FunctionDef)):
   exec(compile(ast.Module(body=[node],type_ignores=[]),path,'exec'),scope)
  else:assert isinstance(node,(ast.Import,ast.ImportFrom,ast.Expr)),type(node)
 switch=path.rsplit('/',1)[0]+'/switch.py';swraw=blob(switch)
 folder=next(ast.literal_eval(n.value) for n in ast.parse(swraw).body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='FOLDER' for t in n.targets))
 if path=='ops/unified-release-20261107/retention.py':folder='creation-display-switch-20261111-v1'
 host=types.SimpleNamespace(folder=PurePosixPath(PRIVATE)/folder,C=types.SimpleNamespace(PRIVATE=PurePosixPath(PRIVATE)))
 assets=scope['own' if 'own' in scope else 'assets'](host)
 inputs[path]=sha(raw);inputs[switch]=sha(swraw)
 for p,(data,mode) in assets.items():
  if str(p).endswith(('.service','.timer')):
   name=p.name;entry=observed.get(name)
   if not entry:unmatched.append({'name':name,'reason':'not-observed','generator':path});continue
   f=entry['unitFiles'].get(str(p),{})
   ok=f.get('sha256')==sha(data) and f.get('bytes')==len(data)
   matches[name]={'matches':ok,'generator':path,'switch':switch,'folder':folder,'sha256':sha(data),'bytes':len(data),'observedSha256':f.get('sha256'),'unit':str(p)}
   rendered[name]=data.decode()
   if not ok:unmatched.append(matches[name])
missing=sorted(set(n for n in observed if '-retention-' in n)-set(matches))
old='ef14b6194e5f1b2f2aea5559b18ad55c31a8f465'
oldpath='ops/mainline-release-20261014/retention.py'
oldraw=subprocess.check_output(['git','-C',str(R),'show',old+':'+oldpath])
oldsw=subprocess.check_output(['git','-C',str(R),'show',old+':ops/mainline-release-20261014/switch.py'])
scope={'Path':PurePosixPath}
for node in ast.parse(oldraw).body:
 if isinstance(node,(ast.Assign,ast.FunctionDef)):exec(compile(ast.Module(body=[node],type_ignores=[]),oldpath,'exec'),scope)
folder=next(ast.literal_eval(n.value) for n in ast.parse(oldsw).body if isinstance(n,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='FOLDER' for t in n.targets))
host=types.SimpleNamespace(folder=PurePosixPath(PRIVATE)/folder,C=types.SimpleNamespace(PRIVATE=PurePosixPath(PRIVATE)))
for p,(data,mode) in scope['own'](host).items():
 if str(p).endswith(('.service','.timer')):
  f=observed[p.name]['unitFiles'][str(p)];ok=f['sha256']==sha(data) and f['bytes']==len(data)
  matches[p.name]={'matches':ok,'generator':oldpath,'sourceCommit':old,'folder':folder,'sha256':sha(data),'bytes':len(data),'observedSha256':f['sha256'],'unit':str(p)}
  rendered[p.name]=data.decode()
  if not ok:unmatched.append(matches[p.name])
inputs[old+':'+oldpath]=sha(oldraw);inputs[old+':ops/mainline-release-20261014/switch.py']=sha(oldsw)
cache[old+':'+oldpath]=oldraw;cache[old+':ops/mainline-release-20261014/switch.py']=oldsw
missing=sorted(set(n for n in observed if '-retention-' in n)-set(matches))
result={'sourceCommit':HEAD,'receiptSha256':sha((S/'18a-用户回传.json').read_bytes()),'sourcePins':inputs,'matches':matches,'missing':missing,'unmatched':unmatched}
(S/'retention-match-draft.json').write_bytes((json.dumps(result,ensure_ascii=False,indent=2)+'\n').encode())
(S/'retention-rendered.json').write_bytes((json.dumps(rendered,indent=2)+'\n').encode())
(S/'generator-source-cache.json').write_bytes((json.dumps({p:b.decode() for p,b in cache.items()},indent=2)+'\n').encode())
print(json.dumps({'matched':sum(x['matches'] for x in matches.values()),'missing':missing,'unmatched':unmatched}))
