import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { identityConfiguration } from "../../src/app/services/identityConfiguration";
import { managementAccountId } from "../../server/context/management-account.ts";
import { authenticateManagementIdentity, createManagementIdentityProvider, managementRequestDomain } from "../../server/engines/management-identity.ts";
const browser={VITE_OIDC_URL:"https://id.test",VITE_OIDC_REALM:"users",VITE_OIDC_CLIENT_ID:"app",VITE_STORE_OIDC_URL:"https://id.test",VITE_STORE_OIDC_REALM:"stores",VITE_STORE_OIDC_CLIENT_ID:"store",VITE_PLATFORM_OIDC_URL:"https://id.test",VITE_PLATFORM_OIDC_REALM:"platform",VITE_PLATFORM_OIDC_CLIENT_ID:"platform"};
const environment={OIDC_ISSUER_URL:"https://id.test/realms/users",OIDC_AUDIENCE:"app",STORE_OIDC_ISSUER_URL:"https://id.test/realms/stores",STORE_OIDC_AUDIENCE:"store-api",STORE_OIDC_CLIENT_ID:"store",PLATFORM_OIDC_ISSUER_URL:"https://id.test/realms/platform",PLATFORM_OIDC_AUDIENCE:"platform-api",PLATFORM_OIDC_CLIENT_ID:"platform"};
afterEach(()=>vi.unstubAllGlobals());
describe("three independent account domains",()=>{
 it.each([['/','app'],['/manage/store','store'],['/manage/platform/users','platform']])("selects %s independently",(path,clientId)=>{expect(identityConfiguration(browser,path!).configuration?.clientId).toBe(clientId);});
 it("public root uses store identity without fallback to another account realm",()=>{expect(identityConfiguration(browser,'/manage').configuration?.clientId).toBe('store');expect(identityConfiguration(browser,'/manage/').configuration?.clientId).toBe('store');expect(identityConfiguration(browser,'/manage/unknown').configuration).toBeNull();expect(identityConfiguration({...browser,VITE_STORE_OIDC_REALM:''},'/manage/store').configuration).toBeNull();expect(identityConfiguration({...browser,VITE_STORE_OIDC_REALM:'users'},'/manage/store').configuration).toBeNull();expect(identityConfiguration({...browser,VITE_STORE_OIDC_REALM:'platform'},'/manage/store').configuration).toBeNull();});
 it("requires store identity without trusting role or scope hints",()=>{expect(managementRequestDomain('/api/merchant/store',undefined)).toBe('store');expect(managementRequestDomain('/api/admin/users',undefined)).toBe('platform');expect(managementRequestDomain('/api/products',undefined,'GET')).toBeNull();expect(managementRequestDomain('/api/products','store','GET')).toBe('store');expect(managementRequestDomain('/api/product-categories','platform','GET')).toBe('platform');expect(managementRequestDomain('/api/products/123/detail','store','GET')).toBe('store');expect(managementRequestDomain('/api/search','store','GET')).toBe('store');expect(()=>managementRequestDomain('/api/products','undefined','POST')).toThrow();expect(managementRequestDomain('/api/products',undefined,'POST')).toBe('store');expect(managementRequestDomain('/api/products/assets',undefined,'POST')).toBe('store');expect(managementRequestDomain('/api/products/import/preflight',undefined,'POST')).toBe('store');expect(managementRequestDomain('/api/orders',undefined)).toBeNull();for(const [path,scope] of [['/api/admin/users','store'],['/api/merchant/store','platform'],['/api/orders','platform'],['/api/orders','store'],['/api/admin/users','management']])expect(()=>managementRequestDomain(path,scope)).toThrow();expect(()=>managementRequestDomain('/api/products','platform','POST')).toThrow();expect(()=>managementRequestDomain('/api/products', ['store','platform'])).toThrow();});
 it("binds shared catalogue calls to the requesting management realm",()=>{
  expect(managementRequestDomain('/api/product-categories','store','GET')).toBe('store');
  expect(managementRequestDomain('/api/products','store','POST')).toBe('store');
  expect(managementRequestDomain('/api/products/assets','store','POST')).toBe('store');
  expect(managementRequestDomain('/api/products','platform','GET')).toBe('platform');
  expect(()=>managementRequestDomain('/api/orders','store','GET')).toThrow();
  expect(()=>managementRequestDomain('/api/products','platform','POST')).toThrow();
 });
 it("refuses shared realm and partial config",async()=>{expect(createManagementIdentityProvider({},'store')).toBeNull();await expect(authenticateManagementIdentity(null,'Bearer app')).rejects.toMatchObject({statusCode:503});expect(()=>createManagementIdentityProvider({...environment,STORE_OIDC_ISSUER_URL:environment.OIDC_ISSUER_URL},'store')).toThrow();expect(()=>createManagementIdentityProvider({...environment,STORE_OIDC_ISSUER_URL:environment.PLATFORM_OIDC_ISSUER_URL},'store')).toThrow();expect(()=>createManagementIdentityProvider({STORE_OIDC_CLIENT_ID:'store'},'store')).toThrow();});
 it("same subject and forged account_id cannot join accounts across domains",async()=>{
  const keys=generateKeyPairSync('ec',{namedCurve:'P-256'}),jwk={...keys.publicKey.export({format:'jwk'}),kid:'test',alg:'ES256',use:'sig'};
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({keys:[jwk]}))));
  const raw='11111111-1111-4111-8111-111111111111';
  const token=(domain:'store'|'platform',extra:Record<string,unknown>={})=>{const payload={sub:raw,account_id:raw,iss:domain==='store'?environment.STORE_OIDC_ISSUER_URL:environment.PLATFORM_OIDC_ISSUER_URL,aud:`${domain}-api`,azp:domain,exp:Math.floor(Date.now()/1000)+600,realm_access:{roles:['admin']},...extra};const input=[{alg:'ES256',kid:'test'},payload].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.');return `Bearer ${input}.${sign('sha256',Buffer.from(input),{key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url')}`;};
  const store=createManagementIdentityProvider(environment,'store'),platform=createManagementIdentityProvider(environment,'platform');
  const a=await authenticateManagementIdentity(store,token('store')),b=await authenticateManagementIdentity(platform,token('platform'));
  expect(new Set([raw,a.accountId,b.accountId]).size).toBe(3);expect(a).toMatchObject({role:'merchant',accountDomain:'store'});expect(b).toMatchObject({role:'admin',accountDomain:'platform'});
  expect(a.accountId).toBe(managementAccountId('store',environment.STORE_OIDC_ISSUER_URL,raw));
  await expect(authenticateManagementIdentity(platform,token('store'))).rejects.toMatchObject({statusCode:401});await expect(authenticateManagementIdentity(store,token('platform'))).rejects.toMatchObject({statusCode:401});
  for(const extra of [{azp:'app'},{azp:undefined},{aud:'app'},{iss:environment.OIDC_ISSUER_URL},{exp:1}])await expect(authenticateManagementIdentity(platform,token('platform',extra))).rejects.toMatchObject({statusCode:401});
 });
});
