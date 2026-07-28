import { resolveLocalPurchasableSelection } from "../context/commerce-policy.mjs";

export function createCartRepository({
  databaseConfigured,
  readLocalDb,
  resolveRemoteSelection,
  supabaseRequest,
  writeLocalDb,
}) {
  const localSelection = (db, productId, variantId, quantity) => {
    const product = db.products.find(item => String(item.id) === String(productId));
    const variants = db.productVariants.filter(item => String(item.product_id) === String(productId));
    return resolveLocalPurchasableSelection({ product, variants, variantId, quantity });
  };

  return {
    async listByUser(userId) {
      if (databaseConfigured) {
        return await supabaseRequest("cart_items", {
          query: `?select=*,products(*)&user_id=eq.${encodeURIComponent(userId)}&order=updated_at.desc`,
        }) || [];
      }
      return (await readLocalDb()).cartItems.filter(item => item.user_id === userId);
    },
    async upsert(record) {
      if (databaseConfigured) {
        await resolveRemoteSelection(record.product_id, record.variant_id, record.quantity);
        const variantFilter = record.variant_id
          ? `&variant_id=eq.${encodeURIComponent(record.variant_id)}`
          : "&variant_id=is.null";
        const existing = await supabaseRequest("cart_items", {
          query: `?select=*&user_id=eq.${encodeURIComponent(record.user_id)}&product_id=eq.${encodeURIComponent(record.product_id)}${variantFilter}&limit=1`,
        });
        if (existing?.[0]) {
          const patch = {
            quantity: record.quantity,
            customization: record.customization,
            updated_at: record.updated_at,
          };
          const rows = await supabaseRequest("cart_items", {
            method: "PATCH",
            query: `?id=eq.${encodeURIComponent(existing[0].id)}&user_id=eq.${encodeURIComponent(record.user_id)}`,
            body: patch,
            prefer: "return=representation",
          });
          return { status:200, item:rows?.[0] || { ...existing[0], ...patch } };
        }
        const rows = await supabaseRequest("cart_items", { method:"POST", body:record });
        return { status:201, item:rows?.[0] || record };
      }

      const db = await readLocalDb();
      localSelection(db, record.product_id, record.variant_id, record.quantity);
      const existingIndex = db.cartItems.findIndex(item => item.user_id === record.user_id
        && String(item.product_id) === record.product_id
        && (item.variant_id || null) === record.variant_id);
      if (existingIndex >= 0) {
        db.cartItems[existingIndex] = {
          ...db.cartItems[existingIndex],
          quantity:record.quantity,
          customization:record.customization,
          updated_at:record.updated_at,
        };
      } else {
        db.cartItems.unshift(record);
      }
      await writeLocalDb(db);
      return { status:existingIndex >= 0 ? 200 : 201, item:existingIndex >= 0 ? db.cartItems[existingIndex] : record };
    },
    async update(userId, itemId, patch) {
      if (databaseConfigured) {
        const current = await supabaseRequest("cart_items", {
          query: `?select=id,product_id,variant_id&id=eq.${encodeURIComponent(itemId)}&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
        });
        if (!current?.[0]) throw Object.assign(new Error("购物车商品不存在"), { statusCode:404 });
        await resolveRemoteSelection(current[0].product_id, current[0].variant_id, patch.quantity);
        const rows = await supabaseRequest("cart_items", {
          method: "PATCH",
          query: `?id=eq.${encodeURIComponent(itemId)}&user_id=eq.${encodeURIComponent(userId)}`,
          body: patch,
          prefer: "return=representation",
        });
        return rows?.[0] || patch;
      }
      const db = await readLocalDb();
      const index = db.cartItems.findIndex(item => item.id === itemId && item.user_id === userId);
      if (index < 0) throw Object.assign(new Error("购物车商品不存在"), { statusCode:404 });
      const current = db.cartItems[index];
      localSelection(db, current.product_id, current.variant_id, patch.quantity);
      db.cartItems[index] = { ...current, ...patch };
      await writeLocalDb(db);
      return db.cartItems[index];
    },
    async remove(userId, itemId) {
      if (databaseConfigured) {
        await supabaseRequest("cart_items", {
          method:"DELETE",
          query:`?id=eq.${encodeURIComponent(itemId)}&user_id=eq.${encodeURIComponent(userId)}`,
          prefer:"return=minimal",
        });
        return;
      }
      const db = await readLocalDb();
      db.cartItems = db.cartItems.filter(item => !(item.id === itemId && item.user_id === userId));
      await writeLocalDb(db);
    },
    async removeProduct(userId, productId) {
      if (databaseConfigured) {
        await supabaseRequest("cart_items", {
          method:"DELETE",
          query:`?product_id=eq.${encodeURIComponent(productId)}&user_id=eq.${encodeURIComponent(userId)}`,
          prefer:"return=minimal",
        });
        return;
      }
      const db = await readLocalDb();
      db.cartItems = db.cartItems.filter(item => !(String(item.product_id) === String(productId) && item.user_id === userId));
      await writeLocalDb(db);
    },
  };
}
