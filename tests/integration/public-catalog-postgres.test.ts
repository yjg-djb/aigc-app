import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { Database,DatabaseQueryResult,QueryExecutor } from "../../server/core/database.ts";
import { decodeProductCategoryCursor } from "../../server/context/public-catalog.ts";
import { createPublicCatalogService } from "../../server/orchestration/public-catalog-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresCatalogReadRepository } from "../../server/storage/postgres/catalog-read-repository.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl = process.env.TEST_DATABASE_URL;
const postgresSuite = databaseUrl ? describe : describe.skip;
const ids = {
  profile:"10000000-0000-4000-8000-000000000001",
  store:"20000000-0000-4000-8000-000000000001",
  category:"30000000-0000-4000-8000-000000000001",
  attribute:"31000000-0000-4000-8000-000000000001",
  product:"40000000-0000-4000-8000-000000000001",
  variant:"50000000-0000-4000-8000-000000000001",
  review1:"60000000-0000-4000-8000-000000000001",
  review2:"60000000-0000-4000-8000-000000000002",
  marketVersion:"70000000-0000-4000-8000-000000000001",
  marketItem:"80000000-0000-4000-8000-000000000001",
  creation:"90000000-0000-4000-8000-000000000001",
  policyBrand:"a0000000-0000-4000-8000-000000000001",
  policyLicense:"a0000000-0000-4000-8000-000000000002",
  licensedProduct:"a0000000-0000-4000-8000-000000000003",
};
function measuredDatabase(target:Database,statements:string[]):Database{return{query<Row extends object=Record<string,unknown>>(statement:string,parameters?:readonly unknown[]):Promise<DatabaseQueryResult<Row>>{statements.push(statement);return target.query<Row>(statement,parameters);},run<Result>(operation:(transaction:QueryExecutor)=>Promise<Result>):Promise<Result>{return target.run(operation);},health(){return target.health();},async close(){}};}

