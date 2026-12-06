import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";

const root = process.cwd();
const imp = path => import(pathToFileURL(resolve(root,path)).href);
const {createPostgresDatabase} = await imp("server/storage/postgres/database.ts");
const {createPostgresAccountRepository} = await imp("server/storage/postgres/account-repository.ts");
const {createAccountService} = await imp("server/orchestration/account-service.ts");
const {createPostgresCommerceRepository} = await imp("server/storage/postgres/commerce-repository.ts");
const {createCommerceService} = await imp("server/orchestration/commerce-service.ts");
const {createPostgresContentRepository} = await imp("server/storage/postgres/content-community-repository.ts");
const {createContentRecommendationRepository} = await imp("server/storage/postgres/content-recommendation-repository.ts");
const adminUrl = new URL(process.env.DATABASE_URL);
assert.equal(adminUrl.hostname,"127.0.0.1");
assert.equal(adminUrl.username,"postgres");
assert.equal(adminUrl.pathname,"/ido_web_contract");
const open = (url,name) => createPostgresDatabase({connectionString:url.href,applicationName:name,maxConnections:2});
const owner = open(adminUrl,"contract-owner");
const secret = randomUUID().replaceAll("-","");
await owner.query("ALTER ROLE web_probe PASSWORD '"+secret+"'");
const runtimeUrl = new URL(adminUrl);
runtimeUrl.username = "web_probe";
runtimeUrl.password = secret;
const app = open(runtimeUrl,"contract-web");
process.env.WEB_CONSUMER_IDENTITY_SYNC = "restricted-v1";
const repo = createPostgresAccountRepository(app);
const account = createAccountService(repo);
const commerce = createCommerceService(createPostgresCommerceRepository(app));
const community = createPostgresContentRepository(app);
const recommendations = createContentRecommendationRepository(app);
const user = (name) => { const accountId=randomUUID(); return { accountId,subject:"test-"+accountId,issuer:"https://issuer.synthetic.invalid/consumer",role:"consumer",
  email:null,displayName:name,avatarUrl:null,assuranceLevel:"aal1",authenticationMethods:[] }; };
