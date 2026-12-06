import assert from "node:assert/strict";
import {accessSync} from "node:fs";
import {once} from "node:events";
import {createIsolatedServiceIngress} from "../../server/api/isolated-service-ingress.ts";
import {createRequestIdentityResolver} from "../../server/api/request-identity.ts";
import {createApiServer} from "../../server/api/server.ts";
import {initializeRequestContext,send,sendError} from "../../server/api/http.mjs";
import {createManagementIdentityProvider,authenticateManagementIdentity,managementRequestDomain} from "../../server/engines/management-identity.ts";
import {createPostgresManagementAccountRepository} from "../../server/storage/postgres/management-account-repository.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";

const keys=JSON.parse(process.env.FIXTURE_PUBLIC_JWKS);
globalThis.fetch=async source=>{
  assert.ok([process.env.STORE_OIDC_JWKS_URL,process.env.PLATFORM_OIDC_JWKS_URL].includes(String(source)));
  return Response.json(keys);
};
if(process.env.FIXTURE_COMPONENT==="management"){
  await import("../../server/management-book.mjs");
}else{
  assert.equal(process.env.FIXTURE_COMPONENT,"web");
  assert.equal(process.env.MANAGEMENT_READ_DATABASE_URL_FILE,undefined);
  assert.throws(()=>accessSync(process.env.FIXTURE_DENIED_FILE),{code:"EACCES"});
  const db=createPostgresDatabase({connectionString:process.env.DATABASE_URL});
  await assert.rejects(db.query("select identity_subject from public.management_accounts limit 0"),{code:"42501"});
  const directory=createPostgresManagementAccountRepository(db);
  const providers={platform:createManagementIdentityProvider(process.env,"platform"),store:createManagementIdentityProvider(process.env,"store")};
  const verify=(req,domain)=>authenticateManagementIdentity(providers[domain],req.headers.authorization);
  const ordinaryAuth=createRequestIdentityResolver(async req=>{const p=await verify(req,managementRequestDomain(req.url,req.headers["x-ido-identity-scope"],req.method));await directory.assertAccess(p);return p;});
  const ingress=createIsolatedServiceIngress({environment:process.env,ordinaryRateIdentity:ordinaryAuth.resolveRateLimitIdentity,verifyToken:verify});
  const handle=async(req,res)=>{res.setHeader("x-local-original-gate","ordinary");await ordinaryAuth.authenticate(req);send(res,404,{});};
  const companion=async(req,res)=>{res.setHeader("x-local-original-gate","companion");await ordinaryAuth.authenticate(req);return handle(req,res);};
  const server=createApiServer({host:"127.0.0.1",port:0,appEnv:"staging",appOrigin:"http://127.0.0.1:5173",nodeEnv:"development",
    rateLimitMax:200,accountRateLimitMax:101,addressRateLimitCeiling:500,writeRateLimitMax:150,accountWriteRateLimitMax:99,
    hooks:{initializeRequestContext,send,sendError},resolveRateLimitIdentity:ingress.resolveRateLimitIdentity,
    dispatch:ingress.before(process.env.FIXTURE_ENTRY==="companion"?companion:handle)});
  await server.start();console.log(JSON.stringify({fixturePort:server.server.address().port}));await once(process,"SIGTERM");
  await server.shutdown("test");await db.close();
}

