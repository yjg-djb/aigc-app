"""Offline test-only rebinding of public constants and their content digests.

No source execution, no credentials, no host changes. Preserve source spelling
outside string/numeric literals. Refuse non-convergent content-addressed graphs.
"""
import ast,base64,gzip,hashlib,io,json,pathlib,re,tokenize,zipfile

AUTHORITY='646b6fb32a51d63df74680d74cdf82c2639895190d230b14da28f5e008d4e946'
SHA=re.compile(r'(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])')
def sha(raw):return hashlib.sha256(raw).hexdigest()

class Graph:
 def __init__(self,replacements,public_pins=None,local_transport=False,inline_transport=None):
  self.replacements=dict(replacements);self.digests={k:v['sha256'] for k,v in (public_pins or {}).items()};self.sizes={k:v['bytes'] for k,v in (public_pins or {}).items()};self.nodes={};self.memo={};self.changes=0;self.local_transport=local_transport;self.template_nodes=set()
  self.derived={k:base64.b64decode(v['contentBase64'],validate=True) for k,v in (public_pins or {}).items() if 'contentBase64' in v}
  assert all(sha(raw)==self.digests[k] and len(raw)==self.sizes[k] for k,raw in self.derived.items())
  self.inline_transport=inline_transport
 def textlike(self,raw):
  if not raw or len(raw)>8_000_000:return False
  try:s=raw.decode('utf8')
  except UnicodeError:return False
  if '\0' in s:return False
  return s.lstrip().startswith(('{','[','"""',"'''",'import ','from ','#!/','//','/*')) or '\ndef ' in s or '\nimport ' in s
 def encoded(self,value):
  if len(value)<100 or len(value)>7_000_000:return None
  for name,decode in (('b85',base64.b85decode),('b64',lambda x:base64.b64decode(x,validate=True))):
   try:raw=decode(value)
   except (ValueError,TypeError):continue
   if raw.startswith(b'\x1f\x8b'):
    try:
     with gzip.GzipFile(fileobj=io.BytesIO(raw)) as f:decoded=f.read(8_000_001)
    except (OSError,EOFError):continue
    if self.textlike(decoded):return name,True,decoded
   elif self.textlike(raw):return name,False,raw
  return None
 def transform_string(self,value,depth):
  encoded=self.encoded(value)
  if encoded:
   kind,compressed,old=encoded;new=self.visit(old,depth+1)
   if new==old:return value
   if compressed:new=gzip.compress(new,mtime=0)
   return (base64.b85encode(new) if kind=='b85' else base64.b64encode(new)).decode('ascii')
  out=value
  for before,after in self.replacements.items():out=out.replace(before,after)
  return SHA.sub(lambda m:self.digests.get(m[0],m[0]),out)
 def visit(self,raw,depth=0):
  assert depth<45,'ENCODED_DEPTH'
  key=sha(raw)
  if key in self.derived:return self.derived[key]
  if key in self.memo:return self.memo[key]
  assert len(self.nodes)<5000,'NODE_LIMIT'
  self.nodes[key]=raw
  try:text=raw.decode('utf8')
  except UnicodeError:self.memo[key]=raw;return raw
  if self.inline_transport and text.startswith('/** Designer-only extension; original layout and startup entry remain unchanged. */'):
   text=self.inline_transport+text
  data_template=False
  if self.local_transport:
   try:value=json.loads(text)
   except ValueError:value=None
   if type(value) is dict and type(value.get('compose')) is dict and 'api' in value['compose'].get('services',{}) and 'launchers' in value:
    data_template=True;self.template_nodes.add(key)
    api=value['compose']['services']['api']
    api.setdefault('environment',{}).update(NODE_EXTRA_CA_CERTS='/local-ca.pem',NODE_OPTIONS='--require=/local-fixture-dns.cjs')
    for name,target in (('ca.pem','/local-ca.pem'),('fixture-dns.cjs','/local-fixture-dns.cjs')):
     row=dict(type='bind',source='/opt/full-entry-fixture/public/'+name,target=target,read_only=True,bind={'create_host_path':False})
     assert not any(m.get('target')==target for m in api['volumes'])
     api['volumes'].append(row)
    text=json.dumps(value,sort_keys=True,separators=(',',':'))
  lines=text.splitlines(keepends=True);offset=[0]
  for line in lines:offset.append(offset[-1]+len(line))
  edits=[]
  # tokenize works for both Python and JSON strings and preserves all whitespace.
  try:tokens=list(tokenize.generate_tokens(io.StringIO(text).readline))
  except (tokenize.TokenError,IndentationError):tokens=[]
  for t in tokens:
   if t.type!=tokenize.STRING:continue
   try:value=ast.literal_eval(t.string)
   except (ValueError,SyntaxError):continue
   if not isinstance(value,str):continue
   new=self.transform_string(value,depth)
   if new==value:continue
   start=offset[t.start[0]-1]+t.start[1];end=offset[t.end[0]-1]+t.end[1]
   if t.string.startswith('"') and t.string.endswith('"') and not t.string.startswith('"""'):
    replacement=json.dumps(new,ensure_ascii=False)
   else:replacement=repr(new)
   edits.append((start,end,replacement))
  # Exact literal metadata follows the content digest it describes.
  try:tree=ast.parse(text)
  except SyntaxError:tree=None
  if tree:
   linebytes=[line.encode('utf8') for line in lines]
   def span(n):
    a=offset[n.lineno-1]+len(linebytes[n.lineno-1][:n.col_offset].decode('utf8'))
    b=offset[n.end_lineno-1]+len(linebytes[n.end_lineno-1][:n.end_col_offset].decode('utf8'))
    return a,b
   assignments={n.targets[0].id:n.value for n in tree.body if isinstance(n,ast.Assign) and len(n.targets)==1 and isinstance(n.targets[0],ast.Name)}
   for name,node in assignments.items():
    if name.endswith('_BYTES') and isinstance(node,ast.Constant) and type(node.value) is int:
     pin=assignments.get(name[:-6]+'_SHA')
     if isinstance(pin,ast.Constant) and pin.value in self.sizes and self.sizes[pin.value]!=node.value:
      a,b=span(node);edits.append((a,b,str(self.sizes[pin.value])))
   for n in ast.walk(tree):
    if not isinstance(n,ast.Dict):continue
    pairs={k.value:v for k,v in zip(n.keys,n.values) if isinstance(k,ast.Constant) and isinstance(k.value,str)}
    pin=pairs.get('sha256');size=pairs.get('bytes')
    if isinstance(pin,ast.Constant) and isinstance(size,ast.Constant) and type(size.value) is int and pin.value in self.sizes and size.value!=self.sizes[pin.value]:
     a,b=span(size);edits.append((a,b,str(self.sizes[pin.value])))
  else:
   # JSON with true/null is not a Python AST. Bounded pin objects only.
   for m in re.finditer(r'\{[^{}]{1,350}\}',text):
    try:v=json.loads(m[0])
    except (ValueError,TypeError):continue
    if type(v) is not dict or set(v)!={'bytes','sha256'} or v.get('sha256') not in self.sizes:continue
    part=re.search(r'"bytes"\s*:\s*(\d+)',m[0]);assert part
    if v['bytes']!=self.sizes[v['sha256']]:edits.append((m.start()+part.start(1),m.start()+part.end(1),str(self.sizes[v['sha256']])))
  edits.sort();assert all(a[1]<=b[0] for a,b in zip(edits,edits[1:])),'OVERLAPPING_EDITS'
  result=text
  for a,b,value in reversed(edits):result=result[:a]+value+result[b:]
  # Non-Python unit/config content contains unquoted public hashes.
  if not tree:
   for before,after in self.replacements.items():result=result.replace(before,after)
   result=SHA.sub(lambda m:self.digests.get(m[0],m[0]),result)
  if tree is not None and result!=text and not data_template:
   class Shape(ast.NodeTransformer):
    def visit_Constant(self,node):return ast.copy_location(ast.Constant(value=type(node.value).__name__),node)
   assert ast.dump(Shape().visit(ast.parse(text)))==ast.dump(Shape().visit(ast.parse(result))),'SOURCE_LOGIC_CHANGED'
  new=result.encode('utf8');self.memo[key]=new
  if new!=raw:
   newpin=sha(new)
   if self.digests.get(key)!=newpin:self.changes+=1
   self.digests[key]=newpin;self.sizes[key]=len(new)
  return new
 def run(self,files):
  for round_number in range(1,31):
   self.memo={};self.changes=0
   out={n:self.visit(raw) for n,raw in files.items()}
   print(json.dumps(dict(round=round_number,nodes=len(self.nodes),changedDigests=self.changes)),flush=True)
   if self.changes==0:return out
  raise ValueError('PUBLIC_BINDING_GRAPH_DID_NOT_CONVERGE')