const buyer=user("Buyer"), peer=user("Peer");
const product=randomUUID(), work=randomUUID();
const results=[];
async function check(name,action) {
  try{await action(); results.push({name,pass:true});}catch(error){results.push({name,pass:false,code:error.code??error.name,message:String(error.message).split("\n")[0].slice(0,185)});}
}
try {
  await check("real login, ordinary database role",async()=>{
    const row=(await app.query("select current_user=session_user and current_user='web_probe' and not rolsuper and not rolbypassrls ordinary from pg_roles where rolname=current_user")).rows[0];
    assert.equal(row.ordinary,true);
  });
  await check("first authenticated account center creates basic consumer, preferences and initial credits",async()=>{
    const center=await account.getCenter(buyer); assert.equal(center.account_id,buyer.accountId);assert.equal(center.preferences.personalized_recommendations,true);
    assert.deepEqual((await owner.query("select role,active from public.account_roles where user_id=$1",[buyer.accountId])).rows,[{role:"consumer",active:true}]);
    assert.equal((await owner.query("select 1 from public.ai_credit_accounts where user_id=$1",[buyer.accountId])).rowCount,1);
  });
  await check("ordinary login repeat preserves credit and own chosen display name",async()=>{
    await owner.query("update public.ai_credit_accounts set available_credits=17 where user_id=$1",[buyer.accountId]);
    const center=await account.getCenter({...buyer,displayName:"New token label"});
    assert.equal(center.profile.display_name,"Buyer");
    assert.equal((await owner.query("select available_credits n from public.ai_credit_accounts where user_id=$1",[buyer.accountId])).rows[0].n,17);
  });
  await check("peer role and profile unchanged by consumer login",async()=>{
    await account.getCenter(peer);
    await owner.query("insert into public.account_roles(user_id,role,active,source) values($1,'merchant',true,'identity_provider'),($1,'admin',false,'identity_provider')",[peer.accountId]);
    const snapshot = async()=> (await owner.query("select (select jsonb_agg(to_jsonb(a) order by role) from public.account_roles a where user_id=$1) roles,(select to_jsonb(p) from public.profiles p where id=$1) profile",[peer.accountId])).rows;
    const before=await snapshot();
    await account.getCenter(buyer);
    assert.deepEqual(await snapshot(),before);
    await account.getCenter(peer);
    assert.deepEqual((await owner.query("select role,active from public.account_roles where user_id=$1 order by role",[peer.accountId])).rows,[{role:"admin",active:false},{role:"consumer",active:true},{role:"merchant",active:true}]);
  });
  await check("consumer cannot use platform, store, or admin principal here",async()=>{
    for(const [role,accountDomain] of [["admin","platform"],["merchant","store"],["admin","consumer"]])
      await assert.rejects(()=>repo.ensureIdentity({...buyer,role,accountDomain}),e=>e.code==="ACCOUNT_CONSUMER_REQUIRED");
  });
  await check("existing binding rejects changed subject, issuer, and competing account",async()=>{
    for(const principal of [{...buyer,subject:"changed"}, {...buyer,issuer:buyer.issuer+"/other"}, {...buyer,accountId:peer.accountId}])
      await assert.rejects(()=>repo.ensureIdentity(principal),e=>e.code==="ACCOUNT_IDENTITY_CONFLICT");
  });
  await check("terminal consumer is never reprovisioned; empty legacy bindings require explicit review",async()=>{
    const old=user("Terminal"),legacy=user("Legacy");
    await repo.ensureIdentity(old);
    await owner.query("update public.profiles set account_status='deleted',email=null,avatar_url=null where id=$1",[old.accountId]);
    await owner.query("delete from public.account_roles where user_id=$1",[old.accountId]);
    await owner.query("delete from public.ai_credit_accounts where user_id=$1",[old.accountId]);
    await repo.ensureIdentity({...old,email:"should-not-restore@synthetic.invalid"});
    await assert.rejects(()=>commerce.listCart(old),e=>e.code==="ACCOUNT_INACTIVE");
    assert.equal((await owner.query("select 1 from public.account_roles where user_id=$1",[old.accountId])).rowCount,0);
    assert.equal((await owner.query("select 1 from public.ai_credit_accounts where user_id=$1",[old.accountId])).rowCount,0);
    assert.equal((await owner.query("select email from public.profiles where id=$1",[old.accountId])).rows[0].email,null);
    await owner.query("insert into public.profiles(id,display_name) values($1,'legacy')",[legacy.accountId]);
    await assert.rejects(()=>repo.ensureIdentity(legacy),e=>e.code==="ACCOUNT_IDENTITY_CONFLICT");
  });
  await check("no raw grants to appoint roles, rebind identities, allocate credits or use native auth",async()=>{
    const result=await app.query(`select has_any_column_privilege(current_user,'public.account_roles','INSERT,UPDATE')
       or has_table_privilege(current_user,'public.account_roles','DELETE,TRUNCATE')
       or has_any_column_privilege(current_user,'public.profiles','INSERT,UPDATE')
       or has_any_column_privilege(current_user,'public.ai_credit_accounts','INSERT,UPDATE')
       or exists(select 1 from pg_class c where relname like 'mobile_auth_%' and relkind='r' and has_any_column_privilege(current_user,c.oid,'SELECT,UPDATE,INSERT')) unwanted`);
    assert.equal(result.rows[0].unwanted,false);
  });
  await check("direct call with a different account fails and session context clears on release",async()=>{
    await assert.rejects(()=>app.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true),set_config('app.identity_issuer',$2,true),set_config('app.identity_subject',$3,true)",[buyer.accountId,buyer.issuer,buyer.subject]);
      await tx.query("select ido_consumer_identity.synchronize($1,$2,$3,null,'X',null,false,false)",[peer.accountId,buyer.issuer,buyer.subject]); }),e=>e.code==="28000");
    assert.equal((await app.query("select 1 from ido_consumer_identity.own_profile()")).rowCount,0);
  });
  await check("authenticated cart reads only its own row",async()=>{
    const category=randomUUID(),store=randomUUID();
    await owner.query("insert into product_categories(id,name,slug,allows_products,status) values($1,'Synthetic',$2,true,'active')",[category,"fixture-"+category]);
    await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture',$3,'merchant','active',now()+interval '1 year')",[store,peer.accountId,"fixture-"+store]);
    await owner.query("insert into products(id,store_id,category_id,sku,name,category,base_price,status) values($1,$2,$3,$4,'Fixture','Synthetic',10,'active')",[product,store,category,"fixture-"+product]);
    await owner.query("insert into cart_items(user_id,product_id,quantity) values($1,$2,2)",[buyer.accountId,product]);
    assert.equal((await commerce.listCart(buyer)).items[0].quantity,2);
    assert.equal((await commerce.listCart(peer)).items.length,0);
  });
  await check("community saved creation projection shows saved published work, excludes third-party private saves",async()=>{
    await owner.query(`insert into public.creation_projects(id,user_id,title,public_title,public_body,content_kind,publication_status,moderation_status,visibility,published_at)
       values($1,$2,'Synthetic work','Synthetic work','Synthetic body','product','published','active','public',now())`,[work,peer.accountId]);
    await owner.query("insert into public.content_reactions(user_id,creation_id,reaction_kind) values($1,$2,'save')",[buyer.accountId,work]);
    const hasWork=items=>items.some(item=>item.id===work);
    assert.equal(hasWork((await community.listSavedCreations(buyer.accountId,null,10)).items),true);
    assert.equal(hasWork((await community.listSavedCreations(peer.accountId,null,10)).items),false);
  });
  await check("public feed contains a published work from another user",async()=>{assert.ok((await community.listFeed(buyer.accountId,null,10)).items.some(w=>w.id===work));});
  await check("own hidden creation and blocked author after real read",async()=>{assert.deepEqual(await community.listViewerBlocks(buyer.accountId),{blocked_author_ids:[],hidden_creation_ids:[]});});
  await check("personalized recommendation using existing eight function grant",async()=>{
    await community.ensurePrincipal(buyer,"recommendation");
    assert.ok((await recommendations.list(buyer.accountId,null,10)).items.some(w=>w.id===work));
  });
  await check("public favorite collection",async()=>{assert.deepEqual((await community.listFavorites(buyer.accountId,null,10)).items,[]);});
  await check("add cart, replay own historical key, reject changed request, preserve other buyer",async()=>{
    const key=randomUUID(), body={productId:product,quantity:3};
    const actual=await commerce.addCart(peer,body,key);
    const replay=await commerce.addCart(peer,body,key);
    assert.equal(actual.replayed,false);assert.equal(replay.replayed,true);
    assert.equal(actual.item.id,replay.item.id);
    assert.equal((await commerce.listCart(peer)).items[0].quantity,3);
    assert.equal((await commerce.listCart(buyer)).items[0].quantity,2);
    await assert.rejects(()=>commerce.addCart(peer,{...body,quantity:4},key),e=>e.code==="COMMERCE_MUTATION_IDEMPOTENCY_CONFLICT");
    const visible=await app.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true)",[buyer.accountId]);
      return tx.query("select 1 from ido_consumer_actions.cart_receipts where idempotency_key=$1",[key]);});
    assert.equal(visible.rowCount,0);
  });
  await check("save and like across authors record once, notify the author once, and reverse correctly",async()=>{
    const actor=user("Collector"); await account.getCenter(actor);
    for(const kind of ["save","like"]){
      const key=randomUUID(),fingerprint="acceptance-"+kind;
      assert.deepEqual((await community.setReaction(actor.accountId,work,kind,true,key,fingerprint)).item,{kind,active:true});
      assert.equal((await community.setReaction(actor.accountId,work,kind,true,key,fingerprint)).replayed,true);
      await assert.rejects(()=>community.setReaction(actor.accountId,work,kind,false,key,"changed"),e=>e.code==="CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT");
      const receipt="content-interaction:"+actor.accountId+":"+key;
      const notice=(await owner.query("select user_id,payload->>'type' kind from public.commerce_outbox where event_key=$1",[receipt+":notification"])).rows;
      assert.deepEqual(notice,[{user_id:peer.accountId,kind:"content_"+kind}]);
      if(kind==="like") assert.equal(Number((await owner.query("select like_count from creation_projects where id=$1",[work])).rows[0].like_count),1);
      const undo=await community.setReaction(actor.accountId,work,kind,false,randomUUID(),fingerprint+"-undo");
      assert.deepEqual(undo.item,{kind,active:false});
    }
    assert.equal(Number((await owner.query("select like_count from creation_projects where id=$1",[work])).rows[0].like_count),0);
  });
  await check("follow, block removes follow, same-key replay, hidden feed exclusion, unhide and unblock",async()=>{
    assert.equal((await community.setFollow(buyer.accountId,peer.accountId,true,randomUUID(),"follow")).item.active,true);
    const blockKey=randomUUID();
    assert.equal((await community.setAuthorBlocked(buyer.accountId,peer.accountId,true,blockKey,"block")).item.active,true);
    assert.equal((await community.setAuthorBlocked(buyer.accountId,peer.accountId,true,blockKey,"block")).replayed,true);
    assert.ok((await community.listViewerBlocks(buyer.accountId)).blocked_author_ids.includes(peer.accountId));
    assert.equal((await owner.query("select 1 from public.content_follows where follower_id=$1 and creator_id=$2",[buyer.accountId,peer.accountId])).rowCount,0);
    assert.equal((await community.listFeed(buyer.accountId,null,20)).items.some(w=>w.id===work),false);
    await community.setAuthorBlocked(buyer.accountId,peer.accountId,false,randomUUID(),"unblock");
    await community.setCreationHidden(buyer.accountId,work,true,randomUUID(),"hide");
    assert.equal((await community.listViewerBlocks(buyer.accountId)).hidden_creation_ids.includes(work),true);
    assert.equal((await community.listFeed(buyer.accountId,null,20)).items.some(w=>w.id===work),false);
    await community.setCreationHidden(buyer.accountId,work,false,randomUUID(),"unhide");
    assert.equal((await community.listFeed(buyer.accountId,null,20)).items.some(w=>w.id===work),true);
    await assert.rejects(()=>community.setFollow(buyer.accountId,buyer.accountId,true,randomUUID(),"bad"),e=>e.code==="CONTENT_FOLLOW_SELF_INVALID");
  });
  await check("Web cannot read raw receipts, change stock, post arbitrary notifications, or update another author's counter",async()=>{
    const row=(await app.query(`select has_any_column_privilege(current_user,'public.commerce_action_idempotency','SELECT,INSERT')
      or has_any_column_privilege(current_user,'public.content_interaction_events','SELECT,INSERT')
      or has_any_column_privilege(current_user,'public.commerce_outbox','INSERT,UPDATE')
      or has_column_privilege(current_user,'public.product_variants','stock','UPDATE')
      or has_column_privilege(current_user,'public.creation_projects','like_count','UPDATE') widened`)).rows[0];
    assert.equal(row.widened,false);
  });
  await check("actual consumer checkout reserves SKU stock once, partitions fulfillments and keeps another buyer isolated",async()=>{
    const buyerOrder=user("Order owner"), outsider=user("Other order owner");
    await account.getCenter(buyerOrder);await account.getCenter(outsider);
    const lineData=[];
    for(const [unit,fee,qty] of [[12,1,2],[25,2,3]]){
      const cat=randomUUID(),store=randomUUID(),pid=randomUUID(),vid=randomUUID(),price=randomUUID();
      const merchant=user("Store owner"); await account.getCenter(merchant);
      await owner.query("insert into product_categories(id,name,slug,allows_products,status) values($1,'Test',$2,true,'active')",[cat,"fixture-"+cat]);
      await owner.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Checkout',$3,'merchant','active',now()+interval '1 year')",[store,merchant.accountId,"fixture-"+store]);
      await owner.query("insert into products(id,store_id,category_id,sku,name,category,price_version,base_price,shipping_fee,status) values($1,$2,$3,$4,'Checkout','Test',$5,$6,$7,'active')",[pid,store,cat,"sku-"+pid,price,unit,fee]);
      await owner.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock,low_stock_threshold) values($1,$2,'One',$3,$4,$5,10,1)",[vid,pid,"sku-"+vid,unit,price]);
      await commerce.addCart(buyerOrder,{productId:pid,variantId:vid,quantity:qty},randomUUID());
      lineData.push({product_id:pid,variant_id:vid,expected_price_version:price,quantity:qty,customization:{}});
    }
    const cart=await commerce.listCart(buyerOrder);
    const checkout={items:lineData,expected_cart_version:cart.cart_version,note:"fixture"};
    const key=randomUUID();
    const committed=await commerce.createOrder(buyerOrder,checkout,key);
    assert.equal(committed.replayed,false); assert.equal(committed.item.total,102);
    assert.equal(committed.item.order_items.length,2);assert.equal(committed.item.order_fulfillments.length,2);
    const replay=await commerce.createOrder(buyerOrder,checkout,key);
    assert.equal(replay.replayed,true);assert.equal(replay.item.id,committed.item.id);
    assert.equal((await commerce.listCart(buyerOrder)).items.length,0);
    await assert.rejects(()=>commerce.createOrder(buyerOrder,{...checkout,note:"other"},key),e=>e.code==="ORDER_IDEMPOTENCY_CONFLICT");
    const id=committed.item.id;
    assert.equal((await commerce.getOrderByIdempotencyKey(buyerOrder,key)).id,id);
    assert.equal((await commerce.getOrder(buyerOrder,id)).id,id);
    assert.ok((await commerce.listOrders(buyerOrder,null,10)).items.some(item=>item.id===id));
    assert.equal((await commerce.listOrders(outsider,null,10)).items.some(item=>item.id===id),false);
    await assert.rejects(()=>commerce.getOrder(outsider,id),e=>e.code==="ORDER_NOT_FOUND");
    const scoped=await app.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true)",[outsider.accountId]);return tx.query("select (select count(*) from ido_consumer_checkout.order_items where order_id=$1)::int lines,(select count(*) from ido_consumer_checkout.order_fulfillments where order_id=$1)::int deliveries",[id]);});
    assert.deepEqual(scoped.rows,[{lines:0,deliveries:0}]);
    assert.equal((await owner.query("select count(*)::int n from inventory_movements where reference_id=$1 and source='checkout'",[id])).rows[0].n,2);
    for(const line of lineData){assert.equal((await owner.query("select stock from product_variants where id=$1",[line.variant_id])).rows[0].stock,10-line.quantity);}
    const first=lineData[0];
    await commerce.addCart(buyerOrder,{productId:first.product_id,variantId:first.variant_id,quantity:1},randomUUID());
    const newCart=await commerce.listCart(buyerOrder);
    await owner.query("update product_variants set stock=0 where id=$1",[first.variant_id]);
    await assert.rejects(()=>commerce.createOrder(buyerOrder,{items:[{...first,quantity:1}],expected_cart_version:newCart.cart_version},randomUUID()),e=>e.code==="CHECKOUT_STOCK_SHORTAGE");
    assert.equal((await commerce.listCart(buyerOrder)).items.length,1);
    assert.equal((await owner.query("select count(*)::int n from orders where user_id=$1",[buyerOrder.accountId])).rows[0].n,1);
    await owner.query("update orders set payment_due_at=now()-interval '1 minute' where id=$1",[id]);
    assert.equal((await commerce.getOrder(buyerOrder,id)).status,"cancelled");
    assert.equal((await commerce.getOrder(buyerOrder,id)).status,"cancelled");
    assert.equal((await owner.query("select count(*)::int n from inventory_movements where reference_id=$1 and source='order_expiry'",[id])).rows[0].n,2);
    assert.equal((await owner.query("select count(*)::int n from order_fulfillments where order_id=$1 and status='cancelled'",[id])).rows[0].n,2);
    assert.equal((await owner.query("select count(*)::int n from conversion_funnel_events where source_event_key=$1",["order:"+id+":created"])).rows[0].n,1);
    const left=lineData[1];
    const addressBody={recipient:"Fixture",phone:"13900000000",province:"A",city:"B",district:"C",detail:"D",is_default:true};
    const addrKey=randomUUID(),address=await commerce.createAddress(buyerOrder,addressBody,addrKey);
    const addr=address.item.id, addrPeer=(await commerce.createAddress(outsider,addressBody,randomUUID())).item.id;
    assert.equal((await commerce.createAddress(buyerOrder,addressBody,addrKey)).replayed,true);
    await assert.rejects(()=>commerce.getAddress(outsider,addr),e=>e.code==="ADDRESS_NOT_FOUND");
    await owner.query("update product_variants set stock=1 where id=$1",[left.variant_id]);
    const direct=address=>({source:"direct",address_id:address,items:[{...left,quantity:1}]});
    const races=await Promise.allSettled([
      commerce.createOrder(buyerOrder,direct(addr),randomUUID()),commerce.createOrder(outsider,direct(addrPeer),randomUUID())]);
    assert.equal(races.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(races.find(x=>x.status==="rejected").reason.code,"CHECKOUT_STOCK_SHORTAGE");
    assert.equal((await owner.query("select stock from product_variants where id=$1",[left.variant_id])).rows[0].stock,0);
    const winnerIndex=races.findIndex(x=>x.status==="fulfilled"),winner=[buyerOrder,outsider][winnerIndex];
    const winnerId=races[winnerIndex].value.item.id,pay=randomUUID();
    await owner.query("insert into payments(id,order_id,provider,amount,amount_minor,status) values($1,$2,'alipay',27,2700,'pending')",[pay,winnerId]);
    await owner.query("update orders set payment_due_at=now()-interval '1 minute' where id=$1",[winnerId]);
    await owner.run(async tx=>{
      await tx.query("select id from payments where id=$1 for update",[pay]);
      assert.equal((await commerce.getOrder(winner,winnerId)).status,"pending_payment");
    });
    await owner.query("update payments set status='succeeded' where id=$1",[pay]);
    assert.equal((await commerce.getOrder(winner,winnerId)).status,"pending_payment");
    assert.equal((await owner.query("select stock from product_variants where id=$1",[left.variant_id])).rows[0].stock,0);
    // The mobile checkout uses a durable per-session intent. Commit and reread reuse the same authoritative order.
    await owner.query("update product_variants set stock=4 where id=$1",[left.variant_id]);
    const durableKey=randomUUID(),session=randomUUID(),orderBody=direct(addr);
    const staged=await commerce.prepareOrderSubmissionIntent(buyerOrder,{session_binding_id:session,idempotency_key:durableKey,checkout:orderBody},durableKey);
    assert.equal(staged.item.status,"prepared");
    assert.equal((await commerce.currentOrderSubmissionIntent(buyerOrder,session)).intent.status,"prepared");
    const confirmed=await commerce.commitOrderSubmissionIntent(buyerOrder,durableKey,{session_binding_id:session});
    const reloaded=await commerce.commitOrderSubmissionIntent(buyerOrder,durableKey,{session_binding_id:session});
    assert.equal(confirmed.item.id,reloaded.item.id);assert.equal(reloaded.replayed,true);
    assert.equal((await commerce.currentOrderSubmissionIntent(buyerOrder,session)).intent.status,"resolved");
    assert.equal((await owner.query("select count(*)::integer n from public.checkout_order_submission_intent_events where user_id=$1 and idempotency_key=$2",[buyerOrder.accountId,durableKey])).rows[0].n,3);
  });
  if((await owner.query("select to_regclass('public.crowdfunding_campaigns') is not null installed")).rows[0].installed) {
    await check("crowdfunding priority enforces real reservation under restricted RLS and Web cannot read other reservations",async()=>{
      const info=(await owner.query("select store_id,price_version from public.products where id=$1",[product])).rows[0];
      const campaign=randomUUID();
      await owner.query(`insert into public.crowdfunding_campaigns(id,store_id,create_key,title,description,category,target_quantity,price_min,price_max,duration_days,ship_days,per_user_limit,
       status,starts_at,ends_at,rules,product_id,final_price,priority_until)
       values($1,$2,$3,'Fixture campaign','Synthetic reservation fixture','test',10,1,15,5,7,5,'priced',now()-interval '1 day',now(),'{}',$4,10,now()+interval '1 hour')`,[campaign,info.store_id,randomUUID(),product]);
      const body={items:[{product_id:product,variant_id:null,quantity:2,expected_price_version:info.price_version,customization:{}}],expected_cart_version:(await commerce.listCart(buyer)).cart_version};
      await assert.rejects(()=>commerce.createOrder(buyer,body,randomUUID()),e=>e.code==="CROWDFUNDING_PRIORITY_REQUIRED");
      await owner.query("insert into public.crowdfunding_reservations(campaign_id,user_id,quantity) values($1,$2,1)",[campaign,buyer.accountId]);
      assert.equal((await commerce.createOrder(buyer,body,randomUUID())).item.total,20);
      const grant=(await app.query("select has_any_column_privilege(current_user,'public.crowdfunding_reservations','SELECT') raw")).rows[0];
      assert.equal(grant.raw,false);
    });
  }
} finally { await app.close();await owner.close(); }
console.log(JSON.stringify({total:results.length,passed:results.filter(x=>x.pass).length,results},null,2));
if(results.some(x=>!x.pass))process.exitCode=1;
