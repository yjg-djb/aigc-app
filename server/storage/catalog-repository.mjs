export function createCatalogRepository({ databaseConfigured, readLocalDb, supabaseRequest, writeLocalDb, writeLocalProducts }) {
  return {
    async listActive() {
      if (databaseConfigured) {
        return await supabaseRequest("products", {
          query:"?select=*,product_variants(*),stores!inner(status)&status=eq.active&stores.status=eq.active&order=created_at.desc",
        }) || [];
      }
      const db = await readLocalDb();
      const activeStoreIds = new Set(db.stores.filter(store => store.status === "active").map(store => store.id));
      return db.products
        .filter(product => product.status === "active" && (!product.store_id || activeStoreIds.has(product.store_id)))
        .map(product => ({
          ...product,
          product_variants:db.productVariants.filter(variant => variant.product_id === product.id),
        }));
    },
    async listReviews(status) {
      if (databaseConfigured) {
        return await supabaseRequest("products", {
          query:`?select=*,stores(id,name,store_type,status,owner_id)&status=eq.${encodeURIComponent(status)}&order=submitted_at.desc.nullslast,updated_at.desc&limit=200`,
        }) || [];
      }
      const db = await readLocalDb();
      return db.products
        .filter(item => item.status === status)
        .map(item => ({ ...item, stores:db.stores.find(store => store.id === item.store_id) || null }))
        .sort((left, right) => String(right.submitted_at || right.updated_at || "").localeCompare(String(left.submitted_at || left.updated_at || "")));
    },
    async findForReview(productId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("products", {
          query:`?select=*,stores(id,name,status,owner_id)&id=eq.${encodeURIComponent(productId)}&limit=1`,
        });
        return rows?.[0] || null;
      }
      const db = await readLocalDb();
      const product = db.products.find(item => item.id === productId);
      return product ? { ...product, stores:db.stores.find(store => store.id === product.store_id) || null } : null;
    },
    async applyReview(productId, patch) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("products", {
          method:"PATCH",
          query:`?id=eq.${encodeURIComponent(productId)}&status=eq.pending_review`,
          body:patch,
          prefer:"return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode:409 });
        return rows[0];
      }
      const db = await readLocalDb();
      const index = db.products.findIndex(item => item.id === productId && item.status === "pending_review");
      if (index < 0) throw Object.assign(new Error("商品状态已变化，请刷新后重试"), { statusCode:409 });
      db.products[index] = { ...db.products[index], ...patch };
      await writeLocalDb(db);
      return db.products[index];
    },
    async listByStore(storeId) {
      if (databaseConfigured) {
        return await supabaseRequest("products", {
          query:`?select=*&store_id=eq.${encodeURIComponent(storeId)}&order=updated_at.desc`,
        }) || [];
      }
      return (await readLocalDb()).products.filter(item => item.store_id === storeId);
    },
    async findManaged(productId, storeId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("products", {
          query:`?select=*&id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}&limit=1`,
        });
        return rows?.[0] || null;
      }
      return (await readLocalDb()).products.find(item => item.id === productId && item.store_id === storeId) || null;
    },
    async listVariants(productId) {
      if (databaseConfigured) {
        return await supabaseRequest("product_variants", {
          query:`?select=*&product_id=eq.${encodeURIComponent(productId)}&order=created_at.asc`,
        }) || [];
      }
      return (await readLocalDb()).productVariants.filter(item => item.product_id === productId);
    },
    async createVariant(record) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("product_variants", { method:"POST", body:record, prefer:"return=representation" });
        return rows?.[0] || record;
      }
      const db = await readLocalDb();
      db.productVariants.push(record);
      await writeLocalDb(db);
      return record;
    },
    async updateVariant(productId, variantId, patch) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("product_variants", {
          method:"PATCH",
          query:`?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          body:patch,
          prefer:"return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode:404 });
        return rows[0];
      }
      const db = await readLocalDb();
      const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
      if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode:404 });
      db.productVariants[index] = { ...db.productVariants[index], ...patch };
      await writeLocalDb(db);
      return db.productVariants[index];
    },
    async deleteVariant(productId, variantId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("product_variants", {
          method:"DELETE",
          query:`?id=eq.${encodeURIComponent(variantId)}&product_id=eq.${encodeURIComponent(productId)}`,
          prefer:"return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品规格不存在"), { statusCode:404 });
        return;
      }
      const db = await readLocalDb();
      const index = db.productVariants.findIndex(item => item.id === variantId && item.product_id === productId);
      if (index < 0) throw Object.assign(new Error("商品规格不存在"), { statusCode:404 });
      db.productVariants.splice(index, 1);
      await writeLocalDb(db);
    },
    async updateProduct(productId, storeId, patch) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("products", {
          method:"PATCH",
          query:`?id=eq.${encodeURIComponent(productId)}&store_id=eq.${encodeURIComponent(storeId)}`,
          body:patch,
          prefer:"return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode:404 });
        return rows[0];
      }
      const db = await readLocalDb();
      const index = db.products.findIndex(item => item.id === productId && item.store_id === storeId);
      if (index < 0) throw Object.assign(new Error("商品不存在或不属于当前店铺"), { statusCode:404 });
      db.products[index] = { ...db.products[index], ...patch };
      await writeLocalDb(db);
      return db.products[index];
    },
    async createProducts(records) {
      if (databaseConfigured) {
        return await supabaseRequest("products", { method:"POST", body:records.length === 1 ? records[0] : records, prefer:"return=representation" }) || records;
      }
      return writeLocalProducts(records);
    },
  };
}
