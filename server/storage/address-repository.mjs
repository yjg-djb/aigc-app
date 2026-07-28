export function createAddressRepository({ databaseConfigured, readLocalDb, supabaseRequest, writeLocalDb }) {
  return {
    async listByUser(userId) {
      if (databaseConfigured) {
        return await supabaseRequest("addresses", {
          query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&order=is_default.desc,updated_at.desc`,
        }) || [];
      }
      return (await readLocalDb()).addresses.filter(item => item.user_id === userId);
    },
    async create(record) {
      if (databaseConfigured) {
        if (record.is_default) {
          await supabaseRequest("addresses", {
            method:"PATCH",
            query:`?user_id=eq.${encodeURIComponent(record.user_id)}&is_default=eq.true`,
            body:{ is_default:false, updated_at:record.updated_at },
            prefer:"return=minimal",
          });
        }
        const rows = await supabaseRequest("addresses", { method:"POST", body:record });
        return rows?.[0] || record;
      }
      const db = await readLocalDb();
      if (record.is_default) {
        db.addresses = db.addresses.map(item => item.user_id === record.user_id ? { ...item, is_default:false } : item);
      }
      db.addresses.unshift(record);
      await writeLocalDb(db);
      return record;
    },
  };
}
