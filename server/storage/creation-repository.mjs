export function createCreationRepository({ databaseConfigured, persistRecord, readLocalDb, supabaseRequest }) {
  return {
    async listByUser(userId) {
      if (databaseConfigured) {
        return await supabaseRequest("creation_projects", {
          query: `?select=*&user_id=eq.${encodeURIComponent(userId)}&order=created_at.desc&limit=50`,
        }) || [];
      }
      return (await readLocalDb()).creations.filter(item => item.user_id === userId);
    },
    save(record) {
      return persistRecord("creation_projects", "creations", record);
    },
  };
}
