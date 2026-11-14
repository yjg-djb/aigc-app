// Local synthetic OSS and signer. Actual Keycloak/edge/API/Agent remain real.
import https from 'node:https';
import {readFileSync} from 'node:fs';
import {startAlipaySigningServer} from '/app/server/candidates/alipay-signing-server.ts';
import {localAlipaySigning} from '/app/server/integrations/alipay-signing.ts';
const tls=JSON.parse(readFileSync('/external/provider-tls.json','utf8'));
const merchant=JSON.parse(readFileSync('/external/alipay-public/merchant.json','utf8'));
const {appId,sellerId,notifyUrl}=merchant;
await startAlipaySigningServer('/external/socket/signer.sock',{appId,sellerId,notifyUrl,maxAmountMinor:100,allowRefunds:false},localAlipaySigning(readFileSync('/external/app-key.pem','utf8')));
https.createServer(tls,(req,res)=>{
 const host=req.headers.host;
 if(host==='staging.fcztcx.com'){
  const p=https.request({hostname:'127.0.0.1',port:8443,servername:host,ca:readFileSync('/external/public/ca.pem'),method:req.method,path:req.url,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});
  p.on('error',()=>{res.writeHead(502);res.end();});req.pipe(p);return;
 }
 const bucket='ido-ai-private-staging-34bcd682',owner='1124450751804435';
 const outputs={'/?bucketInfo':`<BucketInfo><Bucket><Name>${bucket}</Name><Location>oss-cn-shenzhen</Location><Owner><ID>${owner}</ID></Owner><AccessControlList><Grant>private</Grant></AccessControlList><BlockPublicAccess>true</BlockPublicAccess><StorageClass>Standard</StorageClass><ServerSideEncryptionRule><SSEAlgorithm>AES256</SSEAlgorithm></ServerSideEncryptionRule><CrossRegionReplication>Disabled</CrossRegionReplication></Bucket></BucketInfo>`,'/?policyStatus':'<PolicyStatus><IsPublic>false</IsPublic></PolicyStatus>','/?versioning':'<VersioningConfiguration></VersioningConfiguration>'};
 if(req.method==='GET'&&host===bucket+'.oss-cn-shenzhen-internal.aliyuncs.com'&&outputs[req.url]){res.writeHead(200,{'content-type':'application/xml','x-oss-request-id':'synthetic-isolated'});res.end(outputs[req.url]);return;}
 res.writeHead(501);res.end();
}).listen(443,'0.0.0.0',()=>console.log('ISOLATED_PROVIDER_READY'));
