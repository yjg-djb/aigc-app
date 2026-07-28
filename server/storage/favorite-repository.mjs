export function createFavoriteRepository({ databaseConfigured, readLocalDb, supabaseRequest, writeLocalDb }) {
  return {
    async listByUser(userId) {
      if (databaseConfigured) {
        return await supabaseRequest("favorites", {
          query: `?select=product_id,created_at&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc`,
        }) || [];
      }
      return (await readLocalDb()).favorites.filter(item => item.user_id === userId);
    },
    async save(record) {
      if (databaseConfigured) {
        const rows = await supabaseRequest("favorites", {
          method: "POST",
          query: "?on_conflict=user_id,product_id",
          body: record,
          prefer: "resolution=merge-duplicates,return=representation",
        });
        return rows?.[0] || record;
      }
      const db = await readLocalDb();
      db.favorites = [
        record,
        ...db.favorites.filter(item => !(item.user_id === record.user_id && item.product_id === record.product_id)),
      ];
      await writeLocalDb(db);
      return record;
    },
    async remove(userId, productId) {
      if (databaseConfigured) {
        await supabaseRequest("favorites", {
          method: "DELETE",
          query: `?user_id=eq.${encodeURIComponent(userId)}&product_id=eq.${encodeURIComponent(productId)}`,
          prefer: "return=minimal",
        });
        return;
      }
      const db = await readLocalDb();
      db.favorites = db.favorites.filter(item => !(item.user_id === userId && item.product_id === productId));
      await writeLocalDb(db);
    },
  };
}
