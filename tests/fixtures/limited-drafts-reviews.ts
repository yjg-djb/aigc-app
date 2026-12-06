import { managementAccountId } from "../../server/context/management-account.ts";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import { createPostgresOrderReviewsRepository } from "../../server/storage/postgres/order-reviews-repository.ts";
import { installOrderReviewsSchema } from "../../server/storage/postgres/order-reviews-schema.ts";
import { installDeletionRuntime } from "../../server/storage/postgres/account-deletion-runtime-schema.ts";

export async function checkLimitedDraftReviewPaths(owner: Database, app: Database, name:string, role:string,worker:string,agent:string) {
  if(![name,role,worker,agent].every(x=>/^[a-z_][a-z0-9_]+$/.test(x)))throw Error("Unsafe fixture name");
  await installOrderReviewsSchema(owner,{grantRole:role});
  async function install(file:string) {
    const script=(await readFile("ops/consumer-web-runtime-20261206/"+file,"utf8")).replaceAll("\r\n","\n")
      .replace(/^\\set ON_ERROR_STOP on\n/,"").replaceAll("\\gset",";")
      .replaceAll(":'expected_db'","'"+name+"'").replaceAll(":'web_role'","'"+role+"'").replaceAll(':"web_role"','"'+role+'"');
    await owner.query(script);
  }
  await install("install-web-consumer-identity.sql");await install("install-web-read-paths.sql");
  await install("install-web-drafts-reviews.sql");await install("install-web-drafts-reviews.sql");
  await installDeletionRuntime(owner,name,role,worker,agent);
  const principal=(accountId:string)=>({accountId,subject:accountId,issuer:"https://release.invalid/realms/app",email:null,displayName:"Fixture",avatarUrl:null,role:"consumer" as const,assuranceLevel:"aal1" as const,authenticationMethods:[]});
  const author=randomUUID(),stranger=randomUUID(),managementSubject=randomUUID(),managementIssuer="https://release.invalid/realms/platform";
  const moderator=managementAccountId("platform",managementIssuer,managementSubject);
  const community=createPostgresContentRepository(app);
  const reviews=createPostgresOrderReviewsRepository(app);
  for(const id of [author,stranger])await community.ensurePrincipal(principal(id));
  const input={title:"private draft",product_id:null,payload:{story:"version zero"}},key=randomUUID();
  const initial=await community.saveCreation(author,input,key,contentFingerprint(input));
  const id=String(initial.item.id);
  expect((await community.listCreations(author,null,20)).items.map(row=>row.id)).toContain(id);
  expect((await community.getOwnedCreation(author,id))?.id).toBe(id);
  expect(await community.getOwnedCreation(stranger,id)).toBeNull();
  const update={title:"my edited draft",body:"private updated story",expectedVersion:0,relatedProductIds:null};
  const editKey=randomUUID(),fingerprint=contentFingerprint(update);
  expect((await community.updateCreation(author,id,update,editKey,fingerprint)).item).toMatchObject({visibility:"private",publication_status:"draft",publication_version:1,body:update.body});
  expect((await community.updateCreation(author,id,update,editKey,fingerprint)).replayed).toBe(true);
  await expect(community.updateCreation(author,id,{...update,body:"different"},editKey,contentFingerprint("changed"))).rejects.toMatchObject({statusCode:409});
  await expect(community.updateCreation(stranger,id,update,randomUUID(),fingerprint)).rejects.toMatchObject({statusCode:404});
  await expect(app.query("select metadata from public.content_publication_events")).rejects.toMatchObject({code:"42501"});
  await app.run(async tx=>{
    await tx.query("select set_config('app.account_id',$1,true)",[stranger]);
    expect((await tx.query("select metadata from ido_consumer_writes.draft_edits where creation_id=$1",[id])).rows).toHaveLength(0);
  });
  const material=randomUUID(),url="https://fixture.invalid/"+material;
  await owner.query(`insert into creative_materials(id,owner_id,name,content_type,byte_length,md5,sha256,object_key,public_url,state,idempotency_key,fingerprint)
    values($1,$2,'Fixture','image/png',256,repeat('a',32),repeat('b',64),$3,$4,'ready',gen_random_uuid(),repeat('c',64))`,[material,author,"local/"+material,url]);
  const attached={title:"with cover",product_id:null,payload:{materialIds:[material]}};
  expect((await community.saveCreation(author,attached,randomUUID(),contentFingerprint(attached))).item.cover_asset_ref).toBe(url);
  await expect(community.saveCreation(stranger,attached,randomUUID(),contentFingerprint(attached))).rejects.toMatchObject({statusCode:404});
  const order=randomUUID(),item=randomUUID(),fulfillment=randomUUID(),store=randomUUID(),product=randomUUID(),category=randomUUID();
  await owner.query("insert into public.product_categories(id,name,slug,allows_products,status) values($1,'test',$2,true,'active')",[category,"draft-"+category]);
  await owner.query("insert into public.stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture',$3,'merchant','active',now()+interval '1 year')",[store,stranger,"fixture-"+store]);
  await owner.query("insert into public.products(id,store_id,category_id,sku,name,category,base_price,status) values($1,$2,$3,$4,'Fixture','test',10,'active')",[product,store,category,"fixture-"+product]);
  await owner.query("insert into public.orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,completed_at) values($1,$2,$3,'completed','paid',10,10,gen_random_uuid(),repeat('a',64),now())",[order,"order-"+order,author]);
  await owner.query("insert into public.order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Fixture','completed',10)",[fulfillment,order,store]);
  await owner.query("insert into public.order_items(id,order_id,fulfillment_id,product_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,$5,'Fixture','fixture',10,1,10,gen_random_uuid())",[item,order,fulfillment,product,store]);
  const linked={...update,expectedVersion:1,relatedProductIds:[product]};
  expect((await community.updateCreation(author,id,linked,randomUUID(),contentFingerprint(linked))).item.related_product_ids).toEqual([product]);
  const stale={...update,expectedVersion:2,relatedProductIds:[randomUUID()]};
  await expect(community.updateCreation(author,id,stale,randomUUID(),contentFingerprint(stale))).rejects.toMatchObject({statusCode:409});
  const page={cursor:null,orderId:order,limit:10};
  expect((await reviews.listPending(author,page)).items).toHaveLength(1);
  expect((await reviews.listPending(stranger,page)).items).toHaveLength(0);
  const review={orderItemId:item,rating:5,body:"Pending internal moderation",anonymous:true},reviewKey=randomUUID(),fp=contentFingerprint(review);
  const submitted=await reviews.createReview(author,order,review,reviewKey,fp,"review");
  expect(submitted.item).toMatchObject({reviewer_name:"匿名买家",status:"pending_review"});
  expect((await reviews.createReview(author,order,review,reviewKey,fp,"review")).replayed).toBe(true);
  await expect(reviews.createReview(stranger,order,review,randomUUID(),fp,"allow")).rejects.toMatchObject({statusCode:404});
  expect((await reviews.listSubmitted(author,page)).items.map(row=>row.id)).toContain(submitted.item.id);
  expect((await reviews.listSubmitted(stranger,page)).items).toHaveLength(0);
  for(const table of ["order_items","order_fulfillments","product_reviews"]) {
    await expect(app.query("select * from public."+table+" limit 0")).rejects.toMatchObject({code:"42501"});
  }
  expect((await app.query("select id from ido_consumer_writes.visible_reviews where id=$1",[submitted.item.id])).rows).toHaveLength(0);
  await owner.query("insert into public.profiles(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Reviewer')",[moderator,managementIssuer,managementSubject]);
  await owner.query("insert into public.management_accounts(id,account_domain,identity_issuer,identity_subject,display_name) values($1,'platform',$2,$3,'Reviewer')",[moderator,managementIssuer,managementSubject]);
  await owner.query("insert into public.platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'content_moderator','active',$1,'Test only')",[moderator]);
  const queue={status:"pending_review" as const,cursor:null,limit:10};
  expect((await reviews.listModerationQueue!(stranger,queue)).items).toHaveLength(0);
  expect((await reviews.listModerationQueue!(moderator,queue)).items.map(x=>x.id)).toContain(submitted.item.id);
  await expect(reviews.moderateReview!(stranger,submitted.item.id,"approve","Fixture",randomUUID(),fp)).rejects.toMatchObject({statusCode:403});
  expect((await reviews.moderateReview!(moderator,submitted.item.id,"approve","Fixture",randomUUID(),fp)).item.status).toBe("active");
  expect((await app.query("select id from ido_consumer_writes.visible_reviews where id=$1",[submitted.item.id])).rows).toHaveLength(1);
  expect((await owner.query("select action from public.platform_admin_audit_events where resource_id=$1",[submitted.item.id])).rows).toMatchObject([{action:"order_review.approve"}]);
  return {author,stranger,moderator,managementSubject,managementIssuer,store,product,category,order,fulfillment,reviewId:submitted.item.id};
}
