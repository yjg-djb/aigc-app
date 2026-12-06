import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {designerOrderIntentsMigrations} from "../../server/candidates/designer-order-intents-migrations.ts";
import {managementAccountId} from "../../server/context/management-account.ts";
import {installOrderReviewsSchema} from "../../server/storage/postgres/order-reviews-schema.ts";

export async function accountingFixture(adminUrl){
  const source=new URL(adminUrl);assert.equal(source.hostname,"127.0.0.1");assert.equal(source.pathname,"/postgres");
  const tag=randomBytes(5).toString("hex"),name="paytest_"+tag,role="payrun_"+tag,password=randomBytes(32).toString("hex");
  const admin=createPostgresDatabase({connectionString:adminUrl}),buyer=randomUUID(),peer=randomUUID(),store=randomUUID(),manager=randomUUID();
  const issuer="https://consumer.fixture.test",platformIssuer="https://platform.fixture.test",managerId=managementAccountId("platform",platformIssuer,manager);
  const webRole="payweb_"+tag,webPassword=randomBytes(32).toString("hex");
  const managementRole="bookread_"+tag;
  let managementCreated=false;
  let db,created=false,roleCreated=false,webCreated=false;
  async function close(){
    try{await db?.close();if(created)await admin.query("drop database "+name+" with (force)");if(roleCreated)await admin.query("drop role "+role);if(webCreated)await admin.query("drop role "+webRole);if(managementCreated)await admin.query("drop role "+managementRole);}finally{await admin.close();}
  }
  try{
    await admin.query("create database "+name);created=true;
    await admin.query("create role "+role+" login nosuperuser nobypassrls password '"+password+"'");roleCreated=true;
    await admin.query("create role "+webRole+" login nosuperuser nobypassrls password '"+webPassword+"'");webCreated=true;
    const target=new URL(source);target.pathname="/"+name;
    db=createPostgresDatabase({connectionString:target.href});target.username=role;target.password=password;
    for(const file of ["0002_creative_profiles.sql","0003_durable_creative_tasks.sql","0005_model_invocation_allowances.sql"])
      await db.query(readFileSync("ido-ai-engine/backend/migrations/"+file,"utf8").replaceAll("\r\n","\n"));
    await applyPostgresMigrations(db,designerOrderIntentsMigrations);
    await db.query("revoke create on schema public from public");
    for(const file of ["install-alipay-runtime.sql","install-finance-materialization.sql"]){
      const sql=readFileSync("ops/consumer-web-runtime-20261206/"+file,"utf8").replaceAll("\r\n","\n")
        .replace(/^\\set ON_ERROR_STOP on\n/u,"").replaceAll("\\gset",";")
        .replaceAll(":'expected_db'","'"+name+"'").replaceAll(":'payment_role'","'"+role+"'").replaceAll(':"payment_role"','"'+role+'"');
      // psql's gexec executes the SQL string returned from the preceding SELECT.
      const parsed=sql.replace(/^SELECT (format\(.*\)) \\gexec$/gmu,(_m,statement)=>"DO $psql$ BEGIN EXECUTE "+statement+"; END $psql$;");
      assert.ok(!parsed.includes("\\g"));await db.query(parsed);
    }
    await db.query("insert into profiles(id,identity_issuer,identity_subject,account_domain,display_name) values($1::uuid,$2,($1::uuid)::text,'consumer','Owner'),($3::uuid,$2,($3::uuid)::text,'consumer','Peer'),($4,$5,$6,'platform','Finance')",[buyer,issuer,peer,managerId,platformIssuer,manager]);
    await db.query("insert into management_accounts(id,account_domain,identity_subject,identity_issuer,display_name) values($1,'platform',$2,$3,'Finance')",[managerId,manager,platformIssuer]);
    await db.query("insert into account_roles(user_id,role,active,source) values($1,'admin',true,'synthetic')",[managerId]);
    for(const perm of ["order_operator","finance_operator"])await db.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$1,'synthetic')",[managerId,perm]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Synthetic',$3,'merchant','active',now()+interval '1 year')",[store,buyer,"s-"+tag]);
    async function order(){
      const id=randomUUID(),fulfillment=randomUUID(),product=randomUUID(),variant=randomUUID(),version=randomUUID(),item=randomUUID();
      await db.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at) values($1,$2,$3,'pending_payment','unpaid',100,100,'CNY',$4,$5,now()+interval '30 minutes')",[id,"PAY-"+id,buyer,randomUUID(),"c".repeat(64)]);
      await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic','pending_payment',100)",[fulfillment,id,store]);
      await db.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status) values($1,$2,$3,'Product','contract',100,$4,'active')",[product,store,product,version]);
      await db.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1,$2,'Variant',$3,100,$4,10)",[variant,product,variant,version]);
      await db.query("insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,$5,$6,'Product',$7,100,1,100,$8)",[item,id,fulfillment,product,variant,store,item,version]);
      return {id,fulfillment,variant};
    }
    async function refund(order){const id=randomUUID();
      await db.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount) values($1,$2,$3,$4,$5,$6,'cancel_refund','approved_pending_refund','synthetic','Synthetic',100,100)",[id,"SALE-"+id,order.id,order.fulfillment,buyer,store]);return id;}
    const ordinaryWeb=new URL(target);ordinaryWeb.username=webRole;ordinaryWeb.password=webPassword;
    async function managementLogin(){
      const secret=randomBytes(32).toString("hex");
      await admin.query("create role "+managementRole+" login nosuperuser nobypassrls nocreatedb nocreaterole password '"+secret+"'");
      managementCreated=true;
      await installOrderReviewsSchema(db,{grantRole:webRole});
      const sql=readFileSync("ops/consumer-web-runtime-20261206/install-management-book-reads.sql","utf8")
        .replaceAll("\r\n","\n").replace(/^\\set ON_ERROR_STOP on\n/u,"").replaceAll("\\gset",";")
        .replaceAll(":'expected_db'","'"+name+"'").replaceAll(":'management_role'","'"+managementRole+"'")
        .replaceAll(':"management_role"','"'+managementRole+'"').replaceAll(':"web_role"','"'+webRole+'"');
      await db.query(sql);
      const url=new URL(target);url.username=managementRole;url.password=secret;
      return {role:managementRole,dsn:url.href};
    }
    return {db,tag,name,role,webRole,webDsn:ordinaryWeb.href,dsn:target.href,buyer,peer,manager,managerId,issuer,platformIssuer,order,refund,managementLogin,close};
  }catch(error){await close();throw error;}
}
