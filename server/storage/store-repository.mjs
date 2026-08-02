export function createStoreRepository({ localAdapterAllowed,readLocalDb,writeLocalDb }) {
  return{
    async findManagedByOwner(userId){
      if(!localAdapterAllowed)return null;
      const existing=(await readLocalDb()).stores.find(item=>item.owner_id===userId&&item.status==="active");
      return existing||{id:"local-demo-store",name:"本地演示店铺",slug:"local-demo-store",store_type:"merchant",logo_url:null,description:"仅用于本地开发验证",status:"active"};
    },
    async findLatestByOwner(userId){return(await readLocalDb()).stores.filter(item=>item.owner_id===userId).sort((left,right)=>String(right.created_at).localeCompare(String(left.created_at)))[0]||null;},
    async saveApplication(userId,existing,record){
      const db=await readLocalDb();
      if(existing){
        const index=db.stores.findIndex(item=>item.id===existing.id&&item.owner_id===userId);
        db.stores[index]={...db.stores[index],...record};
        await writeLocalDb(db);
        return{status:200,item:db.stores[index]};
      }
      db.stores.unshift(record);
      await writeLocalDb(db);
      return{status:201,item:record};
    },
    async listApplications(status){return(await readLocalDb()).stores.filter(item=>!status||item.status===status);},
    async findById(storeId){return(await readLocalDb()).stores.find(item=>item.id===storeId)||null;},
    async applyReview(storeId,patch){
      const db=await readLocalDb(),index=db.stores.findIndex(item=>item.id===storeId&&item.status==="pending");
      if(index<0)throw Object.assign(new Error("申请状态已变化，请刷新后重试"),{statusCode:409});
      db.stores[index]={...db.stores[index],...patch};
      await writeLocalDb(db);
      return db.stores[index];
    },
  };
}
