import { randomUUID } from "node:crypto";
import type { Database } from "../server/core/database.ts";

export function createLocalCandidateSeed() {
  return { buyerA: randomUUID(), buyerB: randomUUID(), merchant: randomUUID(), store: randomUUID(), category: randomUUID(), product: randomUUID(), variant: randomUUID(), priceVersion: randomUUID() };
}
export type LocalCandidateSeed = ReturnType<typeof createLocalCandidateSeed>;

/** Caller must own the temporary database. Replays validate identity; never reset stock or orders. */
export async function seedLocalCandidateCatalog(database: Database, seed: LocalCandidateSeed) {
  const ids = Object.values(seed);
  if (ids.length !== 8 || new Set(ids).size !== 8 || ids.some(id => !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id))) throw Error("LOCAL_SEED_IDS_INVALID");
  await database.run(async tx => {
    const name = (await tx.query<{ name: string }>("select current_database() name")).rows[0]?.name;
    if (!name || !/^ido_mobile_candidate_[a-f0-9]{32}$/u.test(name)) throw Error("LOCAL_SEED_DATABASE_INVALID");
    await tx.query("select pg_advisory_xact_lock(63731942)");
    const stores = (await tx.query<{ id: string; owner_id: string; name: string; status: string }>("select id,owner_id,name,status from stores")).rows;
    const categories = (await tx.query<{ id: string; name: string; status: string; allows_products: boolean }>("select id,name,status,allows_products from product_categories")).rows;
    const products = (await tx.query<{ id: string; store_id: string; category_id: string; name: string; status: string; base_price: string; shipping_fee: string; currency: string; price_version: string }>("select id,store_id,category_id,name,status,base_price::text,shipping_fee::text,currency,price_version from products")).rows;
    const variants = (await tx.query<{ id: string; product_id: string; price_version: string; price: string }>("select id,product_id,price_version,price::text from product_variants")).rows;
    const profiles = (await tx.query<{ id: string }>("select id from profiles")).rows;
    if (stores.length || categories.length || products.length || variants.length || profiles.length) {
      if (stores.length !== 1 || stores[0]?.id !== seed.store || stores[0]?.owner_id !== seed.merchant || stores[0]?.name !== "合成候选店铺" || stores[0]?.status !== "active"
        || products.length !== 1 || products[0]?.id !== seed.product || products[0]?.store_id !== seed.store || products[0]?.name !== "合成候选商品" || products[0]?.status !== "active"
        || categories.length !== 1 || categories[0]?.id !== seed.category || categories[0]?.name !== "合成候选分类" || categories[0]?.status !== "active" || !categories[0]?.allows_products || products[0]?.category_id !== seed.category
        || Number(products[0]?.base_price) !== 30 || Number(products[0]?.shipping_fee) !== 5 || products[0]?.currency !== "CNY" || products[0]?.price_version !== seed.priceVersion
        || variants.length !== 1 || variants[0]?.id !== seed.variant || variants[0]?.product_id !== seed.product || variants[0]?.price_version !== seed.priceVersion || Number(variants[0]?.price) !== 35
        || !profiles.some(profile => profile.id === seed.merchant) || profiles.some(profile => ![seed.merchant, seed.buyerA, seed.buyerB].some(id => id === profile.id))) throw Error("LOCAL_SEED_CONTENT_CONFLICT");
      return;
    }
    await tx.query("insert into profiles(id,display_name) values($1,'合成候选商家')", [seed.merchant]);
    await tx.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'合成候选店铺',$3,'merchant','active',now()+interval '1 year')", [seed.store, seed.merchant, `candidate-${seed.store}`]);
    await tx.query("insert into product_categories(id,name,slug,allows_products,status) values($1,'合成候选分类',$2,true,'active')", [seed.category, `candidate-${seed.category}`]);
    await tx.query("insert into products(id,store_id,category_id,sku,name,category,base_price,price_version,status,shipping_fee) values($1,$2,$4,'CANDIDATE-1','合成候选商品','合成候选分类',30,$3,'active',5)", [seed.product, seed.store, seed.priceVersion, seed.category]);
    await tx.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock,low_stock_threshold) values($1,$2,'合成蓝色','CANDIDATE-BLUE',35,$3,10,2)", [seed.variant, seed.product, seed.priceVersion]);
  });
  return seed;
}
