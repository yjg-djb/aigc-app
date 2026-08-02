export function createFavoriteRepository({ readLocalDb,writeLocalDb }) {
  return{
    async listByUser(userId){return(await readLocalDb()).favorites.filter(item=>item.user_id===userId);},
    async save(record){
      const db=await readLocalDb();
      db.favorites=[record,...db.favorites.filter(item=>!(item.user_id===record.user_id&&item.product_id===record.product_id))];
      await writeLocalDb(db);
      return record;
    },
    async remove(userId,productId){
      const db=await readLocalDb();
      db.favorites=db.favorites.filter(item=>!(item.user_id===userId&&item.product_id===productId));
      await writeLocalDb(db);
    },
  };
}
