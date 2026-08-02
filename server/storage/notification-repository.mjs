export function createNotificationRepository({ readLocalDb,writeLocalDb }) {
  return{
    async save(record){
      const db=await readLocalDb();
      db.notifications.unshift(record);
      await writeLocalDb(db);
      return record;
    },
    async listByUser(userId){return(await readLocalDb()).notifications.filter(item=>item.user_id===userId);},
    async markRead(userId,ids){
      const db=await readLocalDb(),selectedIds=new Set(ids);
      db.notifications=db.notifications.map(item=>item.user_id===userId&&(!selectedIds.size||selectedIds.has(item.id))?{...item,is_read:true}:item);
      await writeLocalDb(db);
    },
  };
}