if __name__=='__main__':
 import argparse
 p=argparse.ArgumentParser();p.add_argument('--authority',required=True);p.add_argument('--destination',type=pathlib.Path,required=True);p.add_argument('--local-services',action='store_true');p.add_argument('--inline-transport',action='store_true');p.add_argument('--candidate',type=pathlib.Path);a=p.parse_args()
 assert re.fullmatch('[a-f0-9]{64}',a.authority) and a.authority!=AUTHORITY
 P=pathlib.Path(__file__).resolve().parent
 I=pathlib.Path('C:/Users/pp/Documents/Codex/ido-account-deletion/.tmp/0149-host-replica-inputs-20261117-v1')
 assert sha((I/'receipt.json').read_bytes())=='a8b67da210687656ed1668836b783b9156a3b10d940e8bb898bb84e613b9fe3d'
 original={}
 with zipfile.ZipFile(I/'authenticated-sources.zip') as z:
  manifest=json.loads(z.read('manifest.json'))
  for name,pin in manifest['files'].items():
   raw=z.read('files'+name);assert len(raw)==pin['bytes'] and sha(raw)==pin['sha256']
   original['host'+name]=raw
 candidate=a.candidate or P/'candidate-api-sibling/bundle'
 for f in candidate.rglob('*'):
  if f.is_file():original['bundle/'+f.relative_to(candidate).as_posix()]=f.read_bytes()
 public_pins=json.loads((P/'full-entry-public-service-pins.json').read_bytes())['rebindings'] if a.local_services else None
 override=P/('full-entry-inline-derived-pins.json' if a.inline_transport else 'full-entry-derived-pin-overrides.json')
 if a.local_services and override.exists():public_pins.update(json.loads(override.read_bytes())['rebindings'])
 prefix=None
 if a.inline_transport:
  t=json.loads((P/'entry-transport-public.json').read_bytes())
  prefix="/* Local rehearsal transport: keep TLS validation; add only the synthetic CA. */\nimport * as fixtureTls from 'node:tls';\nimport fixtureDns from 'node:dns';\nfixtureTls.setDefaultCACertificates([...fixtureTls.getCACertificates(),"+json.dumps(t['ca'])+"]);\n"+t['dns'].replace("const dns=require('node:dns');","const dns=fixtureDns;")+"\n"
  pub=(P/'full-entry-temporary-recipient/recipient-public.json').read_bytes();old=original['bundle/release-prepare-inputs/recipient-public.json']
  public_pins[sha(old)]=dict(bytes=len(pub),sha256=sha(pub),contentBase64=base64.b64encode(pub).decode())
 g=Graph({AUTHORITY:a.authority},public_pins,a.local_services and not a.inline_transport,prefix);result=g.run(original)
 a.destination.mkdir();proof={}
 for n,raw in result.items():
  path=a.destination/n;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(raw)
  proof[n]=dict(original=sha(original[n]),derived=sha(raw),bytes=len(raw),changed=raw!=original[n])
 (a.destination/'public-rebinding.json').write_text(json.dumps(dict(scope='local-test-only',authority=a.authority,files=proof,changed=sum(x['changed'] for x in proof.values()),pythonLogicShapePreserved=True,localTransportTemplates=len(g.template_nodes),inlineLocalTransport=a.inline_transport,sourceExecuted=False,wholePackageRehearsal=False),sort_keys=True)+'\n')
 print(json.dumps(dict(status='public-binding-fixture-derived',changed=sum(x['changed'] for x in proof.values()),files=len(proof))))
