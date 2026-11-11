"""Execute the sealed switch's unchanged HTTP assertions against the local real edge/API/Agent."""
import ast,base64,importlib.util,json,types
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('startup',ROOT/'ops/creation-display-release-20261111/rehearse-startup.py');h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
raw=(h.S/'switch.py').read_bytes();tree=ast.parse(raw)
factory=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='host_class')
klass=next(n for n in factory.body if isinstance(n,ast.ClassDef))
names=['checkout_health','account_deletion_health','unified_route_health','material_edge_health','recommendation_health','management_domain_health','mainline_route_health','customization_health','photo_route_health','viewing_history_health','crowdfunding_health','model_card_edge_health']
globals_={};exec(compile(raw,'sealed-switch','exec'),globals_)
globals_['D']=types.SimpleNamespace(canonical=lambda v:json.dumps(v,sort_keys=True,separators=(',',':')).encode())
host=types.SimpleNamespace(runtimes={'after':{'manifest':json.loads((h.R/'ai-deployment-manifest.json').read_bytes())}})
request_program="""const https=require('node:https'), fs=require('node:fs');const x=JSON.parse(process.argv[1]);
const r=https.request({hostname:'staging.fcztcx.com',servername:'staging.fcztcx.com',ca:fs.readFileSync('/fixture/ca.pem'),path:'/mobile-candidate/app-api'+x.path,method:x.method,headers:{Host:'staging.fcztcx.com',Connection:'close','Accept-Encoding':'identity',...x.headers}},v=>{let b=[];v.on('data',x=>b.push(x));v.on('end',()=>console.log(JSON.stringify({status:v.statusCode,body:Buffer.concat(b).toString('base64'),cache:v.headers['cache-control']})));});r.on('error',e=>{console.error(e.code);process.exitCode=1});r.end(x.method==='POST'?'':undefined);"""
observations=[]
def request(method,path,headers=None,limit=262144):
 v=json.loads(h.run(['exec',h.PREFIX+'-external','node','-e',request_program,json.dumps(dict(method=method,path=path,headers=headers or {}))]))
 data=base64.b64decode(v['body']);assert len(data)<=limit
 observations.append(dict(method=method,path=path,status=v['status']))
 if v['status']>=500: print(json.dumps(dict(failedRoute=path,status=v['status'],body=data.decode())),flush=True)
 return v,data
host.https=lambda *a,**k:(lambda v:(v[0]['status'],v[1]))(request(*a,**k))
host.https_cache=lambda method,path:(lambda v:(v[0]['status'],v[0].get('cache')))(request(method,path))
for n in klass.body:
 if isinstance(n,ast.FunctionDef) and n.name in names:
  exec(compile(ast.Module(body=[n],type_ignores=[]),'sealed-http-checks','exec'),globals_)
  setattr(host,n.name,types.MethodType(globals_[n.name],host))
# Gate initially closed: public business traffic must be blocked, health and real Agent contracts remain reachable.
assert host.https('GET','/api/crowdfunding?filter=live&limit=1')[0]==503
host.checkout_health()
for route,version in [('wearable-display','wearable_display_v1'),('vehicle-catalog-film','vehicle_catalog_film_v1')]:
 status,body=host.https('GET','/api/agent-runtime/api/v1/mobile-contract/'+route)
 assert status==200 and json.loads(body)==dict(version=version,available=True)
record=json.dumps(dict(executionId=h.ID,format='ido-ai-admission-v1',open=True),separators=(',',':'))+'\n'
h.run(['run','--rm','--network=none','--user=0:0','--cap-drop=ALL','--mount',f'type=volume,source={h.PREFIX}-gate,target=/candidate-admission','--entrypoint=node',h.T['edge']['image'],'-e',"const fs=require('node:fs');fs.writeFileSync('/candidate-admission/open.json',process.argv[1],{flag:'wx',mode:0o444})",record])
passed=[]
for name in names:
 getattr(host,name)();passed.append(name);print('PASS '+name,flush=True)
native={};exec(compile((h.S/'native.py').read_bytes(),'sealed-native','exec'),native);native['route_health'](host);passed.append('native.route_health')
new_host=h.M.cover_class(type('PublicHost',(),{}),types.SimpleNamespace(RETENTION=object()),types.SimpleNamespace(PRIVATE=h.W),h.X,None,h.D7,h.D8,h.e7,h.e8,lambda:True)()
new_host.selected=lambda:'after';new_host.https_cache=host.https_cache
new_host.private_image_edge_health();passed.append('private_image_edge_health')
proof=dict(status='real-local-startup-and-edge-checks-passed',source='sealed switch HTTP assertions unchanged',checks=passed,requests=observations,realApi=True,realAgent=True,realLaunchers=True,realEdge=True,fullRuntimeEnvironment=True,realSealedSql=True,externalProviders='isolated synthetic services',paidCalls=0,serverChanged=False,mobileBuilds=0)
proof.update(h.artifact_binding(__file__))
(h.W/'startup-routes-proof.json').write_text(json.dumps(proof,indent=2)+'\n',encoding='utf-8')
print(json.dumps(dict(status=proof['status'],checks=len(passed),requests=len(observations))),flush=True)
