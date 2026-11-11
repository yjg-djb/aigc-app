"""Real API/Agent/edge startup on a new internal-only synthetic local network.
Uses the real local build receipt; never turns that receipt into host pins.
"""
import base64,gzip,importlib.util,json,sys,types,uuid
from datetime import datetime,timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];W=ROOT/'.tmp/creation-display-release-20261111-v1'
R=W/'runtime';S=W/'sealed';F=W/'startup-fixture'
OLD=ROOT/'.tmp/ai-quota-release-20261110-v1'
AGENT_MIRROR='sha256:65628631586afd191c189ac0477e3eebd592ba7cca2d18a224fc6c6899859c69'

def load(name,path):
 spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

def exact(path,raw):
 path.parent.mkdir(parents=True,exist_ok=True)
 if path.exists():assert path.read_bytes()==raw,path
 else:path.write_bytes(raw)

D=load('creation_cover_derivation',ROOT/'ops/crowdfunding-cover-20261110/derive-switch.py')
M=load('creation_local_switch',ROOT/'ops/creation-display-release-20261111/switch-creation.py')
X,RECOVERY,U,files,D1,*rest=D.derive_local();planraw=rest[-1]
before_raw=(OLD/'local-image-receipt.json').read_bytes();receipt_raw=(W/'local-image-receipt.json').read_bytes()
M.BEFORE_RECEIPT=json.loads(before_raw);M.BEFORE_RECEIPT_SHA=M.sha(before_raw)
M.BEFORE_PINS=json.loads((OLD/'runtime-local.json').read_bytes())['pins']
M.PREVIOUS_SCRIPT_SHA=M.sha((OLD/'sealed-switch-local.py').read_bytes())
receipt=json.loads(receipt_raw);M.HOST_RECEIPT=receipt;M.HOST_RECEIPT_SHA=M.sha(receipt_raw)
web={n.removeprefix('web/'):b for n,b in files.items() if n.startswith('web/')}
D7,D8,e7,e8=M.derive(X,RECOVERY,U,files,D1,lambda n:(ROOT/'.tmp/live-runtime/live-review32'/n).read_bytes(),web,planraw,verify_pin=False)
M.PINS=M.runtime_pins(e8)
for folder,data in [(R,e8),(W/'runtime-before',e7),(S,files)]:
 for name,raw in data.items():exact(folder/name,raw)
proof=dict(status='creation-display-local-runtime-only',pins=M.PINS,image=receipt['apiImage'],beforeImage=D7.IMAGE,
 files=len(e8),edgeSha256=M.sha(e8[M.EDGE]),beforeReceipt='actual-local-quota-rehearsal',newReceipt='actual-local-image-build',
 productionAgentImage=D8.AGENT_IMAGE,localAgentMirror=AGENT_MIRROR,serverChanged=False,hostPins=False)
exact(W/'runtime-local.json',json.dumps(proof,indent=2).encode()+b'\n')
# Seal a LOCAL-only controller for the same public-input validation. It is never exported.
local_source=(ROOT/'ops/creation-display-release-20261111/switch-creation.py').read_bytes()
for key,value in dict(PLAN_B_ENTRY=base64.b85encode(gzip.compress(planraw,mtime=0)).decode(),BEFORE_RECEIPT=M.BEFORE_RECEIPT,
 BEFORE_RECEIPT_SHA=M.BEFORE_RECEIPT_SHA,BEFORE_PINS=M.BEFORE_PINS,PREVIOUS_SCRIPT_SHA=M.PREVIOUS_SCRIPT_SHA,
 HOST_RECEIPT=receipt,HOST_RECEIPT_SHA=M.HOST_RECEIPT_SHA,PINS=M.PINS,CONTROLLER_SOURCE='local-rehearsal-not-exportable').items():
 marker=(key+'=None\n').encode();assert local_source.count(marker)==1,key
 local_source=local_source.replace(marker,(key+'='+repr(value)+'\n').encode(),1)
