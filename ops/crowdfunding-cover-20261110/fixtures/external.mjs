// Synthetic external contracts for the local internal network only.
// API/Agent/edge implementations and their checks remain unmodified.
import http from 'node:http'; import https from 'node:https';
import {readFileSync,writeFileSync,chmodSync,chownSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {startAlipaySigningServer} from '/app/server/candidates/alipay-signing-server.ts';
import {localAlipaySigning} from '/app/server/integrations/alipay-signing.ts';
const tls=JSON.parse(readFileSync('/fixture/tls.json','utf8'));
const pair=()=>generateKeyPairSync('rsa',{modulusLength:2048});
const jwk=pair(),app=pair(),platform=pair();
const pem=k=>k.export({type:'spki',format:'pem'}).toString();
const write=(name,value)=>{writeFileSync(name,typeof value==='string'?value:JSON.stringify(value));chmodSync(name,0o444);};
write('/run/alipay-public/app.pem',pem(app.publicKey));write('/run/alipay-public/platform.pem',pem(platform.publicKey));
const policy={appId:'2021000000000001',sellerId:'2088000000000001',notifyUrl:'https://staging.fcztcx.com/mobile-candidate/app-api/api/payments/provider-events/alipay'};
write('/run/alipay-public/merchant.json',{...policy,keyMode:'public_key',signerSocketPath:'/run/ido-payment-socket/signer.sock',alipayPublicKeyPath:'/run/alipay-public/platform.pem',registeredAppPublicKeyPath:'/run/alipay-public/app.pem'});
await startAlipaySigningServer('/run/ido-payment-socket/signer.sock',{...policy,maxAmountMinor:100,allowRefunds:false},localAlipaySigning(app.privateKey.export({type:'pkcs8',format:'pem'}).toString()));
chownSync('/run/ido-payment-socket/signer.sock',1000,1000);
write('/run/mobile-native-auth/api.json',{gatewayClientId:'ido-native-gateway',gatewaySecret:'syntheticGatewaySecret0000000000000000',mobileClientId:'ido-mobile',accountsClientId:'ido-native-accounts',accountsSecret:'syntheticAccountsSecret000000000000000',quotaSecret:Buffer.alloc(32,3).toString('base64'),policy:{version:'2026-10-29',termsUrl:'https://www.fcztcx.com/terms.html',privacyUrl:'https://www.fcztcx.com/privacy.html'},sms:{keyId:'LTAIsynthetic000000',secret:'syntheticSmsSecret0000000000',signName:'Synthetic',templateCode:'SMS_339107724',pepper:Buffer.alloc(32,4).toString('base64')}});
const keys={keys:[{...jwk.publicKey.export({format:'jwk'}),kid:'synthetic-isolated-key',use:'sig',alg:'RS256'}]};
const json=(res,value)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));};
http.createServer((req,res)=>{
 console.log(JSON.stringify({fixture:'identity',method:req.method,path:req.url}));
 if(req.method==='GET'&&/^\/mobile-candidate\/auth\/realms\/(ido-candidate-34bcd68236c945dcaa6c181b1d505867|ido-store|ido-platform)\/protocol\/openid-connect\/certs$/u.test(req.url))return json(res,keys);
 res.writeHead(501);res.end();
}).listen(8080,'0.0.0.0');
https.createServer(tls,(req,res)=>{
 const host=req.headers.host;
 if(host==='staging.fcztcx.com'){
  const p=https.request({hostname:'edge',port:8443,servername:'staging.fcztcx.com',ca:tls.cert,method:req.method,path:req.url,headers:req.headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res);});
  p.on('error',e=>{console.log(JSON.stringify({fixture:'proxy-error',code:e.code}));res.writeHead(502);res.end();});req.pipe(p);return;
 }
 console.log(JSON.stringify({fixture:'storage',host,method:req.method,path:req.url}));
 const bucket='ido-ai-private-staging-34bcd682',owner='1124450751804435';
 const outputs={'/?bucketInfo':`<BucketInfo><Bucket><Name>${bucket}</Name><Location>oss-cn-shenzhen</Location><Owner><ID>${owner}</ID></Owner><AccessControlList><Grant>private</Grant></AccessControlList><BlockPublicAccess>true</BlockPublicAccess><StorageClass>Standard</StorageClass><ServerSideEncryptionRule><SSEAlgorithm>AES256</SSEAlgorithm></ServerSideEncryptionRule><CrossRegionReplication>Disabled</CrossRegionReplication></Bucket></BucketInfo>`,'/?policyStatus':'<PolicyStatus><IsPublic>false</IsPublic></PolicyStatus>','/?versioning':'<VersioningConfiguration></VersioningConfiguration>'};
 if(req.method==='GET'&&host===bucket+'.oss-cn-shenzhen-internal.aliyuncs.com'&&outputs[req.url]){res.writeHead(200,{'content-type':'application/xml','x-oss-request-id':'synthetic-isolated'});res.end(outputs[req.url]);return;}
 res.writeHead(501);res.end();
}).listen(443,'0.0.0.0',()=>console.log('ISOLATED_EXTERNAL_READY'));
