export function createAddressRepository({ readLocalDb,writeLocalDb }) {
  return{
    async listByUser(userId){return(await readLocalDb()).addresses.filter(item=>item.user_id===userId);},
    async create(record){
      const db=await readLocalDb();
      if(record.is_default)db.addresses=db.addresses.map(item=>item.user_id===record.user_id?{...item,is_default:false}:item);
      db.addresses.unshift(record);
      await writeLocalDb(db);
      return record;
    },
  };
}
