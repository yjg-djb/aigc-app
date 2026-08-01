import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { Database } from "../../server/core/database.ts";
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
};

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

  it("loads active categories, products, stores, and variants", async () => {
    await expect(service.listCategories()).resolves.toMatchObject([
      { id:ids.category,name:"戒指",attributes:[{ id:ids.attribute,key:"material" }] },
    ]);
    await expect(service.listProducts()).resolves.toMatchObject([
      { id:ids.product,name:"星环戒指",base_price:199,stores:{ id:ids.store },product_variants:[{ id:ids.variant,price:219,stock:8 }] },
    ]);
  });

  it("returns commerce snapshots and stable review cursors", async () => {
    const first = await service.productDetail(ids.product,null,"1");
    expect(first).toMatchObject({
      product:{ id:ids.product },commerce:{ checked_at:"2026-08-02T00:00:00.000Z" },
      reviews:{ average:4.5,total:2,items:[{ id:ids.review1 }] },
    });
    expect(first.reviews.next_cursor).toBeTruthy();
    const second = await service.productDetail(ids.product,first.reviews.next_cursor,"1");
    expect(second.reviews.items).toMatchObject([{ id:ids.review2 }]);
  });

  it("searches all public resource types with stable pagination", async () => {
    const first = await service.search({ query:"星环",type:"all",cursor:null,limit:"2",authenticated:false });
    expect(first.items).toHaveLength(2);
    expect(first.next_cursor).toBeTruthy();
    const second = await service.search({ query:"星环",type:"all",cursor:first.next_cursor,limit:"2",authenticated:false });
    expect([...first.items,...second.items].map(item => item.type).sort()).toEqual(["content","creator","product","store"]);
  });

  it("loads the current market version and hides database internals", async () => {
    await expect(service.marketExperience(null,"10")).resolves.toMatchObject({
      fallback:false,version:{ id:ids.marketVersion,source:"database" },
      items:[{ id:ids.marketItem,title:"星环商店",payload:{ type:"品牌",qualification_current:true } }],
    });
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
});
