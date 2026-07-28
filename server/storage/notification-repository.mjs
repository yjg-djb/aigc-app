export function createNotificationRepository({ databaseConfigured, readLocalDb, supabaseRequest, writeLocalDb }) {
  return {
    async save(record) {
      if (databaseConfigured) {
        await supabaseRequest("notifications", { method:"POST", body:record, prefer:"return=minimal" });
        return record;
      }
      const db = await readLocalDb();
      db.notifications.unshift(record);
      await writeLocalDb(db);
      return record;
    },
    async listByUser(userId) {
      if (databaseConfigured) {
        return await supabaseRequest("notifications", {
          query:`?select=*&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=100`,
        }) || [];
      }
      return (await readLocalDb()).notifications.filter(item => item.user_id === userId);
    },
    async markRead(userId, ids) {
      if (databaseConfigured) {
        const query = ids.length
          ? `?user_id=eq.${encodeURIComponent(userId)}&id=in.(${ids.map(encodeURIComponent).join(",")})`
          : `?user_id=eq.${encodeURIComponent(userId)}&is_read=eq.false`;
        await supabaseRequest("notifications", {
          method:"PATCH",
          query,
          body:{ is_read:true },
          prefer:"return=minimal",
        });
        return;
      }
      const db = await readLocalDb();
      const selectedIds = new Set(ids);
      db.notifications = db.notifications.map(item => item.user_id === userId && (!selectedIds.size || selectedIds.has(item.id))
        ? { ...item, is_read:true }
        : item);
      await writeLocalDb(db);
    },
  };
}