exact(W/'rehearsal-switch-local.py',local_source)
# Reuse the complete launch fixture, replacing only its old Agent-build block.
path=ROOT/'ops/crowdfunding-cover-20261110/rehearse-startup.py';source=path.read_text()
start=source.index(' # Build only a local reproduction');end=source.index(" name=create('app-db'",start)
source=source[:start]+"\n assert json.loads(run(['image','inspect',AGENT_MIRROR]))[0]['Id']==AGENT_MIRROR\n run(['run','--rm','--pull=never','--network=none','--read-only','--user=1000:1000','--entrypoint=python',AGENT_MIRROR,'-I','-B','/app/verify-unified-agent.py','successor'])\n font=json.loads(run(['run','--rm','--pull=never','--network=none','--read-only','--user=1000:1000','--entrypoint=python',AGENT_MIRROR,'-I','-B','-c',FONT_PROGRAM]))\n assert font==dict(font='smiley-sans',bytes=2629764,sha256=FONT_SHA)\n run(['tag',AGENT_MIRROR,PREFIX+'-agent:local'])\n"+source[end:]
source=source.replace("'io.ido.cover.local-rehearsal'","'io.ido.creation.local-rehearsal'").replace('io.ido.cover.local-rehearsal=20261110','io.ido.creation.local-rehearsal=20261111').replace("=='20261110'","=='20261111'")
h=types.ModuleType('creation_launch_fixture');h.__file__=str(path);exec(compile(source,str(path),'exec'),h.__dict__)
h.W=W;h.R=R;h.S=S;h.F=F;h.PREFIX='ido-creation-fullstart-20261111';h.NET=h.PREFIX+'-net';h.API=receipt['apiImage']
h.T=json.loads(e8['runtime/linux-runtime-template.json'])['compose']['services'];h.AGENT_MIRROR=AGENT_MIRROR;h.FONT_PROGRAM=M.FONT_PROGRAM;h.FONT_SHA=M.FONT_SHA
for name in ('PREFIX','NET','API','T','ID','DB','PG','run','call','bind','create','start','frame','cleanup','full','launch_api'):globals()[name]=getattr(h,name)

def prepare():
 h.prepare()
 source=(F/'external.mjs').read_text()
 source=source.replace('{generateKeyPairSync}','{generateKeyPairSync,sign}')
 anchor='http.createServer((req,res)=>{'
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

def current_binding():
 return dict(apiImage=receipt['apiImage'],runtimePins=M.PINS,imageReceiptSha256=M.sha(receipt_raw),
  controllerSha256=M.sha((ROOT/'ops/creation-display-release-20261111/switch-creation.py').read_bytes()),
  startupWrapperSha256=M.sha(Path(__file__).read_bytes()),
  routesWrapperSha256=M.sha((ROOT/'ops/creation-display-release-20261111/rehearse-routes.py').read_bytes()),
  baseStartupWrapperSha256=M.sha((ROOT/'ops/crowdfunding-cover-20261110/rehearse-startup.py').read_bytes()))

def artifact_binding(wrapper):
 session=json.loads((W/'startup-session.json').read_bytes());current=current_binding()
 assert all(session[key]==value for key,value in current.items()),'REHEARSAL_SOURCE_CHANGED'
 return dict(**current,rehearsalId=session['rehearsalId'],startupAtUtc=session['startupAtUtc'],
  verifiedAtUtc=datetime.now(timezone.utc).isoformat(),verificationWrapperSha256=M.sha(Path(wrapper).read_bytes()),
  fixtureApiImage=session['fixtureApiImage'],localAgentMirror=AGENT_MIRROR)

def startup():
 binding=current_binding();started=datetime.now(timezone.utc).isoformat();rehearsal=uuid.uuid4().hex
 prepare();full();assert binding==current_binding(),'REHEARSAL_SOURCE_CHANGED'
 actual=json.loads(run(['container','inspect',PREFIX+'-api']))[0]
 fixture=json.loads(run(['image','inspect',actual['Image']]))[0]
 base=json.loads(run(['image','inspect',API]))[0]
 assert actual['State']['Running'] is True and base['Id']==API
 assert fixture['RootFS']['Layers'][:-1]==base['RootFS']['Layers'],'REHEARSAL_API_PARENT_CHANGED'
 (W/'startup-session.json').write_text(json.dumps(dict(**binding,rehearsalId=rehearsal,startupAtUtc=started,
  fixtureApiImage=actual['Image'],serverChanged=False),indent=2)+'\n',encoding='utf-8')

if __name__=='__main__':
 if sys.argv[1:]==['cleanup']:cleanup()
 elif not sys.argv[1:]:startup()
 else:raise ValueError('REHEARSAL_ARGUMENTS')