postgresSuite.sequential("public catalog PostgreSQL contract", () => {
  let database: Database;
  let service: ReturnType<typeof createPublicCatalogService>;

  beforeAll(async () => {
    database = createPostgresDatabase({ connectionString:databaseUrl || "",applicationName:"public-catalog-contract",maxConnections:4 });
    await applyPostgresMigrations(database,postgresSchemaMigrations);
    await database.run(async transaction => {
      await transaction.query(`
        insert into profiles (id,display_name,bio) values ($1,'星环设计师','专注星环首饰')
        on conflict (id) do update set display_name=excluded.display_name,bio=excluded.bio
      `,[ids.profile]);
      await transaction.query(`
        insert into stores (id,owner_id,name,slug,store_type,description,logo_url,status,qualification_expires_at)
        values ($1,$2,'星环商店','star-ring','brand','星环定制首饰','/brand/star.svg','active','2099-01-01')
        on conflict (id) do update set status='active',qualification_expires_at='2099-01-01'
      `,[ids.store,ids.profile]);
      await transaction.query(`
        insert into product_categories (id,name,slug,allows_products,status,sort_order)
        values ($1,'戒指','rings',true,'active',10) on conflict (id) do nothing
      `,[ids.category]);
      await transaction.query(`
        insert into category_attributes (id,category_id,key,label,layer,value_type,required,options,status,sort_order)
        values ($1,$2,'material','材质','display','select',true,'["银","金"]','active',10)
        on conflict (id) do nothing
      `,[ids.attribute,ids.category]);
      await transaction.query(`
        insert into products (id,store_id,category_id,sku,name,category,description,cover_url,base_price,status,metadata)
        values ($1,$2,$3,'RING-001','星环戒指','戒指','纪念星轨设计','/product-assets/ring.webp',199,'active','{"rating":4.5,"reviews":2}')
        on conflict (id) do update set status='active',name=excluded.name
      `,[ids.product,ids.store,ids.category]);
      await transaction.query(`
        insert into product_variants (id,product_id,name,sku,attributes,price,stock)
        values ($1,$2,'银色 12 号','RING-001-S12','{"material":"银","size":"12"}',219,8)
        on conflict (id) do update set stock=8
      `,[ids.variant,ids.product]);
      await transaction.query(`
        insert into product_reviews (id,product_id,reviewer_name,rating,body,status,published_at)
        values
          ($1,$3,'用户甲',5,'很有纪念意义','active','2026-08-01T10:00:00Z'),
          ($2,$3,'用户乙',4,'做工细致','active','2026-08-01T09:00:00Z')
        on conflict (id) do nothing
      `,[ids.review1,ids.review2,ids.product]);
      await transaction.query(`
        insert into creation_projects (id,user_id,public_title,public_body,content_kind,publication_status,moderation_status,visibility,published_at)
        values ($1,$2,'星环设计手记','从星轨获得灵感','design','published','active','public','2026-08-01T08:00:00Z')
        on conflict (id) do nothing
      `,[ids.creation,ids.profile]);
      await transaction.query(`
        insert into market_experience_versions (id,version_no,label,status,layout,effective_from,published_at)
        values ($1,1,'八月精选','published','{"density":"compact"}','2026-08-01T00:00:00Z','2026-08-01T00:00:00Z')
        on conflict (id) do update set status='published'
      `,[ids.marketVersion]);
      await transaction.query(`
        insert into market_experience_items (id,version_id,item_key,item_type,sort_order,store_id,title,subtitle,payload,is_enabled)
        values ($1,$2,'star-ring','store',10,$3,'星环商店','星轨首饰','{}',true)
        on conflict (id) do nothing
      `,[ids.marketItem,ids.marketVersion,ids.store]);
    });
    service = createPublicCatalogService(createPostgresCatalogReadRepository(database),() => "2026-08-02T00:00:00.000Z");
  });

  afterAll(async () => {
    await database.close();
  });

  it("loads active categories and lightweight product rows in one statement", async () => {
    await expect(service.listCategories(null,"20")).resolves.toMatchObject({items:[
      { id:ids.category,name:"戒指",attributes:[{ id:ids.attribute,key:"material" }] },
    ],next_cursor:null,has_more:false});
    await expect(service.listProducts(null,"20")).resolves.toMatchObject({ items:[
      { id:ids.product,name:"星环戒指",base_price:199,stores:{ id:ids.store },variant_count:1,has_variants:true },
    ] });
    const statements:string[]=[];
    await expect(createPostgresCatalogReadRepository(measuredDatabase(database,statements)).listProducts(null,20))
      .resolves.toMatchObject({ items:[{ id:ids.product,variant_count:1,has_variants:true }] });
    expect(statements).toHaveLength(1);
    expect(statements[0]).toContain("as variant_count");
    expect(statements[0]).not.toContain("jsonb_agg(to_jsonb(variant_projection)");
  });

  it("keeps a 55-variant list row bounded and pages the authoritative detail set",async()=>{
    const productId="43000000-0000-4000-8000-000000000001";
    const variantIds=Array.from({length:55},(_,index)=>`53000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`);
    await database.query("insert into products(id,store_id,category_id,sku,name,category,description,base_price,status,created_at,updated_at) values($1::uuid,$2::uuid,$3::uuid,'BOUND-55','规格边界商品','戒指','公开列表不携带规格明细',399,'active','2026-09-04T04:00:00Z','2026-09-04T04:00:00Z') on conflict(id) do update set status='active',created_at=excluded.created_at,updated_at=excluded.updated_at",[productId,ids.store,ids.category]);
    await database.query("insert into product_variants(id,product_id,name,sku,attributes,price,stock) select id,$2::uuid,'规格 '||ordinality,'BOUND-'||ordinality,jsonb_build_object('size',ordinality::text),399+ordinality,10 from unnest($1::uuid[]) with ordinality as source(id,ordinality) on conflict(id) do update set product_id=excluded.product_id",[variantIds,productId]);
    const list=await createPostgresCatalogReadRepository(database).listProducts(null,50);
    const listed=list.items.find(item=>item.id===productId);
    expect(listed).toMatchObject({ variant_count:55,has_variants:true });
    expect(listed).not.toHaveProperty("product_variants");
    expect(JSON.stringify(listed)).not.toContain("规格 55");
    await expect(createPostgresCatalogReadRepository(database).readProductDetailSnapshot(productId,null,21,null,1))
      .resolves.toMatchObject({ product:{ id:productId },variants:{ total:55,items:{ length:21 } } });
    const collected:string[]=[];let variantCursor:string|null=null;let firstVariantCursor:string|null=null;
    for(let pageNumber=0;pageNumber<10;pageNumber+=1){
      const detail=await service.productDetail(productId,variantCursor,"20",null,"1");
      expect(detail.product).not.toHaveProperty("product_variants");
      expect(detail.variants.items.length).toBeLessThanOrEqual(20);
      collected.push(...detail.variants.items.map(item=>item.id));
      variantCursor=detail.variants.next_cursor;firstVariantCursor??=variantCursor;
      if(!variantCursor)break;
    }
    expect(collected).toEqual(variantIds);expect(new Set(collected).size).toBe(55);expect(variantCursor).toBeNull();
    await expect(service.productDetail(ids.product,firstVariantCursor,"20",null,"1"))
      .rejects.toMatchObject({code:"INVALID_VARIANT_CURSOR",statusCode:400});
  });

  it("pages category schemas with two fixed queries, stable cursors, and bounded attributes",async()=>{
    await database.query(`insert into product_categories(id,name,slug,allows_products,status,sort_order) select ('b9000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'分页分类 '||lpad(n::text,2,'0'),'page-category-'||n,true,'active',100+n from generate_series(1,55) n on conflict(id) do update set status='active',allows_products=true`);
    await database.query(`insert into category_attributes(id,category_id,key,label,layer,value_type,status,sort_order) select ('ba000000-0000-4000-8000-'||lpad((n*2+attribute_no)::text,12,'0'))::uuid,('b9000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'field_'||attribute_no,'字段 '||attribute_no,'display','text','active',attribute_no from generate_series(1,55) n cross join generate_series(0,1) attribute_no on conflict(id) do nothing`);
    const statements:string[]=[],repository=createPostgresCatalogReadRepository(measuredDatabase(database,statements)),first=await repository.listCategories(null,13);expect(statements).toHaveLength(2);expect(first.items).toHaveLength(13);expect(first.nextCursor).toBeTruthy();expect(first.items.every(item=>item.attributes.length<=2)).toBe(true);
    const collected=[...first.items.map(item=>item.id)];let cursor=first.nextCursor;while(cursor){const page=await repository.listCategories(decodeProductCategoryCursor(cursor),13);collected.push(...page.items.map(item=>item.id));cursor=page.nextCursor;}const fixtureIds=collected.filter(id=>id.startsWith("b9000000-"));expect(fixtureIds).toHaveLength(55);expect(new Set(fixtureIds).size).toBe(55);
    await expect(service.listCategories(first.nextCursor,"51")).rejects.toMatchObject({code:"PRODUCT_CATEGORY_PAGE_LIMIT_INVALID"});await expect(service.listCategories(`${first.nextCursor}broken`,"20")).rejects.toMatchObject({code:"PRODUCT_CATEGORY_CURSOR_INVALID"});
    const indexes=(await database.query<{indexname:string}>("select indexname from pg_indexes where schemaname=current_schema() and indexname='product_categories_active_product_page_idx'")).rows.map(row=>row.indexname);expect(indexes).toEqual(["product_categories_active_product_page_idx"]);
    await database.query("insert into product_categories(id,name,slug,status) values('bb000000-0000-4000-8000-000000000001','属性上限分类','attribute-cap','active') on conflict(id) do nothing");await database.query(`insert into category_attributes(id,category_id,key,label,layer,value_type,status,sort_order) select ('bc000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'bb000000-0000-4000-8000-000000000001','cap_'||n,'上限字段 '||n,'display','text','active',n from generate_series(1,50) n on conflict(id) do nothing`);await expect(database.query("insert into category_attributes(id,category_id,key,label,layer,value_type,status) values('bc000000-0000-4000-8000-000000000051','bb000000-0000-4000-8000-000000000001','cap_51','超限字段','display','text','active')")).rejects.toThrow(/PRODUCT_CATEGORY_ATTRIBUTE_LIMIT_EXCEEDED/u);
  });

  it("hides a bound product immediately when its authoritative license is revoked or expires",async()=>{
    await database.query("insert into policy_governance_resources(id,resource_type,status,payload,created_by) values($1::uuid,'brand','active',$2::jsonb,$3::uuid),($4::uuid,'ip_license','active',$5::jsonb,$3::uuid)",[
      ids.policyBrand,JSON.stringify({name:"授权品牌",owner_entity_name:"外部品牌方",owner_store_id:"a0000000-0000-4000-8000-000000000099"}),ids.profile,ids.policyLicense,
      JSON.stringify({brand_id:ids.policyBrand,ip_name:"授权品牌 IP",licensee_store_id:ids.store,channels:["marketplace"],category_ids:[ids.category],starts_at:"2026-01-01T00:00:00.000Z",expires_at:"2099-01-01T00:00:00.000Z",evidence_object_path:"private/licenses/catalog.pdf"}),
    ]);
    await database.query("insert into products(id,store_id,category_id,brand_id,ip_license_id,name,category,description,base_price,status) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,'授权可见商品','戒指','权威授权公开读取测试',299,'active')",[ids.licensedProduct,ids.store,ids.category,ids.policyBrand,ids.policyLicense]);
    expect((await service.listProducts(null,"50")).items.some(item=>item.id===ids.licensedProduct)).toBe(true);
    expect((await service.search({query:"授权可见",type:"product",cursor:null,limit:"20",authenticated:false})).items.map(item=>item.id)).toContain(ids.licensedProduct);
    await database.query("update policy_governance_resources set status='revoked',updated_at=now() where id=$1::uuid",[ids.policyLicense]);
    expect((await service.listProducts(null,"50")).items.some(item=>item.id===ids.licensedProduct)).toBe(false);
    expect((await service.search({query:"授权可见",type:"product",cursor:null,limit:"20",authenticated:false})).items).toHaveLength(0);
    await database.query("update policy_governance_resources set status='active',payload=jsonb_set(payload,'{expires_at}',to_jsonb('2026-02-01T00:00:00.000Z'::text)),updated_at=now() where id=$1::uuid",[ids.policyLicense]);
    expect((await service.listProducts(null,"50")).items.some(item=>item.id===ids.licensedProduct)).toBe(false);
  });

  it("paginates same-millisecond products without duplicates or precision loss", async () => {
    const productIds = Array.from({ length:55 },(_,index) => `41000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`);
    const timestamps = productIds.map((_,index) => `2026-08-02 00:00:00.${String(index+1).padStart(6,"0")}+00`);
    await database.query(`
      insert into products (id,store_id,category_id,sku,name,category,description,base_price,status,metadata,created_at,updated_at)
      select id, $3::uuid, $4::uuid, 'PAGE-'||ordinality, '分页商品 '||ordinality, '戒指', '分页连续性测试',
        99, 'active', '{}'::jsonb, created_at, created_at
      from unnest($1::uuid[],$2::timestamptz[]) with ordinality as source(id,created_at,ordinality)
      on conflict (id) do update set created_at=excluded.created_at,updated_at=excluded.updated_at,status='active'
    `,[productIds,timestamps,ids.store,ids.category]);

    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let pageNumber=0;pageNumber<20;pageNumber+=1) {
      const page = await service.listProducts(cursor,"20");
      expect(page.items.length).toBeLessThanOrEqual(20);
      for (const product of page.items) {
        expect(seen.has(product.id)).toBe(false);
        seen.add(product.id);
      }
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(productIds.every(id => seen.has(id))).toBe(true);
  });

  it("returns commerce snapshots and stable review cursors", async () => {
    const first = await service.productDetail(ids.product,null,"20",null,"1");
    expect(first).toMatchObject({
      product:{ id:ids.product },commerce:{ checked_at:"2026-08-02T00:00:00.000Z" },
      reviews:{ average:4.5,total:2,items:[{ id:ids.review1 }] },
    });
    expect(first.reviews.next_cursor).toBeTruthy();
    const second = await service.productDetail(ids.product,null,"20",first.reviews.next_cursor,"1");
    expect(second.reviews.items).toMatchObject([{ id:ids.review2 }]);
    await expect(createPostgresCatalogReadRepository(database).readProductDetailSnapshot(
      ids.product,
      null,
      3,
      { at:"2000-01-01T00:00:00.000000Z",id:"60000000-0000-4000-8000-000000000099" },
      3,
    )).resolves.toMatchObject({ product:{ id:ids.product },variants:{ items:[{ id:ids.variant }],total:1 },reviews:{ items:[],summary:{ average:4.5,total:2 } } });
  });

  it("paginates microsecond reviews without duplicates and rejects a cursor from another product",async()=>{
    const pageProduct="42000000-0000-4000-8000-000000000001";
    const reviewIds=Array.from({ length:55 },(_,index)=>`62000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`);
    await database.query("insert into products(id,store_id,category_id,sku,name,category,description,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'REVIEW-PAGE','评价分页商品','戒指','微秒评价分页验证',188,'active') on conflict(id) do update set status='active'",[pageProduct,ids.store,ids.category]);
    await database.query(`insert into product_reviews(id,product_id,reviewer_name,rating,body,status,published_at) select id,$2::uuid,'分页用户 '||ordinality,5,'微秒评价 '||ordinality,'active','2026-09-04T02:00:00Z'::timestamptz+ordinality*interval '1 microsecond' from unnest($1::uuid[]) with ordinality as source(id,ordinality) on conflict(id) do update set product_id=excluded.product_id,status='active',published_at=excluded.published_at`,[reviewIds,pageProduct]);
    const expected=(await database.query<{id:string}>("select id::text from product_reviews where product_id=$1::uuid and status='active' order by published_at desc,id desc",[pageProduct])).rows.map(row=>row.id);
    const statements:string[]=[];
    const measuredService=createPublicCatalogService(createPostgresCatalogReadRepository(measuredDatabase(database,statements)),()=>"2026-09-04T03:00:00.000Z");
    const measuredPage=await measuredService.productDetail(pageProduct,null,"20",null,"20");
    expect(statements).toHaveLength(1);
    const reviewStatement=statements[0];
    expect(reviewStatement).toContain("with product_detail as");
    expect(reviewStatement).toContain("as variant_rows");
    expect(reviewStatement).toContain("review_snapshot as");
    expect(reviewStatement).toContain("count(*)::text as total");
    expect(statements.filter(statement=>statement.includes("from product_reviews"))).toHaveLength(1);
    expect(measuredPage.reviews.items).toHaveLength(20);
    const collected:string[]=[];
    let cursor:string|null=null;
    let firstCursor:string|null=null;
    for(let pageNumber=0;pageNumber<10;pageNumber+=1){
      const page=await service.productDetail(pageProduct,null,"20",cursor,"20");
      expect(page.reviews.items.every(item=>/^2026-09-04T02:00:00\.\d{6}Z$/u.test(String(item.published_at)))).toBe(true);
      collected.push(...page.reviews.items.map(item=>String(item.id)));
      cursor=page.reviews.next_cursor;
      firstCursor??=cursor;
      if(!cursor)break;
    }
    expect(collected).toEqual(expected);
    expect(new Set(collected).size).toBe(expected.length);
    expect(cursor).toBeNull();
    expect(firstCursor).toBeTruthy();
    await expect(service.productDetail(ids.product,null,"20",firstCursor,"20")).rejects.toMatchObject({code:"INVALID_REVIEW_CURSOR",statusCode:400});
  });

  it("searches all public resource types with stable pagination", async () => {
    const first = await service.search({ query:"星环",type:"all",cursor:null,limit:"2",authenticated:false });
    expect(first.items).toHaveLength(2);
    expect(first.next_cursor).toBeTruthy();
    const second = await service.search({ query:"星环",type:"all",cursor:first.next_cursor,limit:"2",authenticated:false });
    expect([...first.items,...second.items].map(item => item.type).sort()).toEqual(["content","creator","product","store"]);
    await expect(service.search({ query:"星环",type:"product",cursor:first.next_cursor,limit:"2",authenticated:false }))
      .rejects.toMatchObject({ code:"DISCOVERY_SEARCH_CURSOR_INVALID" });
  });

  it("paginates a large same-millisecond search result set without duplicates", async () => {
    const productIds = Array.from({ length:55 },(_,index) => `43000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`);
    const timestamps = productIds.map((_,index) => `2026-08-03 00:00:00.${String(index+1).padStart(6,"0")}+00`);
    await database.query(`
      insert into products (id,store_id,category_id,sku,name,category,description,base_price,status,metadata,created_at,updated_at)
      select id,$3::uuid,$4::uuid,'SEARCH-PAGE-'||ordinality,'分页检索商品 '||ordinality,'戒指','搜索分页连续性测试',
        88,'active','{}'::jsonb,created_at,created_at
      from unnest($1::uuid[],$2::timestamptz[]) with ordinality as source(id,created_at,ordinality)
      on conflict (id) do update set name=excluded.name,status='active',updated_at=excluded.updated_at
    `,[productIds,timestamps,ids.store,ids.category]);

    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let pageNumber=0;pageNumber<10;pageNumber+=1) {
      const page = await service.search({ query:"分页检索",type:"product",cursor,limit:"20",authenticated:false });
      expect(page.items.length).toBeLessThanOrEqual(20);
      for (const item of page.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(seen).toEqual(new Set(productIds));
  });

  it("loads the current market version and hides database internals", async () => {
    await expect(service.marketExperience(null,"10")).resolves.toMatchObject({
      fallback:false,version:{ id:ids.marketVersion,source:"database" },
      items:[{ id:ids.marketItem,title:"星环商店",payload:{ type:"品牌",qualification_current:true } }],
    });
  });

  it("keeps market projection bounded, filters invalid store references, and rejects version drift", async () => {
    const sectionIds = Array.from({ length:55 },(_,index) => `81000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`);
    const inactiveStore = "20000000-0000-4000-8000-000000000002";
    const inactiveStoreItem = "82000000-0000-4000-8000-000000000001";
    const mixedTopic = "83000000-0000-4000-8000-000000000001";
    const invalidTopic = "83000000-0000-4000-8000-000000000002";
    await database.run(async transaction => {
      await transaction.query(`
        insert into stores (id,owner_id,name,slug,store_type,status,qualification_expires_at)
        values ($1,null,'失效店铺','inactive-market-store','merchant','draft','2099-01-01')
        on conflict (id) do update set status='draft'
      `,[inactiveStore]);
      await transaction.query(`
        insert into market_experience_items (id,version_id,item_key,item_type,sort_order,title,subtitle,payload,is_enabled)
        select id,$2::uuid,'page-section-'||ordinality,'section',100+ordinality,'分页栏目 '||ordinality,'有界读取','{}'::jsonb,true
        from unnest($1::uuid[]) with ordinality as source(id,ordinality)
        on conflict (id) do update set is_enabled=true,sort_order=excluded.sort_order
      `,[sectionIds,ids.marketVersion]);
      await transaction.query(`
        insert into market_experience_items (id,version_id,item_key,item_type,sort_order,store_id,title,subtitle,payload,is_enabled)
        values
          ($1,$4,'inactive-ref','store',20,$5,'失效店铺','不应公开','{}',true),
          ($2,$4,'mixed-topic','topic',30,null,'有效主题','只保留有效引用','{"store_ids":["star-ring","inactive-ref"]}',true),
          ($3,$4,'invalid-topic','topic',40,null,'失效主题','不应公开','{"store_ids":["inactive-ref"]}',true)
        on conflict (id) do update set is_enabled=true,payload=excluded.payload
      `,[inactiveStoreItem,mixedTopic,invalidTopic,ids.marketVersion,inactiveStore]);
    });

    const seen = new Set<string>();
    const projected = new Map<string,Record<string,unknown>>();
    let cursor: string | null = null;
    let firstCursor: string | null = null;
    for (let pageNumber=0;pageNumber<10;pageNumber+=1) {
      const page = await service.marketExperience(cursor,"20");
      expect(page.items.length).toBeLessThanOrEqual(20);
      for (const item of page.items) {
        expect(seen.has(String(item.id))).toBe(false);
        seen.add(String(item.id));
        projected.set(String(item.id),item);
      }
      if (pageNumber === 0) firstCursor = page.next_cursor;
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    expect(cursor).toBeNull();
    expect(firstCursor).toBeTruthy();
    expect(sectionIds.every(id => seen.has(id))).toBe(true);
    expect(seen.has(ids.marketItem)).toBe(true);
    expect(seen.has(mixedTopic)).toBe(true);
    expect(seen.has(inactiveStoreItem)).toBe(false);
    expect(seen.has(invalidTopic)).toBe(false);
    expect(projected.get(mixedTopic)).toMatchObject({ payload:{ store_ids:["star-ring"] } });

    const nextVersion = "70000000-0000-4000-8000-000000000002";
    await database.query(`
      insert into market_experience_versions (id,version_no,label,status,layout,effective_from,published_at)
      values ($1,2,'九月精选','published','{}','2026-08-01T00:00:00Z','2026-08-02T00:00:00Z')
      on conflict (id) do update set status='published',version_no=2
    `,[nextVersion]);
    try {
      await expect(service.marketExperience(firstCursor,"20"))
        .rejects.toMatchObject({ code:"MARKET_EXPERIENCE_VERSION_CHANGED" });
    } finally {
      await database.query("update market_experience_versions set status='archived' where id=$1",[nextVersion]);
    }
  });

  it("returns the store's customization options inside the same single detail statement", async () => {
    const product="43000000-0000-4000-8000-000000000001";
    await database.query("insert into products(id,store_id,category_id,sku,name,category,description,base_price,status) values($1::uuid,$2::uuid,$3::uuid,'CUSTOM-OPTIONS','定制选项商品','戒指','定制选项验证',99,'active') on conflict(id) do update set status='active',customizable=true",[product,ids.store,ids.category]);
    await database.query(`insert into manufacturing_profiles(store_id,materials,process,limitations,status) values($1::uuid,'["925 银"]','["激光刻字","手工抛光"]','["刻字最多 12 个字符"]','active')
      on conflict(store_id) do update set materials=excluded.materials,process=excluded.process,limitations=excluded.limitations,status='active'`,[ids.store]);
    await database.query(`insert into product_templates(store_id,product_id,template_key,title,category,base_model,fixed_attributes,editable_attributes,manufacturing_rules,status)
      values($1::uuid,$2::uuid,'custom-options-ring','定制选项模板','戒指','RING-01','[{"label":"戒圈结构","value":"开口"}]','[{"label":"刻字字体","options":["衬线","手写"]}]',
      '{"allowed_processes":["激光刻字"],"required_materials":["925 银"],"forbidden_changes":["戒圈宽度"],"quality_checks":["刻字清晰度"]}','active') on conflict(store_id,product_id) do nothing`,[ids.store,product]);
    const statements:string[]=[];
    const detail=await createPublicCatalogService(createPostgresCatalogReadRepository(measuredDatabase(database,statements)),()=>"2026-09-04T03:00:00.000Z").productDetail(product,null,"20",null,"20");
    expect(statements).toHaveLength(1);
    // Buyer-facing subset only: no store limitations, materials or fixed attributes.
    expect(detail.customization).toEqual({ verified_by_store:true,processes:["激光刻字"],options:[{ label:"刻字字体",options:["衬线","手写"] }] });
    await database.query("update products set customizable=false where id=$1::uuid",[product]);
    expect((await service.productDetail(product,null,"20",null,"20")).customization).toBeNull();
  });

  it("uses the public catalog index for the stable list order", async () => {
    const plan = await database.run(async transaction => {
      await transaction.query("set local enable_seqscan=off");
      return transaction.query<{ "QUERY PLAN": unknown }>(`
        explain (format json)
        select id from products where status='active' order by created_at desc,id desc limit 20
      `);
    });
    expect(JSON.stringify(plan.rows[0]?.["QUERY PLAN"])).toContain("products_public_idx");
  });
  it("serves a store page with only that store's visible products and hides a lapsed store", async () => {
    const seen:string[]=[];
    let cursor:string|null=null;
    for (let page=0;page<50;page++) {
      const result=await service.storefront(ids.store,cursor,"1");
      expect(result.store).toEqual({ id:ids.store,name:"星环商店",store_type:"brand",description:"星环定制首饰",logo_url:"/brand/star.svg" });
      for (const item of result.items) { expect(item.store_id).toBe(ids.store); seen.push(item.id); }
      cursor=result.next_cursor;
      if (!cursor) break;
    }
    expect(seen).toContain(ids.product);
    expect(new Set(seen).size).toBe(seen.length);
    const market=(await service.listProducts(null,"50")).items.filter(item=>item.store_id===ids.store).map(item=>item.id);
    expect(seen).toEqual(market);
    const lapsed="20000000-0000-4000-8000-000000000077", lapsedProduct="40000000-0000-4000-8000-000000000077";
    await database.query(`insert into stores (id,owner_id,name,slug,store_type,status,qualification_expires_at)
      values ($1,null,'资质过期店铺','lapsed-storefront','merchant','active','2020-01-01') on conflict (id) do nothing`,[lapsed]);
    await database.query(`insert into products (id,store_id,category_id,name,category,description,base_price,status)
      values ($1,$2,$3,'过期店铺商品','戒指','不应公开',99,'active') on conflict (id) do nothing`,[lapsedProduct,lapsed,ids.category]);
    await expect(service.storefront(lapsed,null,"20")).rejects.toMatchObject({ statusCode:404,code:"STORE_NOT_FOUND" });
    await expect(service.storefront("20000000-0000-4000-8000-000000000404",null,"20")).rejects.toMatchObject({ statusCode:404,code:"STORE_NOT_FOUND" });
  });
});
