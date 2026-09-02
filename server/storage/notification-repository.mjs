export function createNotificationRepository({ readLocalDb,writeLocalDb }) {
  return{
    async save(record){
      const db=await readLocalDb();
      db.notifications.unshift(record);
      await writeLocalDb(db);
      return record;
    },
    async listByUser(userId){return(await readLocalDb()).notifications.filter(item=>item.user_id===userId).sort((left,right)=>right.created_at.localeCompare(left.created_at)||right.id.localeCompare(left.id)).slice(0,50);},
    async markRead(userId,ids){
      const db=await readLocalDb(),selectedIds=new Set(ids);
      db.notifications=db.notifications.map(item=>item.user_id===userId&&selectedIds.has(item.id)?{...item,is_read:true}:item);
      await writeLocalDb(db);
    },
  };
}
