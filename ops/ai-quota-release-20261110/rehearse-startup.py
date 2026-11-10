"""Reuse the proven real API/Agent/edge rehearsal with this selective API image."""
import importlib.util,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];W=ROOT/'.tmp/ai-quota-release-20261110-v1'
def load(n,p):
 s=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
D=load('cover_derive',ROOT/'ops/crowdfunding-cover-20261110/derive-switch.py')
M=load('quota_switch',ROOT/'ops/ai-quota-release-20261110/switch-quota.py')
X,R,U,files,D1,*rest=D.derive_local();planraw=rest[-1]
receipt=json.loads((W/'local-image-receipt.json').read_bytes());M.HOST_RECEIPT=receipt
web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
D7,D8,e7,e8=M.derive(X,R,U,files,D1,lambda n:(ROOT/'.tmp/live-runtime/live-review32'/n).read_bytes(),web,planraw,verify_pin=False)
M.PINS={k:M.sha(e8[n]) for k,n in [('manifest','ai-deployment-manifest.json'),('template','runtime/linux-runtime-template.json')]}
for folder,data in [(W/'runtime',e8),(W/'sealed',files)]:
 for n,b in data.items():
  p=folder/n;p.parent.mkdir(parents=True,exist_ok=True)
  if p.exists():assert p.read_bytes()==b,n
  else:p.write_bytes(b)
(W/'runtime-local.json').write_text(json.dumps(dict(status='local-runtime-only',pins=M.PINS,image=receipt['apiImage'],beforeImage=D7.IMAGE,files=len(e8)),indent=2)+'\n')
h=load('cover_startup',ROOT/'ops/crowdfunding-cover-20261110/rehearse-startup.py')
h.W=W;h.R=W/'runtime';h.S=W/'sealed';h.F=W/'startup-fixture';h.PREFIX='ido-quota-fullstart-20261110';h.NET=h.PREFIX+'-net';h.API=receipt['apiImage'];h.T=json.loads(e8['runtime/linux-runtime-template.json'])['compose']['services']
for name in ('W','R','S','F','PREFIX','NET','API','T','ID','DB','PG','run','call','bind','create','start','frame','cleanup','prepare','full','launch_api'):globals()[name]=getattr(h,name)
original_prepare=prepare
def prepare():
 original_prepare()
 source=(F/'external.mjs').read_text(encoding='utf-8')
 source=source.replace("{generateKeyPairSync}","{generateKeyPairSync,sign}")
 anchor="http.createServer((req,res)=>{"
 fixture="""http.createServer((req,res)=>{
 if(req.url.startsWith('/__fixture/token?claims=')){
  const claims=JSON.parse(decodeURIComponent(req.url.slice('/__fixture/token?claims='.length)));
  const header=Buffer.from(JSON.stringify({alg:'RS256',kid:'synthetic-isolated-key',typ:'JWT'})).toString('base64url');
  const body=Buffer.from(JSON.stringify(claims)).toString('base64url');const input=header+'.'+body;
  return json(res,{token:input+'.'+sign('RSA-SHA256',Buffer.from(input),jwk.privateKey).toString('base64url')});
 }
"""
 assert source.count(anchor)==1
 (F/'external.mjs').write_text(source.replace(anchor,fixture),encoding='utf-8',newline='\n')
 (F/'quota-http-smoke.mjs').write_bytes((ROOT/'ops/ai-quota-release-20261110/quota-http-smoke.mjs').read_bytes())
if __name__=='__main__':
 if sys.argv[1:]==['cleanup']:cleanup()
 else:prepare();full()
