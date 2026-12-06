import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPublicCatalogRoutes } from "../../server/api/routes/public-catalog-routes.ts";
import { initializeRequestContext,send,sendError } from "../../server/api/http.mjs";
import { createPublicCatalogService } from "../../server/orchestration/public-catalog-service.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";
import { installPublicCatalogRuntime } from "../../server/storage/postgres/public-catalog-runtime-schema.ts";
import { agentAppResourceFixture } from "./agent-app-resources.ts";
import { createJwtIdentityProvider } from "../../server/engines/identity-provider.ts";
import type { checkLimitedDraftReviewPaths } from "./limited-drafts-reviews.ts";

export async function checkPublicCatalog(owner:Database,web:Database,shared:Awaited<ReturnType<typeof checkLimitedDraftReviewPaths>>,name:string,role:string) {
  const prior=process.env.WEB_CONSUMER_IDENTITY_SYNC;
  process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
  const server=createServer(),session=agentAppResourceFixture("postgresql://fixture@127.0.0.1/synthetic");
  try {
    const api=createPublicCatalogService(createPostgresCatalogReadRepository(web)),route=createPublicCatalogRoutes(api,send);
    await expect(api.listCategories(null,"10")).rejects.toMatchObject({code:"42P01"});
    await installPublicCatalogRuntime(owner,name,role);await installPublicCatalogRuntime(owner,name,role);
    const brand=randomUUID(),license=randomUUID(),published=randomUUID(),hidden=randomUUID(),market=randomUUID(),copy="Guarded Marketplace",secret="private/licenses/receipt-do-not-expose.pdf";
    await owner.query("insert into policy_governance_resources(id,resource_type,status,payload,created_by) values($1,'brand','active',$2,$3),($4,'ip_license','active',$5,$3)",[brand,JSON.stringify({name:"Public brand",owner_entity_name:"Owner",owner_store_id:shared.store}),shared.author,license,JSON.stringify({brand_id:brand,ip_name:"Licensed catalog image",licensee_store_id:shared.store,channels:["marketplace"],category_ids:[shared.category],starts_at:"2020-01-01T00:00:00.000Z",expires_at:"2099-01-01T00:00:00.000Z",evidence_object_path:secret})]);
    await owner.query("insert into products(id,store_id,category_id,brand_id,ip_license_id,name,category,base_price,status) values($1,$2,$3,$4,$5,$6,'test',7,'active'),($7,$2,$3,null,null,$6,'test',17,'draft')",[published,shared.store,shared.category,brand,license,copy,hidden]);
    await owner.query("insert into market_experience_versions(id,version_no,label,status,layout,effective_from,published_at) values($1,849911,$2,'published','{}',now()-interval '2 hours',now()-interval '1 hour')",[market,copy]);
    await owner.query("insert into market_experience_items(id,version_id,item_key,item_type,sort_order,store_id,title,is_enabled) values(gen_random_uuid(),$1,'live-store','store',1,$2,$3,true)",[market,shared.store,copy]);
    await owner.query("update profiles set display_name='Discover Frozen Creator' where id=$1",[shared.stranger]);
    await owner.query("update profiles set display_name='Discover Visible Creator' where id=$1",[shared.author]);
    await owner.query("insert into account_preferences(user_id,discoverable_profile) values($1,false) on conflict(user_id) do update set discoverable_profile=false",[shared.stranger]);
    await owner.query("insert into creation_projects(id,user_id,public_title,public_body,content_kind,publication_status,moderation_status,visibility,published_at) values(gen_random_uuid(),$1,'Shared story','visible story','design','published','active','public',now()),(gen_random_uuid(),$2,'Second story','visible story','design','published','active','public',now())",[shared.author,shared.stranger]);
    server.on("request",(req,res)=>{initializeRequestContext(req,res);void route({req,res,url:new URL(req.url??"/","http://127.0.0.1")}).then(handled=>{if(!handled)res.writeHead(404).end();}).catch(error=>sendError(res,error));});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const base="http://127.0.0.1:"+(server.address() as AddressInfo).port;
    const authenticated="Bearer "+session.token(shared.author);
    const authority=createJwtIdentityProvider({issuer:session.environment.OIDC_ISSUER_URL!,audience:session.environment.OIDC_AUDIENCE!,jwksUrl:session.environment.OIDC_JWKS_URL!,fetch:session.transports.identity});
    expect((await authority.authenticate(authenticated)).accountId).toBe(shared.author);
    for(const headers of [{}, {authorization:authenticated}] as HeadersInit[]){
      const request=(path:string)=>fetch(base+path,{headers});
      for(const [path,expected] of [["/api/product-categories?limit=50",shared.category],["/api/products?limit=50",published],["/api/products/"+published+"/detail",published],["/api/search?q=Guarded&type=product",published],["/api/market/experience",market],["/api/search?q=Discover&type=creator",shared.author],["/api/search?q=Second&type=content","Second story"]]) {
        const response=await request(path),body=await response.text();expect(response.status,path+" "+body).toBe(200);
        expect(body,path).toContain(expected);expect(body,path).not.toContain(hidden);expect(body,path).not.toContain(secret);expect(body,path).not.toContain(shared.stranger);
      }
      expect((await request("/api/products/"+hidden+"/detail")).status).toBe(404);
    }
    await owner.query("update policy_governance_resources set status='revoked' where id=$1",[license]);
    expect((await fetch(base+"/api/products/"+published+"/detail")).status).toBe(404);
    expect(await (await fetch(base+"/api/search?q=Guarded&type=product")).text()).not.toContain(published);
    await expect(web.query("select payload from public.policy_governance_resources limit 0")).rejects.toMatchObject({code:"42501"});
    await expect(web.query("select identity_subject from ido_public_catalog.profiles")).rejects.toMatchObject({code:"42703"});
    expect((await web.query("select id from ido_public_catalog.profiles where id=$1",[shared.stranger])).rows).toHaveLength(0);
    expect((await web.query("select user_id from ido_public_catalog.creation_projects where public_title='Second story'")).rows).toEqual([{user_id:null}]);
    await installPublicCatalogRuntime(owner,name,role,true);
    expect((await owner.query("select count(*)::int n from market_experience_items where version_id=$1",[market])).rows).toEqual([{n:1}]);
  } finally {
    session.close();if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
    if(prior===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=prior;
  }
}

