import assert from "node:assert/strict";
import {accessSync} from "node:fs";
import {createServer} from "node:http";
import {once} from "node:events";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {accountingMode,createExternalAlipayRuntime,verifyExternalPaymentLogin} from "../../server/candidates/alipay-accounting-channel.ts";
import {sendError,readJsonBody,send} from "../../server/api/http.mjs";
import {createIsolatedServiceIngress} from "../../server/api/isolated-service-ingress.ts";
import {createManagementIdentityProvider,authenticateManagementIdentity,managementRequestDomain} from "../../server/engines/management-identity.ts";
import {createJwtIdentityProvider} from "../../server/engines/identity-provider.ts";
import {createPostgresManagementAccountRepository} from "../../server/storage/postgres/management-account-repository.ts";
import {createPostgresPlatformGovernanceRepository} from "../../server/storage/postgres/platform-governance-repository.ts";
import {createManagementOperationsAuthorization} from "../../server/api/routes/management-operations-authorization.ts";
import {createPlatformAuthorizer} from "../../server/orchestration/platform-authorizer.ts";
import {createPostgresAfterSalesRepository} from "../../server/storage/postgres/after-sales-repository.ts";
import {createAfterSalesService} from "../../server/orchestration/after-sales-service.ts";
import {createAfterSalesRoutes} from "../../server/api/routes/after-sales-routes.ts";
import {createStripeRefundGateway} from "../../server/engines/refund-gateway.ts";

if(process.env.FIXTURE_COMPONENT==="accounting"){
  const remote=new URL(process.env.FIXTURE_LOOPBACK);
  assert.equal(remote.hostname,"127.0.0.1");assert.equal(remote.protocol,"http:");
  const local=globalThis.fetch;
  globalThis.fetch=async(input,init)=>{
    const url=String(input);
    if(url==="https://openapi.alipay.com/gateway.do"){
      const response=await local(remote.origin+"/channel",init);Object.defineProperty(response,"url",{value:url});return response;
    }
    if([process.env.OIDC_JWKS_URL,process.env.PLATFORM_OIDC_JWKS_URL].includes(url))return local(remote.origin+"/jwks");
    throw Error("fixture prohibits external network");
  };
  await import("../../server/alipay-accounting-worker.mjs");
}else{
  assert.equal(process.env.FIXTURE_COMPONENT,"web");
  assert.equal(process.env.ALIPAY_SERVER_CONFIG_PATH,undefined);
  for(const file of JSON.parse(process.env.PROTECTED_FILES))assert.throws(()=>accessSync(file),{code:"EACCES"});
  const binding=accountingMode(process.env,"external"),db=createPostgresDatabase({connectionString:process.env.DATABASE_URL});
  await verifyExternalPaymentLogin(db,binding);
  const gateway=createExternalAlipayRuntime(binding);
  const remote=new URL(process.env.FIXTURE_LOOPBACK);
  assert.equal(remote.hostname,"127.0.0.1");assert.equal(remote.protocol,"http:");
  const keyFetch=async value=>{
    assert.ok([process.env.PLATFORM_OIDC_JWKS_URL,process.env.OIDC_JWKS_URL].includes(String(value)));
    return fetch(remote.origin+"/jwks");
  };
  const platform=createManagementIdentityProvider(process.env,"platform",keyFetch);
  const consumer=createJwtIdentityProvider({issuer:process.env.OIDC_ISSUER_URL,audience:process.env.OIDC_AUDIENCE,jwksUrl:process.env.OIDC_JWKS_URL,fetch:keyFetch});
  const verifyToken=(req,domain)=>domain==="platform"?authenticateManagementIdentity(platform,req.headers.authorization):consumer.authenticate(req.headers.authorization);
  const ordinaryIdentity=async req=>{
    const domain=managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method);
    const principal=await verifyToken(req,domain);
    if(domain)await createPostgresManagementAccountRepository(db).assertAccess(principal);
    return principal;
  };
  const governance=createPostgresPlatformGovernanceRepository(db,true);
  const guard=createManagementOperationsAuthorization({authenticate:ordinaryIdentity,authorize:createPlatformAuthorizer(governance).authorize});
  const sales=createAfterSalesRoutes({service:createAfterSalesService(createPostgresAfterSalesRepository(db,true),
    createStripeRefundGateway(process.env),governance,gateway.refundActions),authenticate:ordinaryIdentity,readJsonBody,send});
  const ingress=createIsolatedServiceIngress({environment:process.env,payment:gateway,ordinaryRateIdentity:async()=>null,verifyToken});
  const ordinary=async(req,res)=>{
    res.setHeader("x-fixture-original-handler","1");
    const context={req,res,url:new URL(req.url,"http://localhost")};
    await guard(context);
    if(!await gateway.withAfterSaleRequest(req,()=>sales(context)))res.writeHead(404).end();
  };
  const dispatch=ingress.before(ordinary);
  const server=createServer(async(req,res)=>{
    try{
      if(req.url==="/ready"){res.end(JSON.stringify(gateway.snapshot()));return;}
      if(req.headers["x-fixture-drop-response"]==="once"){
        // End is reached only after the real handler completed. Model a lost reply, with no automatic retry.
        res.end=()=>{res.destroy();return res;};
      }
      await ingress.resolveRateLimitIdentity(req);await dispatch(req,res);
    }catch(error){sendError(res,error);}
  });
  gateway.startWorkers();server.listen(0,"127.0.0.1");await once(server,"listening");
  console.log(JSON.stringify({port:server.address().port}));await once(process,"SIGTERM");
  server.closeAllConnections();server.close();await gateway.stop();await db.close();
}
