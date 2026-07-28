export function createStoreRepository({
  databaseConfigured,
  localAdapterAllowed,
  readLocalDb,
  supabaseRequest,
  writeLocalDb,
}) {
  return {
    async findManagedByOwner(userId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("stores", {
          query:`?select=id,name,slug,store_type,logo_url,description,status&owner_id=eq.${encodeURIComponent(userId)}&status=eq.active&order=created_at.asc&limit=1`,
        });
        return rows?.[0] || null;
      }
      if (!localAdapterAllowed) return null;
      return {
        id:"local-demo-store",
        name:"本地演示店铺",
        slug:"local-demo-store",
        store_type:"merchant",
        logo_url:null,
        description:"仅用于本地开发验证",
        status:"active",
      };
    },
    async findLatestByOwner(userId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("stores", {
          query:`?select=*&owner_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=1`,
        });
        return rows?.[0] || null;
      }
      return (await readLocalDb()).stores
        .filter(item => item.owner_id === userId)
        .sort((left, right) => String(right.created_at).localeCompare(String(left.created_at)))[0] || null;
    },
    async saveApplication(userId, existing, record) {
      if (databaseConfigured) {
        if (existing) {
          const rows = await supabaseRequest("stores", {
            method:"PATCH",
            query:`?id=eq.${encodeURIComponent(existing.id)}&owner_id=eq.${encodeURIComponent(userId)}`,
            body:record,
            prefer:"return=representation",
          });
          return { status:200, item:rows?.[0] || { ...existing, ...record } };
        }
        const rows = await supabaseRequest("stores", { method:"POST", body:record, prefer:"return=representation" });
        return { status:201, item:rows?.[0] || record };
      }
      const db = await readLocalDb();
      if (existing) {
        const index = db.stores.findIndex(item => item.id === existing.id && item.owner_id === userId);
        db.stores[index] = { ...db.stores[index], ...record };
        await writeLocalDb(db);
        return { status:200, item:db.stores[index] };
      }
      db.stores.unshift(record);
      await writeLocalDb(db);
      return { status:201, item:record };
    },
    async listApplications(status) {
      if (databaseConfigured) {
        const statusQuery = ["pending", "active", "rejected", "disabled"].includes(status || "")
          ? `&status=eq.${encodeURIComponent(status)}`
          : "";
        return await supabaseRequest("stores", {
          query:`?select=*${statusQuery}&order=submitted_at.desc.nullslast,created_at.desc&limit=200`,
        }) || [];
      }
      return (await readLocalDb()).stores.filter(item => !status || item.status === status);
    },
    async findById(storeId) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("stores", { query:`?select=*&id=eq.${encodeURIComponent(storeId)}&limit=1` });
        return rows?.[0] || null;
      }
      return (await readLocalDb()).stores.find(item => item.id === storeId) || null;
    },
    async applyReview(storeId, patch) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("stores", {
          method:"PATCH",
          query:`?id=eq.${encodeURIComponent(storeId)}&status=eq.pending`,
          body:patch,
          prefer:"return=representation",
        });
        if (!rows?.[0]) throw Object.assign(new Error("申请状态已变化，请刷新后重试"), { statusCode:409 });
        return rows[0];
      }
      const db = await readLocalDb();
      const index = db.stores.findIndex(item => item.id === storeId && item.status === "pending");
      if (index < 0) throw Object.assign(new Error("申请状态已变化，请刷新后重试"), { statusCode:409 });
      db.stores[index] = { ...db.stores[index], ...patch };
      await writeLocalDb(db);
      return db.stores[index];
    },
  };
}
